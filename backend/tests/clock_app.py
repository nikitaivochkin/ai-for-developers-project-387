"""Run the production ASGI application with a clock controlled by live HTTP tests."""

import os
from datetime import datetime
from pathlib import Path

from main import app
from schedule import clock

__all__ = ["app"]


def read_clock() -> datetime:
    return datetime.fromisoformat(Path(os.environ["TEST_CLOCK_FILE"]).read_text())


clock.now = read_clock
