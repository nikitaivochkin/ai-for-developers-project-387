"""Normalization and validation rules for a meeting topic."""

from problems import field_error

TRIM_WHITESPACE = (
    "\t\n\v\f\r \u0085\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005"
    "\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"
)
LINE_BREAKS = "\n\r\v\f"
INNER_LINE_SEPARATORS = "\u0085\u2028\u2029"
MAX_TOPIC_LENGTH = 200


def missing_topic_error() -> dict[str, str]:
    return field_error(("body", "topic"), "missing", "Field required.")


def trim_meeting_topic(value: str) -> str:
    return value.strip(TRIM_WHITESPACE)


def normalize_meeting_topic(value: str) -> str:
    if any(char in value for char in LINE_BREAKS):
        raise ValueError("The meeting topic must be a single line without line breaks.")
    normalized = trim_meeting_topic(value)
    if any(char in normalized for char in INNER_LINE_SEPARATORS):
        raise ValueError("The meeting topic must be a single line without line breaks.")
    if not normalized:
        raise ValueError("Enter a meeting topic.")
    if len(normalized) > MAX_TOPIC_LENGTH:
        raise ValueError("Enter a meeting topic of at most 200 characters.")
    return normalized
