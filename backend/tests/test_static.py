import json

import pytest
from conftest import LiveServer


def test_root_serves_the_frontend(live_server: LiveServer) -> None:
    status, body, headers = live_server.request_text("/")

    assert status == 200
    assert headers.get_content_type() == "text/html"
    assert body == "<!doctype html><title>Static fixture</title>"


def test_frontend_asset_is_served_with_its_content_type(
    live_server: LiveServer,
) -> None:
    status, body, headers = live_server.request_text("/assets/app.css")

    assert status == 200
    assert headers.get_content_type() == "text/css"
    assert body == "body { color: rebeccapurple; }"


def test_unknown_api_route_does_not_return_the_frontend(
    live_server: LiveServer,
) -> None:
    status, body, headers = live_server.request_text("/api/not-a-route")

    assert status == 404
    assert headers.get_content_type() == "application/problem+json"
    assert json.loads(body) == {
        "type": "/problems/not_found",
        "title": "Маршрут не найден",
        "status": 404,
        "code": "not_found",
    }


@pytest.mark.parametrize("path", ["/booking", "/meeting-types", "/meetings/upcoming"])
def test_client_routes_serve_the_frontend(path: str, live_server: LiveServer) -> None:
    status, body, headers = live_server.request_text(path)

    assert status == 200
    assert headers.get_content_type() == "text/html"
    assert body == "<!doctype html><title>Static fixture</title>"
