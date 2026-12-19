import sqlite3

import pytest
from conftest import LiveServer


def test_owner_creates_meeting_type_visible_in_catalog(live_server: LiveServer) -> None:
    status, created = live_server.request(
        "POST",
        "/api/meeting-types",
        {
            "id": "call-20",
            "name": "  Звонок ",
            "description": " \ufeff\u0085Обсудим задачу\u0085\ufeff  ",
            "durationMinutes": 20,
        },
    )

    assert status == 201
    assert created == {
        "id": "call-20",
        "name": "Звонок",
        "description": "Обсудим задачу",
        "durationMinutes": 20,
    }
    assert live_server.request("GET", "/api/meeting-types") == (200, [created])
    assert live_server.request("GET", "/api/meetings/upcoming") == (200, [])


@pytest.mark.parametrize(
    ("description", "code"),
    [
        ({}, "required"),
        ({"description": ""}, "invalid_value"),
        ({"description": "   "}, "invalid_value"),
        ({"description": "\ufeff"}, "invalid_value"),
        ({"description": "\u0085"}, "invalid_value"),
    ],
)
def test_creation_requires_nonblank_description(
    live_server: LiveServer, description: dict, code: str
) -> None:
    path = "/api/meeting-types"
    status, problem = live_server.request(
        "POST",
        path,
        {"id": "intro", "name": "Звонок", "durationMinutes": 30, **description},
    )
    assert status == 422
    assert isinstance(problem, dict)
    assert problem["code"] == "validation_failed"
    assert [(e["in"], e["pointer"], e["code"]) for e in problem["errors"]] == [
        ("body", "/description", code)
    ]
    assert live_server.request("GET", path) == (200, [])


def test_duplicate_id_keeps_original_type_and_name_can_repeat(
    live_server: LiveServer,
) -> None:
    original = {
        "id": "intro",
        "name": "Звонок",
        "description": "Вопросы",
        "durationMinutes": 1,
    }
    another = {**original, "id": "a" * 64, "durationMinutes": 540}
    path = "/api/meeting-types"
    assert live_server.request("POST", path, original) == (201, original)
    status, problem, headers = live_server.request_with_headers(
        "POST", path, {**original, "name": "Другое название"}
    )
    assert status == 409
    assert headers.get_content_type() == "application/problem+json"
    assert isinstance(problem, dict)
    assert problem["code"] == "meeting_type_id_taken"
    assert problem["type"] == "/problems/meeting_type_id_taken"
    assert problem["status"] == 409
    assert any("А" <= char <= "я" for char in problem["title"])
    assert live_server.request("POST", path, another) == (201, another)
    assert live_server.request("GET", path) == (200, [original, another])


def test_invalid_fields_reported_together(live_server: LiveServer) -> None:
    status, problem, headers = live_server.request_with_headers(
        "POST",
        "/api/meeting-types",
        {"id": "intro", "name": "  ", "durationMinutes": 541, "description": None},
    )
    assert status == 422
    assert headers.get_content_type() == "application/problem+json"
    assert isinstance(problem, dict)
    assert problem["type"] == "/problems/validation_failed"
    assert problem["status"] == 422
    assert problem["code"] == "validation_failed"
    assert any("А" <= char <= "я" for char in problem["title"])
    assert {
        (field["in"], field["pointer"], field["code"]) for field in problem["errors"]
    } == {
        ("body", "/name", "invalid_value"),
        ("body", "/durationMinutes", "invalid_value"),
        ("body", "/description", "invalid_value"),
    }
    assert all(
        field["detail"] and field["detail"].isascii() for field in problem["errors"]
    )
    assert live_server.request("GET", "/api/meeting-types") == (200, [])


@pytest.mark.parametrize(
    ("changes", "field", "code"),
    [
        ({"id": "ab--cd"}, "id", "invalid_value"),
        ({"id": "A"}, "id", "invalid_value"),
        ({"id": "a" * 65}, "id", "invalid_value"),
        ({"id": "intro\n"}, "id", "invalid_value"),
        ({"durationMinutes": 0}, "durationMinutes", "invalid_value"),
        ({"durationMinutes": 20.5}, "durationMinutes", "invalid_value"),
        ({"durationMinutes": "20"}, "durationMinutes", "invalid_value"),
        ({"duration_minutes": 20}, "durationMinutes", "required"),
    ],
)
def test_contract_rejects_invalid_id_or_duration(
    live_server: LiveServer, changes: dict, field: str, code: str
) -> None:
    data = {"name": "Звонок", "id": "intro", "description": "Вопросы", **changes}
    if not any(key.startswith("duration") for key in changes):
        data["durationMinutes"] = 20
    status, problem = live_server.request("POST", "/api/meeting-types", data)
    assert status == 422
    assert isinstance(problem, dict)
    assert [(e["pointer"], e["code"]) for e in problem["errors"]] == [
        (f"/{field}", code)
    ]


def test_storage_failure_returns_internal_error(live_server: LiveServer) -> None:
    assert live_server.request("GET", "/api/meeting-types") == (200, [])
    with sqlite3.connect(live_server.database) as connection:
        connection.execute("""
            CREATE TRIGGER write_failure BEFORE INSERT ON meeting_types
            BEGIN SELECT RAISE(FAIL, 'private storage details'); END
        """)
    status, problem, headers = live_server.request_with_headers(
        "POST",
        "/api/meeting-types",
        {
            "id": "intro",
            "name": "Звонок",
            "description": "Вопросы",
            "durationMinutes": 20,
        },
    )
    assert status == 500
    assert headers.get_content_type() == "application/problem+json"
    assert isinstance(problem, dict)
    assert problem["type"] == "/problems/internal_error"
    assert problem["status"] == 500
    assert problem["code"] == "internal_error"
    assert "private storage details" not in str(problem)
