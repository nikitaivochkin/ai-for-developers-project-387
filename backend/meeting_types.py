import sqlite3

from database import connect
from generated.models.meeting_type import MeetingType
from generated.models.meeting_type_input import MeetingTypeInput
from meeting_topic import TRIM_WHITESPACE
from problems import ApiProblem


def trim_meeting_description(value: str) -> str:
    # Unicode White_Space plus U+FEFF, as defined by MeetingDescription.
    return value.strip(TRIM_WHITESPACE)


def meeting_type_from_row(row: sqlite3.Row) -> MeetingType:
    # Older databases can store either NULL or blank text for an absent description.
    description = trim_meeting_description(row["description"] or "") or None
    data = dict(row)
    if description is None:
        data.pop("description", None)
    else:
        data["description"] = description
    return MeetingType.model_validate(data)


def list_meeting_types() -> list[MeetingType]:
    with connect() as connection:
        rows = connection.execute(
            """SELECT id, name, description, duration_minutes
               FROM meeting_types ORDER BY creation_order"""
        )
        return [meeting_type_from_row(row) for row in rows]


def create_meeting_type(data: MeetingTypeInput) -> MeetingType:
    with connect() as connection:
        row = connection.execute(
            """INSERT INTO meeting_types (id, name, description, duration_minutes)
               VALUES (?, ?, ?, ?) ON CONFLICT(id) DO NOTHING
               RETURNING id, name, description, duration_minutes""",
            (
                data.id,
                data.name,
                data.description,
                data.duration_minutes,
            ),
        ).fetchone()
        if row is None:
            raise ApiProblem("meeting_type_id_taken")
        return meeting_type_from_row(row)


def get_meeting_type(
    connection: sqlite3.Connection, type_id: str
) -> MeetingType | None:
    row = connection.execute(
        """SELECT id, name, description, duration_minutes FROM meeting_types WHERE id = ?""",
        (type_id,),
    ).fetchone()
    return meeting_type_from_row(row) if row else None
