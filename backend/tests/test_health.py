import json
from pathlib import Path

from conftest import LiveServer


def test_server_responds_to_health_request(live_server: LiveServer) -> None:
    assert live_server.request("GET", "/api/health") == (200, {"status": "ok"})


def test_server_publishes_the_typespec_contract(live_server: LiveServer) -> None:
    contract = Path(__file__).resolve().parents[2] / "api" / "openapi.json"
    assert live_server.request("GET", "/openapi.json") == (
        200,
        json.loads(contract.read_text()),
    )
