import sqlite3
from collections.abc import Generator
from contextlib import contextmanager
from datetime import datetime
from uuid import UUID, uuid4

from database import connect
from generated.models.confirm_meeting_input import ConfirmMeetingInput
from generated.models.meeting import Meeting
from generated.models.time_interval import TimeInterval
from meeting_topic import missing_topic_error
from meeting_types import get_meeting_type
from problems import ApiProblem, field_error
from schedule import availability, clock
from schedule.availability import MOSCOW


@contextmanager
def booking_transaction() -> Generator[sqlite3.Connection, None, None]:
    try:
        with connect() as connection:
            connection.execute("BEGIN IMMEDIATE")
            yield connection
            connection.execute("COMMIT")
    except sqlite3.OperationalError as exc:
        # SQLite extended errors retain the primary result code in the low byte.
        if exc.sqlite_errorcode & 0xFF in (sqlite3.SQLITE_BUSY, sqlite3.SQLITE_LOCKED):
            raise ApiProblem("service_unavailable") from exc
        raise


def replay_booking(
    connection: sqlite3.Connection, key: UUID, data: ConfirmMeetingInput
) -> Meeting | None:
    prior = connection.execute(
        """SELECT m.*, t.name AS type_name FROM booking_keys k
           JOIN meetings m ON m.id = k.meeting_id
           JOIN meeting_types t ON t.id = m.meeting_type_id
           WHERE k.key = ?""",
        (str(key),),
    ).fetchone()
    if prior is None:
        return None
    start = datetime.fromtimestamp(prior["start_utc"], MOSCOW)
    requested_topic = None if "topic" not in data.model_fields_set else data.topic
    if (
        prior["meeting_type_id"] != data.meeting_type_id
        or start != data.start_at
        or prior["guest_name"] != data.guest_name
        or prior["email"] != data.email
        or prior["topic"] != requested_topic
    ):
        raise ApiProblem("idempotency_key_reused")
    return Meeting(
        id=prior["id"],
        meetingTypeId=prior["meeting_type_id"],
        meetingTypeName=prior["type_name"],
        startAt=start,
        endAt=datetime.fromtimestamp(prior["end_utc"], MOSCOW),
        topic=prior["topic"],
    )


def invalid_start_error() -> dict[str, str]:
    return field_error(
        ("body", "startAt"), "invalid_value", "Select a time slot within working hours."
    )


def meeting_duration(connection: sqlite3.Connection, type_id: object) -> int:
    # Even an unknown type must start on the grid, inside working hours.
    if isinstance(type_id, str) and (
        meeting_type := get_meeting_type(connection, type_id)
    ):
        return meeting_type.duration_minutes
    return 1


def check_start_at(
    start: datetime, duration: int
) -> tuple[TimeInterval | None, dict[str, str] | None]:
    try:
        interval = availability.candidate_interval(start, duration)
    except OverflowError:
        # Such a date is outside the booking window, a conflict rather than a field error.
        return None, None
    if interval is None:
        return None, invalid_start_error()
    return interval, None


def collect_time_error(body: object, errors: list[dict[str, str]]) -> None:
    # FastAPI stops before the booking handler if any header or body field is invalid.
    if not isinstance(body, dict) or not isinstance(
        raw_start := body.get("startAt"), str
    ):
        return
    if any(error.get("pointer") == "/startAt" for error in errors):
        return

    try:
        start = datetime.fromisoformat(raw_start.upper())
    except ValueError:
        errors.append(invalid_start_error())
        return
    with connect() as connection:
        duration = meeting_duration(connection, body.get("meetingTypeId"))
    _, error = check_start_at(start, duration)
    if error is not None:
        errors.append(error)


def confirm_meeting(key: UUID, data: ConfirmMeetingInput) -> tuple[Meeting, bool]:
    with booking_transaction() as connection:
        # Replay an accepted request even when its slot is taken or its date has expired.
        prior = replay_booking(connection, key, data)
        if prior is not None:
            return prior, False

        if "topic" not in data.model_fields_set:
            errors = [missing_topic_error()]
            _, time_error = check_start_at(
                data.start_at, meeting_duration(connection, data.meeting_type_id)
            )
            if time_error is not None:
                errors.append(time_error)
            raise ApiProblem("validation_failed", errors=errors)

        meeting_type = get_meeting_type(connection, data.meeting_type_id)
        if meeting_type is None:
            raise ApiProblem("meeting_type_not_found")
        try:
            day = data.start_at.astimezone(MOSCOW).date()
        except OverflowError as exc:
            raise ApiProblem("date_outside_booking_window") from exc
        availability.require_bookable_date(day, clock.now())
        interval, time_error = check_start_at(
            data.start_at, meeting_type.duration_minutes
        )
        if time_error is not None:
            raise ApiProblem("validation_failed", errors=[time_error])
        if interval is None:
            raise ApiProblem("date_outside_booking_window")
        if availability.occupied_intervals(
            connection, interval.start_at, interval.end_at
        ):
            raise ApiProblem("slot_taken")
        meeting = Meeting(
            id=str(uuid4()),
            meetingTypeId=meeting_type.id,
            meetingTypeName=meeting_type.name,
            startAt=interval.start_at,
            endAt=interval.end_at,
            topic=data.topic,
        )
        connection.execute(
            """INSERT INTO meetings
                   (id, meeting_type_id, start_utc, end_utc, guest_name, email, topic)
               VALUES (?, ?, ?, ?, ?, ?, ?)""",
            (
                meeting.id,
                meeting_type.id,
                interval.start_at.timestamp(),
                interval.end_at.timestamp(),
                data.guest_name,
                data.email,
                data.topic,
            ),
        )
        connection.execute(
            "INSERT INTO booking_keys (key, meeting_id) VALUES (?, ?)",
            (str(key), meeting.id),
        )
        return meeting, True
