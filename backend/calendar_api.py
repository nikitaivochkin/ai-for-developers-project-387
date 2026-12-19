from datetime import date
from uuid import UUID

from fastapi import Response

import meeting_types
from generated.apis.default_api_base import BaseDefaultApi
from generated.models.booking_window import BookingWindow
from generated.models.calendar_day import CalendarDay
from generated.models.confirm_meeting_input import ConfirmMeetingInput
from generated.models.health200_response import Health200Response
from generated.models.meeting import Meeting
from generated.models.meeting_type import MeetingType
from generated.models.meeting_type_input import MeetingTypeInput
from generated.models.time_interval import TimeInterval
from generated.models.upcoming_meeting import UpcomingMeeting
from schedule import availability, clock, confirmation, upcoming


class CalendarApi(BaseDefaultApi):
    def list_upcoming_meetings(self) -> list[UpcomingMeeting]:
        return upcoming.list_upcoming_meetings(clock.now())

    def get_booking_window(self) -> BookingWindow:
        return availability.booking_window(clock.now())

    def list_free_intervals(self, id: str, var_date: date) -> list[TimeInterval]:
        return availability.list_free_intervals(id, var_date)

    def list_calendar_days(
        self, id: str, first_date: date, last_date: date
    ) -> list[CalendarDay]:
        return availability.list_calendar_days(id, first_date, last_date)

    def health(self) -> Health200Response:
        return Health200Response(status="ok")

    def list_meeting_types(self) -> list[MeetingType]:
        return meeting_types.list_meeting_types()

    def create_meeting_type(
        self, meeting_type_input: MeetingTypeInput, response: Response
    ) -> MeetingType:
        result = meeting_types.create_meeting_type(meeting_type_input)
        response.status_code = 201
        return result

    def confirm_meeting(
        self,
        idempotency_key: UUID,
        confirm_meeting_input: ConfirmMeetingInput,
        response: Response,
    ) -> Meeting:
        meeting, created = confirmation.confirm_meeting(
            idempotency_key, confirm_meeting_input
        )
        response.status_code = 201 if created else 200
        return meeting
