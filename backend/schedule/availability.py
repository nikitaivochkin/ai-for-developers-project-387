import sqlite3
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from database import connect
from generated.models.booking_window import BookingWindow
from generated.models.calendar_day import CalendarDay
from generated.models.calendar_slot import CalendarSlot
from generated.models.time_interval import TimeInterval
from meeting_types import get_meeting_type
from problems import ApiProblem, field_error
from schedule import clock

MOSCOW = ZoneInfo("Europe/Moscow")
OPENING = time(9)
CLOSING = time(18)
STEP_MINUTES = 15


def booking_window(now: datetime) -> BookingWindow:
    today = now.astimezone(MOSCOW).date()
    return BookingWindow(
        firstDate=datetime.combine(today + timedelta(days=1), time.min, MOSCOW),
        lastDate=datetime.combine(today + timedelta(days=14), time.min, MOSCOW),
    )


def require_bookable_date(day: date, now: datetime) -> None:
    window = booking_window(now)
    if not window.first_date.date() <= day <= window.last_date.date():
        raise ApiProblem("date_outside_booking_window")


def candidate_interval(start: datetime, duration_minutes: int) -> TimeInterval | None:
    if start.utcoffset() is None:
        return None
    local = start.astimezone(MOSCOW)
    closing = datetime.combine(local.date(), CLOSING, MOSCOW)
    end = local + timedelta(minutes=duration_minutes)
    if (
        local.time() < OPENING
        or local.minute % STEP_MINUTES
        or local.second
        or local.microsecond
        or end > closing
    ):
        return None
    return TimeInterval(startAt=local, endAt=end)


def occupied_intervals(
    connection: sqlite3.Connection, start: datetime, end: datetime
) -> list[sqlite3.Row]:
    return connection.execute(
        """SELECT start_utc, end_utc FROM meetings WHERE start_utc < ? AND end_utc > ?""",
        (end.timestamp(), start.timestamp()),
    ).fetchall()


def day_slots(
    day: date, duration: int, occupied: list[sqlite3.Row]
) -> list[CalendarSlot]:
    slots = []
    start = datetime.combine(day, OPENING, MOSCOW)
    while interval := candidate_interval(start, duration):
        begin = start.timestamp()
        end = interval.end_at.timestamp()
        available = all(
            row["end_utc"] <= begin or row["start_utc"] >= end for row in occupied
        )
        slots.append(
            CalendarSlot(startAt=start, endAt=interval.end_at, available=available)
        )
        start += timedelta(minutes=STEP_MINUTES)
    return slots


def list_calendar_days(type_id: str, first: date, last: date) -> list[CalendarDay]:
    length = (last - first).days + 1
    if not 1 <= length <= 42:
        error = field_error(
            ("query", "lastDate"), "invalid_value", "Select a range of 1 to 42 days."
        )
        raise ApiProblem("validation_failed", errors=[error])

    window = booking_window(clock.now())
    with connect() as connection:
        meeting_type = get_meeting_type(connection, type_id)
        if meeting_type is None:
            raise ApiProblem("meeting_type_not_found")
        window_first = max(first, window.first_date.date())
        window_last = min(last, window.last_date.date())
        occupied = (
            occupied_intervals(
                connection,
                datetime.combine(window_first, OPENING, MOSCOW),
                datetime.combine(window_last, CLOSING, MOSCOW),
            )
            if window_first <= window_last
            else []
        )

    days = []
    for offset in range(length):
        day = first + timedelta(days=offset)
        in_window = window_first <= day <= window_last
        days.append(
            CalendarDay(
                date=day,
                inBookingWindow=in_window,
                slots=day_slots(day, meeting_type.duration_minutes, occupied)
                if in_window
                else [],
            )
        )
    return days


def list_free_intervals(type_id: str, day: date) -> list[TimeInterval]:
    [availability] = list_calendar_days(type_id, day, day)
    if not availability.in_booking_window:
        raise ApiProblem("date_outside_booking_window")
    return [
        TimeInterval(startAt=slot.start_at, endAt=slot.end_at)
        for slot in availability.slots
        if slot.available
    ]
