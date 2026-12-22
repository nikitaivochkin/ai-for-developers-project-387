from datetime import UTC, datetime

from database import connect
from generated.models.upcoming_meeting import UpcomingMeeting


def list_upcoming_meetings(now: datetime) -> list[UpcomingMeeting]:
    with connect() as connection:
        rows = connection.execute(
            """SELECT m.id, m.meeting_type_id, t.name, m.start_utc, m.end_utc,
                      m.guest_name, m.email, m.topic
               FROM meetings AS m JOIN meeting_types AS t ON t.id = m.meeting_type_id
               WHERE m.start_utc > ?
               ORDER BY m.start_utc""",
            (now.timestamp(),),
        )
        return [
            UpcomingMeeting(
                id=row["id"],
                meetingTypeId=row["meeting_type_id"],
                meetingTypeName=row["name"],
                startAt=datetime.fromtimestamp(row["start_utc"], UTC),
                endAt=datetime.fromtimestamp(row["end_utc"], UTC),
                guestName=row["guest_name"].strip(),
                email=row["email"],
                topic=row["topic"],
            )
            for row in rows
        ]
