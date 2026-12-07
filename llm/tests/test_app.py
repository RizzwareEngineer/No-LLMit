import pytest
import requests
import urllib3
from fastapi.testclient import TestClient

import app
from conftest import preflop_request
from prompts import prompt_version
from providers import openrouter


@pytest.fixture
def client():
    return TestClient(app.app)


def test_prompt_render_is_the_prompt_decide_sends(client):
    request = preflop_request().model_dump()
    rendered = client.post("/prompt", json=request).json()
    decided = client.post("/decide", json=request).json()
    assert rendered["prompt_version"] == prompt_version
    assert rendered["prompt"] == decided["prompt"]
    assert rendered["prompt"].startswith("Blinds 5/10")


def test_decide_log_line_carries_the_request_seat(client, caplog):
    request = preflop_request()
    with caplog.at_level("INFO", logger=app.logger.name):
        client.post("/decide", json=request.model_dump())
    [line] = [r.getMessage() for r in caplog.records if r.getMessage().startswith("decide ")]
    assert f" seat={request.seat} " in line


class FakeResponse:
    def __init__(self, body):
        self.body = body

    def raise_for_status(self):
        pass

    def json(self):
        return self.body


def openrouter_reply(monkeypatch, content, finish_reason, sent=None):
    monkeypatch.setenv("OPENROUTER_API_KEY", "test")

    def post(url, headers, json, timeout):
        if sent is not None:
            sent.update(json)
        return FakeResponse({
            "id": "gen-123",
            "provider": "DeepInfra",
            "model": "microsoft/phi-4",
            "choices": [{"finish_reason": finish_reason, "message": {"content": content, "reasoning": "Thinking..."}}],
            "usage": {"prompt_tokens": 500, "completion_tokens": 1536, "completion_tokens_details": {"reasoning_tokens": 1500},
                      "prompt_tokens_details": {"cached_tokens": 8}},
        })

    monkeypatch.setattr(openrouter.requests, "post", post)


def test_openrouter_reply_and_metadata(monkeypatch):
    sent = {}
    openrouter_reply(monkeypatch, "ACTION: ALL IN\nAMOUNT: 0", "stop", sent)
    result = openrouter.complete(preflop_request(), [{"role": "user", "content": "x"}], 7)
    assert result["raw"] == "ACTION: ALL IN\nAMOUNT: 0"
    assert result["reasoning_tokens"] == 1500 and result["finish_reason"] == "stop"
    assert result["upstream_provider"] == "DeepInfra" and result["model"] == "microsoft/phi-4"
    assert (result["reasoning"], result["generation_id"], result["cached_tokens"]) == ("Thinking...", "gen-123", 8)
    assert sent["model"] == "microsoft/phi-4"
    assert (sent["temperature"], sent["max_tokens"], sent["reasoning"]) == (0.7, 1536, {"max_tokens": 1024})


def test_openrouter_truncated_think_is_a_reply(monkeypatch):
    openrouter_reply(monkeypatch, "", "length")
    assert openrouter.complete(preflop_request(), [], 7)["raw"] == ""


def test_openrouter_body_read_stall_is_a_read_timeout(monkeypatch):
    monkeypatch.setenv("OPENROUTER_API_KEY", "test")
    stall = urllib3.exceptions.ReadTimeoutError(None, None, "Read timed out.")

    def post(url, headers, json, timeout):
        raise requests.ConnectionError(stall)

    monkeypatch.setattr(openrouter.requests, "post", post)
    with pytest.raises(requests.ReadTimeout):
        openrouter.complete(preflop_request(), [], 7)


def test_openrouter_spend(monkeypatch):
    monkeypatch.setenv("OPENROUTER_API_KEY", "test")
    monkeypatch.setattr(openrouter, "_spend_cache", {"at": 0.0, "value": None})
    monkeypatch.setattr(openrouter.requests, "get", lambda url, headers, timeout: FakeResponse({"data": {"limit": 10, "limit_remaining": 7.5}}))
    assert openrouter.get_spend() == {"used_usd": 2.5, "limit_usd": 10}


def test_token_guards_every_route_but_health(monkeypatch, client):
    monkeypatch.setattr(app, "SERVICE_TOKEN", "s3cret")
    assert client.get("/health").status_code == 200
    assert client.post("/decide", json=preflop_request().model_dump()).status_code == 401
    assert client.get("/usage", headers={"Authorization": "Bearer wrong"}).status_code == 401
    ok = client.post("/decide", json=preflop_request().model_dump(), headers={"Authorization": "Bearer s3cret"})
    assert ok.status_code == 200
