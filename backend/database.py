import os
import sqlite3
from collections.abc import Generator
from contextlib import closing, contextmanager
from pathlib import Path

BACKEND = Path(__file__).resolve().parent


@contextmanager
def connect() -> Generator[sqlite3.Connection, None, None]:
    path = os.environ.get("CALENDAR_DB", BACKEND / "calendar.sqlite3")
    with closing(sqlite3.connect(path, autocommit=True)) as connection:
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA foreign_keys = ON")
        yield connection


def migrate() -> None:
    with connect() as connection:
        # Serialize startup even when two Uvicorn workers open the same database.
        connection.execute("BEGIN IMMEDIATE")
        version = connection.execute("PRAGMA user_version").fetchone()[0]
        for migration in sorted((BACKEND / "migrations").glob("*.sql")):
            number = int(migration.name.split("_", 1)[0])
            if number > version:
                connection.executescript(migration.read_text())
                connection.execute(f"PRAGMA user_version = {number}")
        connection.execute("COMMIT")
