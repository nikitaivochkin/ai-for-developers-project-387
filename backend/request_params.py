import re
from datetime import date
from typing import Annotated
from uuid import UUID

from pydantic import BeforeValidator


def require_full_date(value: object) -> str:
    if not isinstance(value, str) or not re.fullmatch(
        r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value
    ):
        raise ValueError("Use a calendar date in YYYY-MM-DD format.")
    return value


FullDate = Annotated[date, BeforeValidator(require_full_date)]


def require_hyphenated_uuid(value: str) -> UUID:
    parsed = UUID(value)
    if str(parsed) != value.lower():
        raise ValueError("Use a hyphenated UUID.")
    return parsed


HyphenatedUUID = Annotated[UUID, BeforeValidator(require_hyphenated_uuid)]
