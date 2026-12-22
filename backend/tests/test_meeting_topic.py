import os
import socket
import sqlite3
import subprocess
import sys
from collections.abc import Generator
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path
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


def confirm(server: LiveServer, key, **changes):
    body = BOOKING | changes
    for name, value in changes.items():
        if value is ...:
            body.pop(name, None)
    return server.request_with_headers(
        "POST", "/api/meetings", body, {"Idempotency-Key": str(key)}
    )


def assert_problem(result, status, code):
    actual_status, problem, headers = result
    assert actual_status == status
    assert headers.get_content_type() == "application/problem+json"
    assert isinstance(problem, dict)
    assert problem["status"] == status
    assert problem["type"] == f"/problems/{code}"
    assert problem["code"] == code
    return problem


def field_errors(problem):
    return {
        (error["in"], error.get("pointer", error.get("name")), error["code"])
        for error in problem["errors"]
    }


def meetings_count(server: LiveServer) -> int:
    with sqlite3.connect(server.database) as db:
        return db.execute("SELECT COUNT(*) FROM meetings").fetchone()[0]


def test_topic_is_normalized_stored_and_returned(calendar: LiveServer):
    status, created, _ = confirm(
        calendar,
        uuid4(),
        topic="\u0085\ufeff\u2003Разобрать  резюме\u3000\ufeff",
    )
    assert status == 201
    assert isinstance(created, dict)
    assert created["topic"] == "Разобрать  резюме"
    status, upcoming = calendar.request("GET", "/api/meetings/upcoming")
    assert status == 200
    assert isinstance(upcoming, list)
    [meeting] = upcoming
    assert meeting["id"] == created["id"]
    assert meeting["topic"] == "Разобрать  резюме"


@pytest.mark.parametrize(
    ("topic", "expected"),
    [
        ("x", "x"),
        ("  я  ", "я"),
        ("\ufeff" + "я" * 200 + "\u0085", "я" * 200),
        ("😀" * 200, "😀" * 200),
        ("Разобрать  резюме", "Разобрать  резюме"),
        ("Разобрать\tрезюме", "Разобрать\tрезюме"),
    ],
)
def test_topic_accepts_unicode_and_code_point_boundaries(
    calendar: LiveServer, topic: str, expected: str
):
    status, created, _ = confirm(calendar, uuid4(), topic=topic)
    assert status == 201
    assert isinstance(created, dict)
    assert created["topic"] == expected


@pytest.mark.parametrize(
    ("changes", "code"),
    [
        ({"topic": ...}, "required"),
        ({"topic": None}, "invalid_value"),
        ({"topic": ""}, "invalid_value"),
        ({"topic": "   "}, "invalid_value"),
        ({"topic": "\u0085\ufeff\u3000"}, "invalid_value"),
        ({"topic": "Разобрать\nрезюме"}, "invalid_value"),
        ({"topic": "Разобрать\rрезюме"}, "invalid_value"),
        ({"topic": "Разобрать резюме\n"}, "invalid_value"),
        ({"topic": "\vРазобрать резюме"}, "invalid_value"),
        ({"topic": "Разобрать\fрезюме"}, "invalid_value"),
        ({"topic": "Разобрать\u0085резюме"}, "invalid_value"),
        ({"topic": "Разобрать\u2028резюме"}, "invalid_value"),
        ({"topic": "Разобрать\u2029резюме"}, "invalid_value"),
        ({"topic": "😀" * 201}, "invalid_value"),
        ({"topic": "я" * 201}, "invalid_value"),
    ],
)
def test_topic_validation_rejects_invalid_values(
    calendar: LiveServer, changes: dict, code: str
):
    before = meetings_count(calendar)
    problem = assert_problem(
        confirm(calendar, uuid4(), **changes), 422, "validation_failed"
    )
    assert field_errors(problem) == {("body", "/topic", code)}
    assert all(
        error["detail"].isascii() and error["detail"] for error in problem["errors"]
    )
    assert meetings_count(calendar) == before


def test_topic_errors_are_reported_with_contacts_and_time(calendar: LiveServer):
    problem = assert_problem(
        confirm(
            calendar,
            uuid4(),
            topic="   ",
            email="not-an-email",
            startAt="2026-12-08T10:07:00+03:00",
        ),
        422,
        "validation_failed",
    )
    assert field_errors(problem) == {
        ("body", "/topic", "invalid_value"),
        ("body", "/email", "invalid_email"),
        ("body", "/startAt", "invalid_value"),
    }
    assert meetings_count(calendar) == 0


def test_missing_topic_is_reported_with_other_invalid_fields(calendar: LiveServer):
    problem = assert_problem(
        confirm(
            calendar,
            uuid4(),
            topic=...,
            email="not-an-email",
            startAt="2026-12-08T10:07:00+03:00",
        ),
        422,
        "validation_failed",
    )
    assert field_errors(problem) == {
        ("body", "/topic", "required"),
        ("body", "/email", "invalid_email"),
        ("body", "/startAt", "invalid_value"),
    }
    assert meetings_count(calendar) == 0


def test_idempotent_reply_uses_normalized_topic(calendar: LiveServer):
    key = uuid4()
    status, created, _ = confirm(calendar, key, topic="  Разобрать резюме  ")
    assert status == 201
    assert isinstance(created, dict)
    assert created["topic"] == "Разобрать резюме"

    for same in (
        "Разобрать резюме",
        "  Разобрать резюме  ",
        "\ufeffРазобрать резюме\u0085",
    ):
        assert confirm(calendar, key, topic=same)[:2] == (200, created)

    for changed in (
        "Разобрать  резюме",
        "Подготовиться к собеседованию",
        "разобрать резюме",
    ):
        problem = assert_problem(
            confirm(calendar, key, topic=changed), 409, "idempotency_key_reused"
        )
        assert problem["code"] == "idempotency_key_reused"

    assert meetings_count(calendar) == 1
    status, upcoming = calendar.request("GET", "/api/meetings/upcoming")
    assert status == 200
    assert isinstance(upcoming, list)
    [meeting] = upcoming
    assert meeting["id"] == created["id"]
    assert meeting["topic"] == "Разобрать резюме"


def test_repeat_with_topic_survives_midnight(calendar: LiveServer):
    key = uuid4()
    status, created, _ = confirm(calendar, key, topic="  Разобрать резюме  ")
    assert status == 201
    calendar.set_now("2026-12-07T21:00:00Z")
    assert confirm(calendar, key, topic="Разобрать резюме")[:2] == (200, created)
    assert meetings_count(calendar) == 1


def test_new_booking_without_topic_is_required(calendar: LiveServer):
    problem = assert_problem(
        confirm(calendar, uuid4(), topic=...), 422, "validation_failed"
    )
    assert field_errors(problem) == {("body", "/topic", "required")}
    assert meetings_count(calendar) == 0


@pytest.mark.parametrize(
    "start_at",
    [
        "2026-12-08T10:07:00+03:00",
        "2026-12-08T08:45:00+03:00",
    ],
)
def test_missing_topic_is_reported_with_off_grid_time(
    calendar: LiveServer, start_at: str
):
    problem = assert_problem(
        confirm(calendar, uuid4(), topic=..., startAt=start_at),
        422,
        "validation_failed",
    )
    assert field_errors(problem) == {
        ("body", "/topic", "required"),
        ("body", "/startAt", "invalid_value"),
    }
    assert meetings_count(calendar) == 0


def old_database(path: Path) -> None:
    migrations = Path(__file__).resolve().parents[1] / "migrations"
    with sqlite3.connect(path) as db:
        for name in (
            "001_meeting_types.sql",
            "002_meetings.sql",
            "003_booking_keys.sql",
        ):
            db.executescript((migrations / name).read_text())
        db.execute("PRAGMA user_version = 3")
        db.execute(
            """INSERT INTO meeting_types (id, name, description, duration_minutes)
               VALUES ('intro', 'Знакомство', 'Старое описание', 30)"""
        )
        db.execute(
            """INSERT INTO meetings (id, meeting_type_id, start_utc, end_utc, guest_name, email)
               VALUES ('old-meeting', 'intro', ?, ?, 'Анна', 'anna@example.com')""",
            (
                datetime.fromisoformat("2026-12-08T10:00:00+03:00").timestamp(),
                datetime.fromisoformat("2026-12-08T10:30:00+03:00").timestamp(),
            ),
        )
        db.execute(
            "INSERT INTO booking_keys (key, meeting_id) VALUES (?, 'old-meeting')",
            ("0b6b0e74-4e97-4e91-8e99-2a0f4d1e5f73",),
        )


@contextmanager
def legacy_server(tmp_path: Path) -> Generator[LiveServer, None, None]:
    database = tmp_path / "calendar.sqlite3"
    old_database(database)
    static = tmp_path / "static"
    static.mkdir()
    (static / "index.html").write_text("<!doctype html><title>Static fixture</title>")
    (static / "assets").mkdir()
    (static / "assets" / "app.css").write_text("body { color: rebeccapurple; }")
    with socket.create_server(("127.0.0.1", 0)) as listener:
        port = listener.getsockname()[1]
        live = LiveServer(port, database)
        live.set_now("2026-12-07T20:59:59Z")
        server = subprocess.Popen(
            [
                sys.executable,
                "-m",
                "uvicorn",
                "clock_app:app",
                "--app-dir",
                "tests",
                "--fd",
                str(listener.fileno()),
            ],
            cwd=Path(__file__).resolve().parents[1],
            env={
                **os.environ,
                "CALENDAR_DB": str(database),
                "CALENDAR_STATIC_DIR": str(static),
                "TEST_CLOCK_FILE": str(tmp_path / "clock"),
            },
            pass_fds=(listener.fileno(),),
        )
    try:
        assert live.request("GET", "/api/health")[0] == 200
        yield live
    finally:
        server.terminate()
        try:
            server.wait(timeout=5)
        except subprocess.TimeoutExpired:
            server.kill()
            server.wait()


def test_legacy_meeting_and_key_remain_compatible(tmp_path: Path):
    key = "0b6b0e74-4e97-4e91-8e99-2a0f4d1e5f73"
    with legacy_server(tmp_path) as server:
        status, upcoming = server.request("GET", "/api/meetings/upcoming")
        assert status == 200
        assert isinstance(upcoming, list)
        [meeting] = upcoming
        assert meeting["id"] == "old-meeting"
        assert "topic" in meeting
        assert meeting["topic"] is None
        assert meeting["meetingTypeName"] == "Знакомство"

        status, types = server.request("GET", "/api/meeting-types")
        assert status == 200
        assert types == [
            {
                "id": "intro",
                "name": "Знакомство",
                "description": "Старое описание",
                "durationMinutes": 30,
            }
        ]

        old_body = {
            "meetingTypeId": "intro",
            "startAt": "2026-12-08T10:00:00+03:00",
            "guestName": "Анна",
            "email": "anna@example.com",
        }
        status, replayed, _ = server.request_with_headers(
            "POST", "/api/meetings", old_body, {"Idempotency-Key": key}
        )
        assert status == 200
        assert isinstance(replayed, dict)
        assert replayed["id"] == "old-meeting"
        assert replayed["topic"] is None

        server.set_now("2026-12-07T21:00:00Z")
        status, replayed, _ = server.request_with_headers(
            "POST", "/api/meetings", old_body, {"Idempotency-Key": key}
        )
        assert status == 200
        assert isinstance(replayed, dict)
        assert replayed["id"] == "old-meeting"

        problem = assert_problem(
            server.request_with_headers(
                "POST", "/api/meetings", old_body, {"Idempotency-Key": str(uuid4())}
            ),
            422,
            "validation_failed",
        )
        assert field_errors(problem) == {("body", "/topic", "required")}

        for topic, expected_code in [
            ("Новая тема", "idempotency_key_reused"),
            (None, "invalid_value"),
            ("   ", "invalid_value"),
        ]:
            status, problem, _ = server.request_with_headers(
                "POST",
                "/api/meetings",
                old_body | {"topic": topic},
                {"Idempotency-Key": key},
            )
            assert status == (409 if expected_code == "idempotency_key_reused" else 422)
            assert isinstance(problem, dict)
            if expected_code == "idempotency_key_reused":
                assert problem["code"] == expected_code
            else:
                assert field_errors(problem) == {("body", "/topic", "invalid_value")}
        assert meetings_count(server) == 1
