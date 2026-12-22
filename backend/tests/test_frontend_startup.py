"""A listening Vite port is not enough to start browser navigation."""

from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, HTTPServer
from threading import Thread
from unittest.mock import patch

import pytest
from browser_booking import frontend_url  # noqa: F401
from conftest import LiveServer


@pytest.fixture
def requests() -> list[str]:
    return []


@pytest.fixture
def free_tcp_port(live_server: LiveServer, requests: list[str]) -> Iterator[int]:
    class Startup(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            requests.append(self.path)
            if len(requests) == 1:
                # Vite briefly takes the port, then closes the connection.
                return
            self.send_response(503 if len(requests) == 2 else 200)
            self.end_headers()

    with HTTPServer(("127.0.0.1", 0), Startup) as server:
        thread = Thread(target=server.serve_forever, args=(0.01,))
        thread.start()
        try:
            with patch("browser_booking.subprocess.Popen") as vite:
                vite.return_value.poll.return_value = None
                yield server.server_port
        finally:
            server.shutdown()
            thread.join()


@pytest.mark.usefixtures("frontend_url")
def test_frontend_url_waits_for_a_successful_page_load(requests: list[str]) -> None:
    assert requests == ["/", "/", "/"]
