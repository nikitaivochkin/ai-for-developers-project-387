import sqlite3

from conftest import LiveServer


def test_empty_catalog(live_server: LiveServer) -> None:
    assert live_server.request("GET", "/api/meeting-types") == (200, [])


def test_catalog_preserves_creation_order_for_same_timestamp(
    live_server: LiveServer,
) -> None:
    assert live_server.request("GET", "/api/meeting-types") == (200, [])
    with sqlite3.connect(live_server.database) as connection:
        connection.executemany(
            """INSERT INTO meeting_types (id, name, description, duration_minutes, created_at)
               VALUES (?, ?, ?, ?, '2026-12-07 09:00:00')""",
            [
                ("intro", "Знакомство", "Обсудим задачу", 30),
                ("consult", "Консультация", None, 20),
            ],
        )

    assert live_server.request("GET", "/api/meeting-types") == (
        200,
        [
            {
                "id": "intro",
                "name": "Знакомство",
                "description": "Обсудим задачу",
                "durationMinutes": 30,
            },
            {"id": "consult", "name": "Консультация", "durationMinutes": 20},
        ],
    )
