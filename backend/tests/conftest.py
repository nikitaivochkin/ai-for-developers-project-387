import json
import os
import socket
import subprocess
import sys
from collections.abc import Iterator
from dataclasses import dataclass
from http.client import HTTPConnection, HTTPMessage
from pathlib import Path

import pytest


@dataclass
class LiveServer:
    port: int
    database: Path

    def set_now(self, iso_datetime: str) -> None:
        clock_file = self.database.with_name("clock")
        pending = clock_file.with_suffix(".tmp")
        pending.write_text(iso_datetime)
        pending.replace(clock_file)

    def request(
        self,
        method: str,
        path: str,
        body: object = None,
        headers: dict[str, str] | None = None,
    ) -> tuple[int, object]:
        status, payload, _ = self.request_with_headers(method, path, body, headers)
        return status, payload

    def _request(
        self,
        method: str,
        path: str,
        body: str | None = None,
        headers: dict[str, str] | None = None,
    ) -> tuple[int, bytes, HTTPMessage]:
        connection = HTTPConnection("127.0.0.1", self.port, timeout=10)
        try:
            connection.request(method, path, body=body, headers=headers or {})
            response = connection.getresponse()
            return response.status, response.read(), response.headers
        finally:
            connection.close()

    def request_text(self, path: str) -> tuple[int, str, HTTPMessage]:
        status, payload, headers = self._request("GET", path)
        return status, payload.decode(), headers

    def request_with_headers(
        self,
        method: str,
        path: str,
        body: object = None,
        headers: dict[str, str] | None = None,
    ) -> tuple[int, object, HTTPMessage]:
        status, payload, response_headers = self._request(
            method,
            path,
            body=None if body is None else json.dumps(body),
            headers={"Content-Type": "application/json", **(headers or {})},
        )
        return status, json.loads(payload), response_headers


@pytest.fixture
def live_server(tmp_path: Path) -> Iterator[LiveServer]:
    database = tmp_path / "calendar.sqlite3"
    static = tmp_path / "static"
    static.mkdir()
    (static / "index.html").write_text("<!doctype html><title>Static fixture</title>")
    (static / "assets").mkdir()
    (static / "assets" / "app.css").write_text("body { color: rebeccapurple; }")
    with socket.create_server(("127.0.0.1", 0)) as listener:
        port = listener.getsockname()[1]
        live = LiveServer(port, database)
        live.set_now("2026-12-07T20:59:59Z")
        server = subprocess.Popen(
            [
                sys.executable,
                "-m",
                "uvicorn",
                "clock_app:app",
                "--app-dir",
                "tests",
                "--fd",
                str(listener.fileno()),
            ],
            cwd=Path(__file__).resolve().parents[1],
            env={
                **os.environ,
                "CALENDAR_DB": str(database),
                "CALENDAR_STATIC_DIR": str(static),
                "TEST_CLOCK_FILE": str(tmp_path / "clock"),
            },
            pass_fds=(listener.fileno(),),
        )

    try:
        assert live.request("GET", "/api/health")[0] == 200
        yield live
    finally:
        server.terminate()
        try:
            server.wait(timeout=5)
        except subprocess.TimeoutExpired:
            server.kill()
            server.wait()
