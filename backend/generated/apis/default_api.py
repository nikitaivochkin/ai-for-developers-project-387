# Generated from the TypeSpec OpenAPI contract by OpenAPI Generator.
from fastapi import APIRouter, Body, Header, Path, Query, Response
import request_models
from calendar_api import CalendarApi
from typing import Annotated
from request_params import FullDate, HyphenatedUUID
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

router = APIRouter()
handlers = CalendarApi()


@router.get(
    "/api/booking-window",
    response_model_exclude_unset=True,
    responses={
        200: {"description": "The request has succeeded.", "model": BookingWindow},
        500: {"description": "Server error", "model": InternalError},
    },
)
def get_booking_window(
) -> BookingWindow:
    """14 календарных дней, начиная с завтрашнего дня по Москве."""
    return handlers.get_booking_window()


@router.get(
    "/api/health",
    response_model_exclude_unset=True,
    responses={
        200: {"description": "The request has succeeded.", "model": Health200Response},
    },
)
def health(
) -> Health200Response:
    """Существующая проверка доступности сервера."""
    return handlers.health()


@router.get(
    "/api/meeting-types",
    response_model_exclude_unset=True,
    responses={
        200: {"description": "The request has succeeded.", "model": List[MeetingType]},
        500: {"description": "Server error", "model": InternalError},
    },
)
def list_meeting_types(
) -> List[MeetingType]:
    """Все типы в порядке создания, включая типы без свободного времени."""
    return handlers.list_meeting_types()


@router.post(
    "/api/meeting-types",
    response_model_exclude_unset=True,
    responses={
        201: {"description": "The request has succeeded and a new resource has been created as a result.", "model": MeetingType},
        409: {"description": "The request conflicts with the current state of the server.", "model": TypeIdTaken},
        422: {"description": "Client error", "model": ValidationProblem},
        500: {"description": "Server error", "model": InternalError},
    },
)
def create_meeting_type(
    response: Response,
    *,
    meeting_type_input: Annotated[request_models.MeetingTypeInput, Body(description="")],
) -> MeetingType:
    """Создание типа не занимает время. Повтор идентификатора сохраняет исходный тип."""
    return handlers.create_meeting_type(meeting_type_input, response=response)


@router.get(
    "/api/meeting-types/{id}/availability",
    response_model_exclude_unset=True,
    responses={
        200: {"description": "The request has succeeded.", "model": List[CalendarDay]},
        404: {"description": "The server cannot find the requested resource.", "model": TypeNotFound},
        422: {"description": "Client error", "model": ValidationProblem},
        500: {"description": "Server error", "model": InternalError},
    },
)
def list_calendar_days(
    *,
    id: Annotated[StrictStr, Path(description="")],
    first_date: Annotated[FullDate, Query(description="", alias="firstDate")],
    last_date: Annotated[FullDate, Query(description="", alias="lastDate")],
) -> List[CalendarDay]:
    """Каждая московская дата включительного диапазона (1–42 дня) по порядку. Доступность каждого старта учитывает встречи всех типов."""
    return handlers.list_calendar_days(id, first_date, last_date)


@router.get(
    "/api/meeting-types/{id}/slots",
    response_model_exclude_unset=True,
    responses={
        200: {"description": "The request has succeeded.", "model": List[TimeInterval]},
        404: {"description": "The server cannot find the requested resource.", "model": TypeNotFound},
        409: {"description": "The request conflicts with the current state of the server.", "model": DateOutsideWindow},
        422: {"description": "Client error", "model": ValidationProblem},
        500: {"description": "Server error", "model": InternalError},
    },
)
def list_free_intervals(
    *,
    id: Annotated[StrictStr, Path(description="")],
    var_date: Annotated[FullDate, Query(description="", alias="date")],
) -> List[TimeInterval]:
    """Интервалы выбранного типа по возрастанию начала. Весь интервал входит в 09:00–18:00 по Москве и свободен для владельца. Возможные старты идут от 09:00 с шагом 15 минут."""
    return handlers.list_free_intervals(id, var_date)


@router.post(
    "/api/meetings",
    response_model_exclude_unset=True,
    responses={
        200: {"description": "The request has succeeded.", "model": Meeting},
        201: {"description": "The request has succeeded and a new resource has been created as a result.", "model": Meeting},
        404: {"description": "The server cannot find the requested resource.", "model": TypeNotFound},
        409: {"description": "The request conflicts with the current state of the server.", "model": ConfirmMeeting409Response},
        422: {"description": "Client error", "model": ValidationProblem},
        500: {"description": "Server error", "model": InternalError},
        503: {"description": "Service unavailable.", "model": ServiceUnavailable},
    },
)
def confirm_meeting(
    response: Response,
    *,
    idempotency_key: Annotated[HyphenatedUUID, Header(description="")],
    confirm_meeting_input: Annotated[request_models.ConfirmMeetingInput, Body(description="")],
) -> Meeting:
    """Первый запрос атомарно сохраняет встречу и ключ. Повтор с теми же данными возвращает исходный ответ до проверки текущего окна и занятости. Истечение ожидания записи — 503."""
    return handlers.confirm_meeting(idempotency_key, confirm_meeting_input, response=response)


@router.get(
    "/api/meetings/upcoming",
    response_model_exclude_unset=True,
    responses={
        200: {"description": "The request has succeeded.", "model": List[UpcomingMeeting]},
        500: {"description": "Server error", "model": InternalError},
    },
)
def list_upcoming_meetings(
) -> List[UpcomingMeeting]:
    """Подтверждённые встречи всех типов с началом строго позже текущего момента, отсортированные по возрастанию начала."""
    return handlers.list_upcoming_meetings()
