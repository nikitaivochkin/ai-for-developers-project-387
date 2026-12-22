import sqlite3
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from uuid import UUID, uuid4

import pytest
from conftest import LiveServer

BOOKING = {
    "meetingTypeId": "intro",
    "startAt": "2026-12-08T10:00:00+03:00",
    "guestName": "Анна",
    "email": "anna@example.com",
    "topic": "Разобрать резюме",
}


@pytest.fixture
def calendar(live_server: LiveServer) -> LiveServer:
    with sqlite3.connect(live_server.database) as db:
        db.executemany(
            "INSERT INTO meeting_types (id, name, duration_minutes) VALUES (?, ?, ?)",
            [("intro", "Знакомство", 30), ("consult", "Консультация", 45)],
        )
    return live_server


def confirm(server: LiveServer, key: UUID, **overrides: str):
    return server.request_with_headers(
        "POST", "/api/meetings", BOOKING | overrides, {"Idempotency-Key": str(key)}
    )


def only_upcoming_meeting(calendar: LiveServer) -> dict:
    status, upcoming = calendar.request("GET", "/api/meetings/upcoming")
    assert status == 200
    assert isinstance(upcoming, list)
    [meeting] = upcoming
    return meeting


def test_retry_after_midnight_returns_original_meeting(calendar: LiveServer):
    key = uuid4()
    status, created, _ = confirm(calendar, key)
    assert status == 201
    assert isinstance(created, dict)
    assert created == {
        "id": created["id"],
        "meetingTypeId": "intro",
        "meetingTypeName": "Знакомство",
        "startAt": "2026-12-08T10:00:00+03:00",
        "endAt": "2026-12-08T10:30:00+03:00",
        "topic": "Разобрать резюме",
    }
    assert created["id"]
    calendar.set_now("2026-12-07T21:00:00Z")
    assert confirm(calendar, key, startAt="2026-12-08T07:00:00Z")[:2] == (200, created)
    assert only_upcoming_meeting(calendar)["id"] == created["id"]


def assert_problem(result, status, code):
    actual_status, problem, headers = result
    assert actual_status == status
    assert headers.get_content_type() == "application/problem+json"
    assert problem["status"] == status
    assert problem["type"] == f"/problems/{code}"
    assert problem["code"] == code
    return problem


@pytest.mark.parametrize("type_id", ["intro", "consult"])
def test_new_key_cannot_book_an_occupied_start(calendar: LiveServer, type_id: str):
    assert confirm(calendar, uuid4())[0] == 201
    assert_problem(confirm(calendar, uuid4(), meetingTypeId=type_id), 409, "slot_taken")


def test_two_guests_race_and_adjacent_booking_succeeds(calendar: LiveServer):
    gate = Barrier(2)

    def book(changes):
        gate.wait(timeout=5)
        return confirm(calendar, uuid4(), **changes)

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = sorted(
            pool.map(
                book,
                [
                    {
                        "meetingTypeId": "consult",
                        "startAt": "2026-12-08T09:45:00+03:00",
                    },
                    {},
                ],
            ),
            key=lambda result: result[0],
        )

    (status, winner, _), conflict = results
    assert status == 201
    assert_problem(conflict, 409, "slot_taken")
    assert isinstance(winner, dict)
    assert only_upcoming_meeting(calendar)["id"] == winner["id"]
    assert confirm(calendar, uuid4(), startAt="2026-12-08T10:30:00+03:00")[0] == 201


def test_changed_request_cannot_reuse_key(calendar: LiveServer):
    key = uuid4()
    status, created, _ = confirm(calendar, key, guestName=" Анна")
    assert status == 201
    assert isinstance(created, dict)
    for change in (
        {"meetingTypeId": "consult"},
        {"startAt": "2026-12-08T12:00:00+03:00"},
        {"guestName": "Анна"},
        {"email": "ann@example.com"},
        {"topic": "Подготовиться к собеседованию"},
        {"topic": "Разобрать  резюме"},
    ):
        assert_problem(
            confirm(calendar, key, **({"guestName": " Анна"} | change)),
            409,
            "idempotency_key_reused",
        )
    assert confirm(calendar, key, guestName=" Анна")[:2] == (200, created)
    meeting = only_upcoming_meeting(calendar)
    assert meeting["id"] == created["id"]
    assert (meeting["guestName"], meeting["email"]) == ("Анна", "anna@example.com")


def test_guest_contact_errors_are_reported_together(calendar: LiveServer):
    problem = assert_problem(
        confirm(calendar, uuid4(), guestName="  ", email="anna@"),
        422,
        "validation_failed",
    )
    assert {(e["in"], e["pointer"], e["code"]) for e in problem["errors"]} == {
        ("body", "/guestName", "invalid_value"),
        ("body", "/email", "invalid_email"),
    }
    assert all(e["detail"] and e["detail"].isascii() for e in problem["errors"])


@pytest.mark.parametrize("time", ["10:07", "08:45", "17:45"])
def test_invalid_contact_and_time_are_reported_together(
    calendar: LiveServer, time: str
):
    problem = assert_problem(
        confirm(
            calendar, uuid4(), email="anna@", startAt=f"2026-12-08T{time}:00+03:00"
        ),
        422,
        "validation_failed",
    )
    assert {(e["pointer"], e["code"]) for e in problem["errors"]} == {
        ("/email", "invalid_email"),
        ("/startAt", "invalid_value"),
    }


def test_invalid_start_points_to_start_field(calendar: LiveServer):
    for invalid in (
        "2026-12-08T10:00:00",
        "2026-12-08T10:05:00+03:00",
        "2026-12-08T17:45:00+03:00",
        "2026-12-08T10:00:00.0000001+03:00",
        "1796713200",
    ):
        problem = assert_problem(
            confirm(calendar, uuid4(), startAt=invalid), 422, "validation_failed"
        )
        [error] = problem["errors"]
        assert (error["in"], error["pointer"], error["code"]) == (
            "body",
            "/startAt",
            "invalid_value",
        )


def test_key_errors_point_to_header(calendar: LiveServer):
    for headers, reason in [
        ({}, "required"),
        ({"Idempotency-Key": "invalid"}, "invalid_value"),
        ({"Idempotency-Key": uuid4().hex}, "invalid_value"),
    ]:
        result = calendar.request_with_headers(
            "POST", "/api/meetings", BOOKING, headers
        )
        problem = assert_problem(result, 422, "validation_failed")
        [error] = problem["errors"]
        assert (error["in"], error["name"], error["code"]) == (
            "header",
            "Idempotency-Key",
            reason,
        )


@pytest.mark.parametrize(
    ("start", "code"), [({}, "required"), ({"startAt": "noon"}, "invalid_value")]
)
def test_invalid_key_and_start_report_each_location(calendar: LiveServer, start, code):
    body = {name: value for name, value in BOOKING.items() if name != "startAt"}
    problem = assert_problem(
        calendar.request_with_headers("POST", "/api/meetings", body | start),
        422,
        "validation_failed",
    )
    assert {
        (error["in"], error.get("pointer", error.get("name")), error["code"])
        for error in problem["errors"]
    } == {("body", "/startAt", code), ("header", "Idempotency-Key", "required")}


def test_hyphenated_key_is_case_insensitive(calendar: LiveServer):
    key = str(uuid4())
    status, meeting = calendar.request(
        "POST", "/api/meetings", BOOKING, {"Idempotency-Key": key.upper()}
    )
    assert status == 201
    assert calendar.request(
        "POST", "/api/meetings", BOOKING, {"Idempotency-Key": key}
    ) == (200, meeting)


def test_unknown_type_and_expired_date(calendar: LiveServer):
    assert_problem(
        confirm(calendar, uuid4(), meetingTypeId="missing"),
        404,
        "meeting_type_not_found",
    )
    calendar.set_now("2026-12-07T21:00:00Z")
    assert_problem(confirm(calendar, uuid4()), 409, "date_outside_booking_window")


def test_retry_after_write_lock_timeout_creates_meeting(calendar: LiveServer):
    key = uuid4()
    with sqlite3.connect(calendar.database) as db:
        db.execute("BEGIN IMMEDIATE")
        assert_problem(confirm(calendar, key), 503, "service_unavailable")
    assert confirm(calendar, key)[0] == 201


def test_failed_key_save_rolls_back_meeting(calendar: LiveServer):
    key = uuid4()
    with sqlite3.connect(calendar.database) as db:
        db.execute("""CREATE TRIGGER fail_key BEFORE INSERT ON booking_keys
                      BEGIN SELECT RAISE(FAIL, 'failed to save key'); END""")
        assert_problem(confirm(calendar, key), 500, "internal_error")
        assert db.execute("SELECT id FROM meetings").fetchall() == []
        db.execute("DROP TRIGGER fail_key")
    assert confirm(calendar, key)[0] == 201
