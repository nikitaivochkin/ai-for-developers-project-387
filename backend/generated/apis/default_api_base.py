# Generated from the TypeSpec OpenAPI contract by OpenAPI Generator.
from fastapi import HTTPException, Response
from datetime import date
from pydantic import StrictStr
from typing import List
from uuid import UUID
from generated.models.booking_window import BookingWindow
from generated.models.calendar_day import CalendarDay
from generated.models.confirm_meeting409_response import ConfirmMeeting409Response
from generated.models.confirm_meeting_input import ConfirmMeetingInput
from generated.models.date_outside_window import DateOutsideWindow
from generated.models.health200_response import Health200Response
from generated.models.internal_error import InternalError
from generated.models.meeting import Meeting
from generated.models.meeting_type import MeetingType
from generated.models.meeting_type_input import MeetingTypeInput
from generated.models.service_unavailable import ServiceUnavailable
from generated.models.time_interval import TimeInterval
from generated.models.type_id_taken import TypeIdTaken
from generated.models.type_not_found import TypeNotFound
from generated.models.upcoming_meeting import UpcomingMeeting
from generated.models.validation_problem import ValidationProblem


class BaseDefaultApi:
    def get_booking_window(
        self,
    ) -> BookingWindow:
        raise HTTPException(status_code=501)

    def health(
        self,
    ) -> Health200Response:
        raise HTTPException(status_code=501)

    def list_meeting_types(
        self,
    ) -> List[MeetingType]:
        raise HTTPException(status_code=501)

    def create_meeting_type(
        self,
        meeting_type_input: MeetingTypeInput,
        response: Response,
    ) -> MeetingType:
        raise HTTPException(status_code=501)

    def list_calendar_days(
        self,
        id: StrictStr,
        first_date: date,
        last_date: date,
    ) -> List[CalendarDay]:
        raise HTTPException(status_code=501)

    def list_free_intervals(
        self,
        id: StrictStr,
        var_date: date,
    ) -> List[TimeInterval]:
        raise HTTPException(status_code=501)

    def confirm_meeting(
        self,
        idempotency_key: UUID,
        confirm_meeting_input: ConfirmMeetingInput,
        response: Response,
    ) -> Meeting:
        raise HTTPException(status_code=501)

    def list_upcoming_meetings(
        self,
    ) -> List[UpcomingMeeting]:
        raise HTTPException(status_code=501)

