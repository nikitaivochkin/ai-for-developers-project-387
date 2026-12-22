"""Request-specific normalization on top of the generated TypeSpec models."""

import re

from email_validator import validate_email
from pydantic import ConfigDict, field_validator

from generated.models.confirm_meeting_input import (
    ConfirmMeetingInput as GeneratedConfirmMeetingInput,
)
from generated.models.meeting_type_input import (
    MeetingTypeInput as GeneratedMeetingTypeInput,
)
from meeting_topic import normalize_meeting_topic
from meeting_types import trim_meeting_description

__all__ = ["ConfirmMeetingInput", "MeetingTypeInput"]


class MeetingTypeInput(GeneratedMeetingTypeInput):
    model_config = ConfigDict(validate_by_name=False, validate_by_alias=True)

    @field_validator("id")
    @classmethod
    def reject_final_newline(cls, value: str) -> str:
        # Python's regex $ also matches just before a final newline.
        if value.endswith("\n"):
            raise ValueError(
                "The identifier must contain only lowercase letters, digits and hyphens."
            )
        return value

    @field_validator("name", mode="before")
    @classmethod
    def trim_name(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @field_validator("description", mode="before")
    @classmethod
    def trim_description(cls, value: object) -> object:
        return trim_meeting_description(value) if isinstance(value, str) else value


class ConfirmMeetingInput(GeneratedConfirmMeetingInput):
    model_config = ConfigDict(validate_by_name=False, validate_by_alias=True)

    @field_validator("topic", mode="before")
    @classmethod
    def normalize_topic(cls, value: object) -> object:
        if value is None:
            raise ValueError("Enter a meeting topic.")
        return normalize_meeting_topic(value) if isinstance(value, str) else value

    @field_validator("guest_name")
    @classmethod
    def guest_name_validate_regular_expression(cls, value: str) -> str:
        # Preserve the submitted name for exact idempotency comparisons.
        if not value.strip():
            raise ValueError("Enter a nonblank name.")
        return value

    @field_validator("meeting_type_id")
    @classmethod
    def reject_final_newline(cls, value: str) -> str:
        return MeetingTypeInput.reject_final_newline(value)

    @field_validator("email")
    @classmethod
    def require_email(cls, value: str) -> str:
        validate_email(value, check_deliverability=False)
        return value

    @field_validator("start_at", mode="before")
    @classmethod
    def require_offset_datetime(cls, value: object) -> str:
        # Pydantic also accepts Unix timestamps and silently truncates submicroseconds.
        if not isinstance(value, str) or not re.fullmatch(
            r"[0-9]{4}-[0-9]{2}-[0-9]{2}[Tt][0-9]{2}:[0-9]{2}:[0-9]{2}"
            r"(?:[.]0+)?(?:[Zz]|[+-][0-9]{2}:[0-9]{2})",
            value,
        ):
            raise ValueError(
                "Select a whole-second RFC 3339 start time with an offset."
            )
        return value
