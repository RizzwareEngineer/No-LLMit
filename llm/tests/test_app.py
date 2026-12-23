import importlib.util
import time
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

import app
import registry
from conftest import preflop_request
from fakes import NO_ANSWER, FakeTransport, ScriptedProvider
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


def test_the_response_says_how_long_the_turn_took(monkeypatch, client):
    def slow(request, messages, timeout):
        time.sleep(0.03)
        return {"raw": CALL}

    monkeypatch.setattr(app, "complete", slow)
    assert client.post("/decide", json=preflop_request().model_dump()).json()["latency_ms"] >= 20


def openrouter_reply(monkeypatch, content, finish_reason):
    monkeypatch.setenv("OPENROUTER_API_KEY", "test")
    return FakeTransport(httpx.Response(200, json={
        "id": "gen-123",
        "provider": "DeepInfra",
        "model": "microsoft/phi-4",
        "choices": [{"finish_reason": finish_reason, "message": {"content": content, "reasoning": "Thinking..."}}],
        "usage": {"prompt_tokens": 500, "completion_tokens": 1536, "completion_tokens_details": {"reasoning_tokens": 1500},
                  "prompt_tokens_details": {"cached_tokens": 8}},
    })).install(monkeypatch)


def test_openrouter_reply_and_metadata(monkeypatch, caplog):
    caplog.set_level("INFO")
    transport = openrouter_reply(monkeypatch, "ACTION: ALL IN\nAMOUNT: 0", "stop")
    result = openrouter.complete(preflop_request(), [{"role": "user", "content": "x"}], 7)
    assert result["raw"] == "ACTION: ALL IN\nAMOUNT: 0"
    assert result["reasoning_tokens"] == 1500 and result["finish_reason"] == "stop"
    assert result["upstream_provider"] == "DeepInfra" and result["model"] == "microsoft/phi-4"
    assert (result["reasoning"], result["generation_id"], result["cached_tokens"]) == ("Thinking...", "gen-123", 8)
    sent = transport.sent_json()
    assert sent["model"] == "microsoft/phi-4"
    assert (sent["temperature"], sent["max_tokens"], sent["reasoning"]) == (0.7, 1536, {"max_tokens": 1024})
    assert sent["usage"] == {"include": True}
    assert not [r for r in caplog.records if r.name == "httpx"]


def test_openrouter_truncated_think_is_a_reply(monkeypatch):
    openrouter_reply(monkeypatch, "", "length")
    assert openrouter.complete(preflop_request(), [], 7)["raw"] == ""


def test_openrouter_no_answer_in_time_is_a_timeout_and_not_a_failed_provider(monkeypatch):
    monkeypatch.setenv("OPENROUTER_API_KEY", "test")
    FakeTransport(NO_ANSWER).install(monkeypatch)
    with pytest.raises(TimeoutError) as failure:
        openrouter.complete(preflop_request(), [], 0.05)
    assert not isinstance(failure.value, openrouter.ProviderError)


def test_openrouter_spend_is_asked_each_time_and_is_none_when_it_fails(monkeypatch):
    monkeypatch.setenv("OPENROUTER_API_KEY", "test")
    transport = FakeTransport(
        httpx.Response(200, json={"data": {"limit": 10, "limit_remaining": 7.5}}),
        httpx.Response(503),
        httpx.ConnectError("network unreachable"),
        httpx.Response(200, json={"data": {"limit": None, "usage": 4}}),
    ).install(monkeypatch)
    assert [openrouter.get_spend() for _ in range(4)] == [
        {"used_usd": 2.5, "limit_usd": 10}, None, None, {"used_usd": 4, "limit_usd": None},
    ]
    assert {(r.method, str(r.url), r.headers["Authorization"]) for r in transport.requests} == {("GET", openrouter.KEY_URL, "Bearer test")}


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


def decide_with_usage(monkeypatch, *replies):
    monkeypatch.setenv("OPENROUTER_API_KEY", "test")
    monkeypatch.setattr(app, "complete", openrouter.complete)
    FakeTransport(*[httpx.Response(200, json={
        "choices": [{"finish_reason": "stop", "message": {"content": content}}], "usage": usage,
    }) for content, usage in replies]).install(monkeypatch)
    return TestClient(app.app, raise_server_exceptions=False).post("/decide", json=preflop_request().model_dump())


def test_a_token_count_of_5_point_0_leaves_as_5_because_the_engine_cannot_read_a_fraction(monkeypatch):
    usage = {"prompt_tokens": 5.0, "completion_tokens": 6.0, "completion_tokens_details": {"reasoning_tokens": 7.0},
             "prompt_tokens_details": {"cached_tokens": 8.0}}
    response = decide_with_usage(monkeypatch, (CALL, usage))
    [attempt] = response.json()["attempts"]
    counts = [attempt[k] for k in ("tokens_in", "tokens_out", "reasoning_tokens", "cached_tokens")]
    assert (response.status_code, repr(counts)) == (200, "[5, 6, 7, 8]")


@pytest.mark.parametrize("count", [0, 2**63 - 1])
def test_the_smallest_and_the_largest_token_count_are_kept(monkeypatch, count):
    usage = {"prompt_tokens": count, "completion_tokens": count, "completion_tokens_details": {"reasoning_tokens": count},
             "prompt_tokens_details": {"cached_tokens": count}}
    [attempt] = decide_with_usage(monkeypatch, (CALL, usage)).json()["attempts"]
    assert [attempt[k] for k in ("tokens_in", "tokens_out", "reasoning_tokens", "cached_tokens")] == [count] * 4


@pytest.mark.parametrize("usage,field,number", [
    pytest.param({"cost": "0.002"}, "cost_usd", 0.002, id="cost"),
    pytest.param({"prompt_tokens": "100"}, "tokens_in", 100, id="tokens in"),
    pytest.param({"completion_tokens": "20"}, "tokens_out", 20, id="tokens out"),
    pytest.param({"completion_tokens_details": {"reasoning_tokens": "12"}}, "reasoning_tokens", 12, id="reasoning tokens"),
    pytest.param({"prompt_tokens_details": {"cached_tokens": "8"}}, "cached_tokens", 8, id="cached tokens"),
])
def test_a_cost_or_a_token_count_that_arrives_as_text_is_read_as_that_number(monkeypatch, usage, field, number):
    response = decide_with_usage(monkeypatch, (CALL, usage))
    [attempt] = response.json()["attempts"]
    assert (response.status_code, repr(attempt[field])) == (200, repr(number))


def test_the_second_attempt_holds_the_retry_question_and_the_first_holds_none(monkeypatch):
    body = decide_with_usage(monkeypatch, (CHECK_FACING_A_BET, {}), (CALL, {})).json()
    assert (body["status"], body["action"]) == ("ok", "CALL")
    assert [a["retry_prompt"] for a in body["attempts"]] == [None, (
        "That reply wasn't legal: there is 10 to call, so check is not legal. "
        "Reply again in the three-line format with one of: fold, call 10, raise to 20–2,057, raise all-in 2,057.")]


def known_usage_replies():
    return ScriptedProvider(
        {"raw": CHECK_FACING_A_BET, "model": "vendor/model-2", "finish_reason": "stop", "reasoning_tokens": 12,
         "tokens_in": 100, "tokens_out": 20, "cost_usd": 0.25},
        {"raw": CALL, "model": "vendor/model-2", "finish_reason": "stop", "reasoning_tokens": 7,
         "tokens_in": 130, "tokens_out": 25, "cost_usd": 0.5},
    )


def test_each_attempt_carries_its_own_cost_and_counts_and_the_log_line_names_the_tokens_of_the_turn(monkeypatch, client, caplog):
    monkeypatch.setattr(app, "complete", known_usage_replies())
    with caplog.at_level("INFO", logger=app.logger.name):
        body = client.post("/decide", json=preflop_request().model_dump()).json()
    assert (body["status"], body["action"]) == ("ok", "CALL")
    assert [(a["tokens_in"], a["tokens_out"], a["reasoning_tokens"], a["cost_usd"]) for a in body["attempts"]] == [
        (100, 20, 12, 0.25), (130, 25, 7, 0.5)]
    [line] = [r.getMessage() for r in caplog.records if r.getMessage().startswith("decide ")]
    assert " attempts=2 " in line and line.endswith(" tokens_in=230 tokens_out=45")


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
