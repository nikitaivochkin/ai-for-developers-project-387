import sqlite3

from database import connect
from generated.models.meeting_type import MeetingType
from generated.models.meeting_type_input import MeetingTypeInput
from problems import ApiProblem


def trim_meeting_description(value: str) -> str:
    # Unicode White_Space plus U+FEFF, as defined by MeetingDescription.
    whitespace = (
        "\t\n\v\f\r \u0085\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005"
        "\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"
    )
    return value.strip(whitespace)


def meeting_type_from_row(row: sqlite3.Row) -> MeetingType:
    # Older databases can store either NULL or blank text for an absent description.
    description = trim_meeting_description(row["description"] or "") or None
    return MeetingType.model_validate({**dict(row), "description": description})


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
