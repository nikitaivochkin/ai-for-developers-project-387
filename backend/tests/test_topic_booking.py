import sqlite3
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from uuid import uuid4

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


def confirm(server: LiveServer, key, **overrides):
    return server.request_with_headers(
        "POST", "/api/meetings", BOOKING | overrides, {"Idempotency-Key": str(key)}
    )


def upcoming_meetings(server: LiveServer) -> list[dict]:
    status, meetings = server.request("GET", "/api/meetings/upcoming")
    assert status == 200
    assert isinstance(meetings, list)
    return meetings


def assert_slot_taken(result):
    status, problem, headers = result
    assert status == 409
    assert headers.get_content_type() == "application/problem+json"
    assert isinstance(problem, dict)
    assert problem["code"] == "slot_taken"
    assert problem["status"] == 409


def test_booking_returns_normalized_topic(live_server: LiveServer) -> None:
    with sqlite3.connect(live_server.database) as db:
        db.execute(
            """INSERT INTO meeting_types (id, name, description, duration_minutes)
               VALUES ('career', 'Карьерная консультация', 'Обсудим карьеру', 45)"""
        )
    status, created, _ = live_server.request_with_headers(
        "POST",
        "/api/meetings",
        {
            "meetingTypeId": "career",
            "startAt": "2026-12-08T10:00:00+03:00",
            "guestName": "Анна",
            "email": "anna@example.com",
            "topic": "  Разобрать резюме  ",
        },
        {"Idempotency-Key": "ca2ef4f5-0a64-4ec8-8c4f-51a4d1559a2e"},
    )
    assert status == 201, "Booking request was not created"
    assert isinstance(created, dict), "Booking response is not an object"
    assert created.get("startAt") == "2026-12-08T10:00:00+03:00", "Booking time changed"
    assert created.get("topic") == "Разобрать резюме", (
        "Booking response does not contain the normalized meeting topic"
    )


def test_different_topic_does_not_affect_occupied_interval(
    calendar: LiveServer,
) -> None:
    status, created, _ = confirm(calendar, uuid4(), topic="Разобрать резюме")
    assert status == 201
    assert isinstance(created, dict)

    assert_slot_taken(confirm(calendar, uuid4(), topic="Подготовиться к собеседованию"))
    [meeting] = upcoming_meetings(calendar)
    assert meeting["id"] == created["id"]
    assert meeting["topic"] == "Разобрать резюме"

    status, days = calendar.request(
        "GET",
        "/api/meeting-types/intro/availability?firstDate=2026-12-08&lastDate=2026-12-08",
    )
    assert status == 200
    assert isinstance(days, list)
    [slot] = [
        item for item in days[0]["slots"] if item["startAt"] == BOOKING["startAt"]
    ]
    assert not slot["available"]


def test_overlapping_and_adjacent_topics_follow_schedule_rules(
    calendar: LiveServer,
) -> None:
    status, first, _ = confirm(calendar, uuid4(), topic="Разобрать резюме")
    assert status == 201
    assert isinstance(first, dict)

    assert_slot_taken(
        confirm(
            calendar,
            uuid4(),
            meetingTypeId="consult",
            startAt="2026-12-08T10:15:00+03:00",
            topic="Подготовиться к собеседованию",
        )
    )

    status, before, _ = confirm(
        calendar,
        uuid4(),
        meetingTypeId="consult",
        startAt="2026-12-08T09:15:00+03:00",
        topic="Обсудить оффер",
    )
    assert status == 201
    status, after, _ = confirm(
        calendar,
        uuid4(),
        meetingTypeId="consult",
        startAt="2026-12-08T10:30:00+03:00",
        topic="Подготовиться к собеседованию",
    )
    assert status == 201
    assert isinstance(before, dict)
    assert isinstance(after, dict)
    assert [meeting["id"] for meeting in upcoming_meetings(calendar)] == [
        before["id"],
        first["id"],
        after["id"],
    ]


def test_concurrent_bookings_with_different_topics_create_one_meeting(
    calendar: LiveServer,
) -> None:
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
                        "meetingTypeId": "intro",
                        "startAt": "2026-12-08T10:00:00+03:00",
                        "topic": "Разобрать резюме",
                    },
                    {
                        "meetingTypeId": "consult",
                        "startAt": "2026-12-08T10:00:00+03:00",
                        "topic": "Подготовиться к собеседованию",
                    },
                ],
            ),
            key=lambda result: result[0],
        )

    (status, winner, _), conflict = results
    assert status == 201
    assert isinstance(winner, dict)
    assert_slot_taken(conflict)
    [meeting] = upcoming_meetings(calendar)
    assert meeting["id"] == winner["id"]
    assert meeting["topic"] == winner["topic"]
