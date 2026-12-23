import importlib.util
from pathlib import Path

import pytest
import requests
import urllib3
from fastapi.testclient import TestClient

import app
import registry
from conftest import preflop_request
from fakes import ScriptedProvider
from prompts import prompt_version
from providers import mock, openrouter

APP_SOURCE = Path(__file__).resolve().parents[1] / "app.py"
CHECK_FACING_A_BET = "ACTION: check\nAMOUNT: 0\nREASON: Free card."
CALL = "ACTION: call\nAMOUNT: 0\nREASON: Price is right."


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
    assert sent["usage"] == {"include": True}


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


GUARDED_ROUTES = [("GET", "/usage"), ("GET", "/prompt"), ("POST", "/prompt"), ("GET", "/models"), ("POST", "/decide")]


def test_token_guards_every_route_but_health(monkeypatch, client):
    monkeypatch.setattr(app, "SERVICE_TOKEN", "s3cret")
    assert client.get("/health").status_code == 200
    assert client.post("/decide", json=preflop_request().model_dump()).status_code == 401
    assert client.get("/usage", headers={"Authorization": "Bearer wrong"}).status_code == 401
    ok = client.post("/decide", json=preflop_request().model_dump(), headers={"Authorization": "Bearer s3cret"})
    assert ok.status_code == 200
    served = {(m, r.path) for r in app.app.routes for m in getattr(r, "methods", ())}
    assert served == {*GUARDED_ROUTES, ("GET", "/health")}
    body = preflop_request().model_dump()
    for method, path in GUARDED_ROUTES:
        for headers in ({}, {"Authorization": "Bearer s3cretX"}, {"Authorization": "Bearer s3cre"}, {"Authorization": "Bearer s"},
                        {"Authorization": "Basic s3cret"}, {"Authorization": "s3cret"}, {"Authorization": "bearer s3cret"},
                        {"Authorization": "Bearer S3CRET"}, {"Authorization": "x Bearer s3cret"}):
            assert client.request(method, path, json=body, headers=headers).status_code == 401, (method, path, headers)
        assert client.request(method, path, json=body, headers={"Authorization": "Bearer s3cret"}).status_code == 200, (method, path)


def known_usage_replies():
    return ScriptedProvider(
        {"raw": CHECK_FACING_A_BET, "model": "vendor/model-2", "finish_reason": "stop", "reasoning_tokens": 12,
         "usage": {"prompt_tokens": 100, "completion_tokens": 20, "cost": 0.25}},
        {"raw": CALL, "model": "vendor/model-2", "finish_reason": "stop", "reasoning_tokens": 7,
         "usage": {"prompt_tokens": 130, "completion_tokens": 25, "cost": 0.5}},
    )


def test_decide_answers_with_the_cost_and_token_counts_summed_over_the_turn(monkeypatch, client):
    monkeypatch.setattr(app, "complete", known_usage_replies())
    body = client.post("/decide", json=preflop_request().model_dump()).json()
    assert (body["status"], body["retried"], body["action"]) == ("ok", True, "CALL")
    assert (body["tokens_in"], body["tokens_out"], body["reasoning_tokens"], body["cost_usd"]) == (230, 45, 19, 0.75)


def app_loaded_under(monkeypatch, env):
    for name in ("LLM_PROVIDER", "OPENROUTER_API_KEY", "LLM_SERVICE_TOKEN"):
        monkeypatch.delenv(name, raising=False)
    for name, value in env.items():
        monkeypatch.setenv(name, value)
    spec = importlib.util.spec_from_file_location("app_loaded_under_test_env", APP_SOURCE)
    assert spec is not None and spec.loader is not None
    loaded = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(loaded)
    return loaded


@pytest.mark.parametrize("env,provider", [
    pytest.param({}, "mock", id="nothing set and no key is mock"),
    pytest.param({"OPENROUTER_API_KEY": "k"}, "openrouter", id="nothing set with a key is openrouter"),
    pytest.param({"OPENROUTER_API_KEY": ""}, "mock", id="nothing set and an empty key is mock"),
    pytest.param({"LLM_PROVIDER": "auto", "OPENROUTER_API_KEY": ""}, "mock", id="auto with an empty key is mock"),
    pytest.param({"LLM_PROVIDER": "auto"}, "mock", id="auto without a key is mock"),
    pytest.param({"LLM_PROVIDER": "auto", "OPENROUTER_API_KEY": "k"}, "openrouter", id="auto with a key is openrouter"),
    pytest.param({"LLM_PROVIDER": "mock", "OPENROUTER_API_KEY": "k"}, "mock", id="mock even with a key"),
    pytest.param({"LLM_PROVIDER": "openrouter", "OPENROUTER_API_KEY": "k"}, "openrouter", id="openrouter with a key"),
])
def test_the_provider_chosen_at_start_follows_the_environment(monkeypatch, env, provider):
    loaded = app_loaded_under(monkeypatch, env)
    assert loaded.PROVIDER == provider
    assert loaded.complete is {"mock": mock.complete, "openrouter": openrouter.complete}[provider]
    assert TestClient(loaded.app).get("/health").json() == {"status": "ok", "provider": provider}


@pytest.mark.parametrize("provider", ["mock", "openrouter"])
def test_models_seats_the_lineup_under_every_provider(monkeypatch, provider):
    lineup = list(registry.MODELS)[-registry.SEATS:]
    monkeypatch.setattr(registry, "LINEUP", lineup)
    loaded = app_loaded_under(monkeypatch, {"LLM_PROVIDER": provider})
    assert TestClient(loaded.app).get("/models").json()["seated"] == lineup


def test_an_unknown_provider_stops_the_start(monkeypatch):
    with pytest.raises(RuntimeError, match="Unknown LLM_PROVIDER: openai"):
        app_loaded_under(monkeypatch, {"LLM_PROVIDER": "openai"})


def test_health_is_503_in_openrouter_mode_without_a_key(monkeypatch):
    loaded = app_loaded_under(monkeypatch, {"LLM_PROVIDER": "openrouter"})
    response = TestClient(loaded.app).get("/health")
    assert response.status_code == 503 and response.json() == {"detail": "OPENROUTER_API_KEY not configured"}


@pytest.mark.parametrize("player,slug", [("Phi-4", "microsoft/phi-4"), ("Gemma 3 12B", "google/gemma-3-12b-it")])
def test_openrouter_mode_requests_the_rosters_model_for_the_player(monkeypatch, player, slug):
    loaded = app_loaded_under(monkeypatch, {"LLM_PROVIDER": "openrouter", "OPENROUTER_API_KEY": "k"})
    monkeypatch.setattr(loaded, "complete", known_usage_replies())
    body = TestClient(loaded.app).post("/decide", json=preflop_request(player_name=player).model_dump()).json()
    assert (body["provider"], body["model_requested"]) == ("openrouter", slug)
