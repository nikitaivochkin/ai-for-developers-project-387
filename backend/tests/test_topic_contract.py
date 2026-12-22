import importlib
import json
import sqlite3
import sys
from pathlib import Path
from uuid import uuid4

import pytest
from conftest import LiveServer
from pydantic import ValidationError


def confirm_meeting_input_model():
    backend = str(Path(__file__).resolve().parents[1])
    if backend not in sys.path:
        sys.path.insert(0, backend)
    return importlib.import_module(
        "generated.models.confirm_meeting_input"
    ).ConfirmMeetingInput


def test_contract_accepts_200_code_point_topic_with_edge_whitespace() -> None:
    contract = json.loads(
        (Path(__file__).resolve().parents[2] / "api" / "openapi.json").read_text()
    )
    topic_schema = contract["components"]["schemas"]["MeetingTopic"]
    topic = " " + "я" * 200 + " "
    try:
        parsed = confirm_meeting_input_model()(
            meetingTypeId="intro",
            startAt="2026-12-08T10:00:00+03:00",
            guestName="Анна",
            email="anna@example.com",
            topic=topic,
        )
    except ValidationError:
        parsed = None
    assert (
        "maxLength" not in topic_schema and parsed is not None and parsed.topic == topic
    ), "Contract rejects a 200 code point topic with edge whitespace"


def test_contract_rejects_topic_with_final_newline() -> None:
    with pytest.raises(ValidationError) as error:
        confirm_meeting_input_model()(
            meetingTypeId="intro",
            startAt="2026-12-08T10:00:00+03:00",
            guestName="Анна",
            email="anna@example.com",
            topic="Разобрать резюме\n",
        )
    assert [issue["loc"] for issue in error.value.errors()] == [("topic",)]


def test_server_still_rejects_topic_over_200_code_points_after_trimming(
    live_server: LiveServer,
) -> None:
    with sqlite3.connect(live_server.database) as db:
        db.execute(
            "INSERT INTO meeting_types (id, name, duration_minutes) VALUES (?, ?, ?)",
            ("intro", "Знакомство", 30),
        )
    status, problem, _ = live_server.request_with_headers(
        "POST",
        "/api/meetings",
        {
            "meetingTypeId": "intro",
            "startAt": "2026-12-08T10:00:00+03:00",
            "guestName": "Анна",
            "email": "anna@example.com",
            "topic": "  " + "я" * 201 + "  ",
        },
        {"Idempotency-Key": str(uuid4())},
    )
    assert (
        status == 422
        and isinstance(problem, dict)
        and problem.get("code") == "validation_failed"
    ), "Server accepted a topic over 200 code points after trimming"
