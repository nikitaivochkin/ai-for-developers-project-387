import sqlite3
from datetime import datetime
from uuid import uuid4

from conftest import LiveServer


def test_owner_sees_upcoming_meetings_until_their_start(
    live_server: LiveServer,
) -> None:
    with sqlite3.connect(live_server.database) as connection:
        connection.executemany(
            "INSERT INTO meeting_types (id, name, duration_minutes) VALUES (?, ?, ?)",
            [("intro", "Знакомство", 30), ("consult", "Консультация", 45)],
        )
        connection.executemany(
            """INSERT INTO meetings (id, meeting_type_id, start_utc, end_utc, guest_name, email)
               VALUES (?, ?, unixepoch(?), unixepoch(?), ?, ?)""",
            [
                (
                    "second",
                    "consult",
                    "2026-12-08T07:30:00Z",
                    "2026-12-08T08:15:00Z",
                    "Борис",
                    "boris@example.com",
                ),
                (
                    "first",
                    "intro",
                    "2026-12-08T07:00:00Z",
                    "2026-12-08T07:30:00Z",
                    " Анна ",
                    "anna@example.com",
                ),
            ],
        )

    path = "/api/meetings/upcoming"
    live_server.set_now("2026-12-08T09:59:59+03:00")
    status, meetings = live_server.request("GET", path)
    assert status == 200
    assert isinstance(meetings, list)
    anna, boris = meetings
    assert [
        {
            **meeting,
            "startAt": datetime.fromisoformat(meeting["startAt"]),
            "endAt": datetime.fromisoformat(meeting["endAt"]),
        }
        for meeting in meetings
    ] == [
        {
            "id": "first",
            "meetingTypeId": "intro",
            "meetingTypeName": "Знакомство",
            "startAt": datetime.fromisoformat("2026-12-08T10:00:00+03:00"),
            "endAt": datetime.fromisoformat("2026-12-08T10:30:00+03:00"),
            "guestName": "Анна",
            "email": "anna@example.com",
            "topic": None,
        },
        {
            "id": "second",
            "meetingTypeId": "consult",
            "meetingTypeName": "Консультация",
            "startAt": datetime.fromisoformat("2026-12-08T10:30:00+03:00"),
            "endAt": datetime.fromisoformat("2026-12-08T11:15:00+03:00"),
            "guestName": "Борис",
            "email": "boris@example.com",
            "topic": None,
        },
    ]

    for now in ("10:00:00", "10:15:00"):
        live_server.set_now(f"2026-12-08T{now}+03:00")
        assert live_server.request("GET", path) == (200, [boris])

    live_server.set_now("2026-12-08T10:30:00+03:00")
    assert live_server.request("GET", path) == (200, [])

    # The guest can query slots for this day only while it is in the booking window.
    live_server.set_now("2026-12-07T12:00:00+03:00")
    status, slots = live_server.request(
        "GET", "/api/meeting-types/intro/slots?date=2026-12-08"
    )
    assert status == 200
    assert isinstance(slots, list)
    starts = {datetime.fromisoformat(slot["startAt"]) for slot in slots}
    assert datetime.fromisoformat(anna["startAt"]) not in starts
    assert datetime.fromisoformat("2026-12-08T10:15:00+03:00") not in starts
    assert datetime.fromisoformat(boris["endAt"]) in starts


def test_upcoming_meetings_include_new_topic_and_hide_it_from_catalog(
    live_server: LiveServer,
) -> None:
    with sqlite3.connect(live_server.database) as connection:
        connection.executemany(
            """INSERT INTO meeting_types (id, name, description, duration_minutes)
               VALUES (?, ?, ?, ?)""",
            [
                ("intro", "Знакомство", "Обсудим карьеру", 30),
                ("consult", "Консультация", "Старое описание", 45),
            ],
        )
        connection.execute(
            """INSERT INTO meetings (id, meeting_type_id, start_utc, end_utc, guest_name, email)
               VALUES ('legacy', 'intro', unixepoch(?), unixepoch(?), ?, ?)""",
            (
                "2026-12-08T06:15:00Z",
                "2026-12-08T06:45:00Z",
                "Старый гость",
                "old@example.com",
            ),
        )
    for meeting_type_id, start_at, guest_name, email, topic in [
        (
            "intro",
            "2026-12-08T10:00:00+03:00",
            "Анна",
            "anna@example.com",
            "  Разобрать резюме  ",
        ),
        (
            "consult",
            "2026-12-08T10:30:00+03:00",
            "Борис",
            "boris@example.com",
            "Подготовиться к собеседованию",
        ),
    ]:
        status, _, _ = live_server.request_with_headers(
            "POST",
            "/api/meetings",
            {
                "meetingTypeId": meeting_type_id,
                "startAt": start_at,
                "guestName": guest_name,
                "email": email,
                "topic": topic,
            },
            {"Idempotency-Key": str(uuid4())},
        )
        assert status == 201

    path = "/api/meetings/upcoming"
    status, meetings = live_server.request("GET", path)
    assert status == 200
    assert isinstance(meetings, list)
    assert [(meeting["guestName"], meeting["topic"]) for meeting in meetings] == [
        ("Старый гость", None),
        ("Анна", "Разобрать резюме"),
        ("Борис", "Подготовиться к собеседованию"),
    ]
    assert [datetime.fromisoformat(meeting["startAt"]) for meeting in meetings] == [
        datetime.fromisoformat("2026-12-08T09:15:00+03:00"),
        datetime.fromisoformat("2026-12-08T10:00:00+03:00"),
        datetime.fromisoformat("2026-12-08T10:30:00+03:00"),
    ]

    live_server.set_now("2026-12-08T10:00:00+03:00")
    assert live_server.request("GET", path) == (200, [meetings[2]])
    live_server.set_now("2026-12-08T10:30:00+03:00")
    assert live_server.request("GET", path) == (200, [])

    status, catalog = live_server.request("GET", "/api/meeting-types")
    assert status == 200
    assert isinstance(catalog, list)
    assert catalog == [
        {
            "id": "intro",
            "name": "Знакомство",
            "description": "Обсудим карьеру",
            "durationMinutes": 30,
        },
        {
            "id": "consult",
            "name": "Консультация",
            "description": "Старое описание",
            "durationMinutes": 45,
        },
    ]
    assert all("topic" not in meeting_type for meeting_type in catalog)
