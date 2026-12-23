import json

import httpx
import pytest
from fastapi.testclient import TestClient

import app
import decide
from conftest import preflop_request
from fakes import NO_ANSWER, FakeClock, FakeTransport, ScriptedProvider
from providers import openrouter
from providers.openrouter import ProviderError

GOOD = "ACTION: call\nAMOUNT: 0\nREASON: Price is right."
ILLEGAL = "ACTION: check\nAMOUNT: 0\nREASON: Free card."
ATTEMPTS_WITH_FULL_BUDGET = 1 + len(decide.BACKOFF)


def http_response(status: int, body: dict | None = None, raw: bytes | None = None, headers: dict | None = None) -> httpx.Response:
    return httpx.Response(status, content=raw if raw is not None else json.dumps(body or {}).encode(), headers=headers)


def openrouter_body(content: str, finish_reason: str = "stop", usage: dict | None = None) -> dict:
    return {"model": "microsoft/phi-4", "choices": [{"finish_reason": finish_reason, "message": {"content": content}}], "usage": usage or {}}


FAILURE_KINDS = [
    pytest.param(lambda: httpx.ConnectError("network unreachable"), "api_error", id="network error"),
    pytest.param(lambda: httpx.ReadError(""), "api_error", id="connection dropped without a message"),
    pytest.param(lambda: http_response(302, headers={"Location": "https://openrouter.ai/moved"}), "api_error", id="redirect 302"),
    pytest.param(lambda: http_response(429, {"error": {"message": "rate limited"}}), "api_error", id="rate limited 429"),
    pytest.param(lambda: http_response(502), "api_error", id="bad gateway 502"),
    pytest.param(lambda: http_response(503), "api_error", id="service unavailable 503"),
    pytest.param(lambda: http_response(200, {"error": {"message": "upstream overloaded"}}), "api_error", id="error in a 200 body"),
    pytest.param(lambda: http_response(200, {"error": "rate limited"}), "api_error", id="error string in a 200 body"),
    pytest.param(lambda: http_response(200, raw=b"<html>Bad gateway</html>"), "api_error", id="html body"),
    pytest.param(lambda: http_response(200, raw=b'{"id": "\xff"}'), "api_error", id="body that is not UTF-8"),
    pytest.param(lambda: http_response(200, raw=b"null"), "api_error", id="null body"),
    pytest.param(lambda: http_response(200, {}), "api_error", id="no choices"),
    pytest.param(lambda: http_response(200, {"choices": []}), "api_error", id="empty choices"),
    pytest.param(lambda: http_response(200, {"choices": [None]}), "api_error", id="null choice"),
    pytest.param(lambda: http_response(200, {"choices": [{"finish_reason": "stop"}]}), "api_error", id="choice without message"),
    pytest.param(lambda: http_response(200, {"choices": [{"message": None}]}), "api_error", id="null message"),
    pytest.param(lambda: http_response(200, {"choices": [{"message": {"content": ["x"]}}]}), "api_error", id="list content"),
    pytest.param(lambda: httpx.ConnectTimeout("connect timed out"), "timeout", id="connect timeout"),
]


@pytest.fixture
def clock(monkeypatch):
    fake = FakeClock()
    monkeypatch.setattr(decide, "time", fake)
    return fake


@pytest.fixture
def transport_for(monkeypatch):
    monkeypatch.setenv("OPENROUTER_API_KEY", "test-key")

    return lambda *outcomes: FakeTransport(*outcomes).install(monkeypatch)


@pytest.mark.parametrize("failure,status", FAILURE_KINDS)
def test_a_provider_failure_that_persists_is_retried_with_backoff_then_reported_with_its_status(clock, transport_for, failure, status):
    transport = transport_for(*[failure() for _ in range(ATTEMPTS_WITH_FULL_BUDGET)])
    out = decide.decide(preflop_request(), openrouter.complete)
    assert (out.status, len(out.attempts), transport.count) == (status, 1, ATTEMPTS_WITH_FULL_BUDGET)
    assert clock.slept == list(decide.BACKOFF)
    assert out.error and out.attempts[0].raw is None and out.reason == ""


def test_a_provider_failure_that_clears_is_followed_by_the_models_move(clock, transport_for):
    transport = transport_for(http_response(502), http_response(200, openrouter_body(GOOD)))
    out = decide.decide(preflop_request(), openrouter.complete)
    assert (out.action, out.status, len(out.attempts), transport.count) == ("CALL", "ok", 1, 2)
    assert clock.slept == [decide.BACKOFF[0]]


def test_an_empty_reply_is_the_models_miss_with_its_usage_and_gets_the_one_retry(clock, transport_for):
    empty = http_response(200, openrouter_body("", usage={"prompt_tokens": 100, "completion_tokens": 7, "cost": 0.0625}))
    good = http_response(200, openrouter_body(GOOD, usage={"prompt_tokens": 130, "completion_tokens": 20, "cost": 0.125}))
    transport = transport_for(empty, good)
    out = decide.decide(preflop_request(), openrouter.complete)
    assert (transport.count, out.status, out.action) == (2, "ok", "CALL")
    first, second = out.attempts
    assert (first.raw, first.tokens_in, first.tokens_out, first.cost_usd) == ("", 100, 7, 0.0625)
    assert (first.problem_code, second.problem_code) == ("no_action", None)
    assert (second.tokens_in, second.tokens_out, second.cost_usd) == (130, 20, 0.125)
    assert clock.slept == []


def test_an_empty_reply_twice_is_unparseable_after_two_calls(clock, transport_for):
    transport = transport_for(http_response(200, openrouter_body("")), http_response(200, openrouter_body("")))
    out = decide.decide(preflop_request(), openrouter.complete)
    assert (transport.count, out.status, len(out.attempts)) == (2, "unparseable", 2)


def test_a_read_timeout_is_not_sent_again_because_the_model_got_the_request_and_is_billed_for_it(clock, transport_for, monkeypatch):
    monkeypatch.setattr(decide, "REQUEST_TIMEOUT", 0.05)
    transport = transport_for(NO_ANSWER, http_response(200, openrouter_body(GOOD)))
    out = decide.decide(preflop_request(), openrouter.complete)
    assert (out.status, transport.count, clock.slept) == ("timeout", 1, [])


@pytest.mark.parametrize("seconds_per_call,calls,slept", [
    pytest.param(0.0, 3, [1.0, 2.0], id="instant failures use every backoff"),
    pytest.param(10.0, 3, [1.0, 2.0], id="10 second failures with backoff end inside the turn budget"),
    pytest.param(15.0, 3, [1.0, 2.0], id="15 second failures still fit three calls"),
    pytest.param(20.0, 2, [1.0], id="20 second failures leave no room for a third call"),
    pytest.param(41.0, 2, [1.0], id="41 second failure leaves just enough for a second call"),
    pytest.param(42.0, 1, [], id="42 second failure leaves no room for a second call"),
    pytest.param(60.0, 1, [], id="a failure longer than the budget is never retried"),
])
def test_provider_retries_stop_when_the_fake_clock_says_the_turn_budget_is_spent(clock, seconds_per_call, calls, slept):
    provider = ScriptedProvider(*[ProviderError("502 Bad Gateway")] * 3, clock=clock, seconds_per_call=seconds_per_call)
    out = decide.decide(preflop_request(), provider)
    assert (out.status, provider.count, clock.slept) == ("api_error", calls, slept)
    assert sum(min(seconds_per_call, c["timeout"]) for c in provider.calls) + sum(slept) <= decide.TURN_BUDGET


def test_each_call_is_given_no_more_time_than_the_turn_budget_has_left(clock):
    provider = ScriptedProvider(ProviderError("503"), ProviderError("503"), clock=clock, seconds_per_call=30.0)
    decide.decide(preflop_request(), provider)
    remaining_for_second = decide.TURN_BUDGET - 30.0 - decide.BACKOFF[0]
    assert [c["timeout"] for c in provider.calls] == [decide.REQUEST_TIMEOUT, remaining_for_second]
    assert provider.calls[0]["timeout"] == 25.0


@pytest.mark.parametrize("past_the_minimum,status,calls", [
    pytest.param(0.5, "illegal", 1, id="less than a minimum request left skips the retry and keeps the first verdict"),
    pytest.param(-0.5, "ok", 2, id="a minimum request left still allows the retry"),
])
def test_the_retry_for_a_models_miss_needs_a_minimum_request_left_in_the_budget(clock, past_the_minimum, status, calls):
    provider = ScriptedProvider(ILLEGAL, GOOD, clock=clock, seconds_per_call=decide.TURN_BUDGET - decide.MIN_REQUEST + past_the_minimum)
    out = decide.decide(preflop_request(), provider)
    assert (out.status, provider.count, len(out.attempts)) == (status, calls, calls)
    assert [a.retry_prompt is not None for a in out.attempts] == [False, True][:calls]


def answer_with(content: str, **message) -> dict:
    body = openrouter_body(content)
    body["choices"][0]["message"].update(message)
    return body


@pytest.mark.parametrize("answers,action,saved", [
    pytest.param([answer_with("ACTION: ca\0ll\nAMOUNT: 0\nREASON: Price\0 is right.")], "CALL", [{"raw": GOOD}],
                 id="NUL in the reply"),
    pytest.param([answer_with(GOOD + "\ud83d")], "CALL", [{"raw": GOOD + "\ufffd"}], id="half a pair at the end of the reply"),
    pytest.param([answer_with(GOOD + " \U0001f600")], "CALL", [{"raw": GOOD + " \U0001f600"}], id="a whole emoji"),
    pytest.param([answer_with(GOOD, reasoning="Odds\0 are \ude00fine")], "CALL", [{"raw": GOOD, "reasoning": "Odds are \ufffdfine"}],
                 id="both in the reasoning"),
    pytest.param([{**answer_with(GOOD), "id": "gen\0-1", "model": "phi\ud83d", "provider": "Deep\0Infra\ud83d"}], "CALL",
                 [{"generation_id": "gen-1", "model": "phi\ufffd", "upstream_provider": "DeepInfra\ufffd"}], id="both in the names and the id"),
    pytest.param([{"error": {"message": "over\0loaded \ud83d"}}] * ATTEMPTS_WITH_FULL_BUDGET, None,
                 [{"error": "microsoft/phi-4: overloaded \ufffd"}], id="both in an error message"),
    pytest.param([answer_with("\0\0"), answer_with(GOOD)], "CALL", [{"raw": "", "problem_code": "no_action"}, {"raw": GOOD}],
                 id="a reply of only NUL is an empty reply"),
    pytest.param([answer_with(ILLEGAL + "\ud83d"), answer_with(GOOD)], "CALL", [{"raw": ILLEGAL + "\ufffd"}, {"raw": GOOD}],
                 id="half a pair in a reply that is sent back with the retry"),
    pytest.param([answer_with(f" \n{GOOD} \\u0000 \x01 \ufeff \ud800 \udfff \ue000 \n ")], "CALL",
                 [{"raw": f" \n{GOOD} \\u0000 \x01 \ufeff \ufffd \ufffd \ue000 \n "}], id="every other character stays"),
])
def test_every_text_of_the_providers_answer_can_be_saved(clock, transport_for, monkeypatch, answers, action, saved):
    transport = transport_for(*[http_response(200, answer) for answer in answers])
    monkeypatch.setattr(app, "complete", openrouter.complete)
    response = TestClient(app.app, raise_server_exceptions=False).post("/decide", json=preflop_request().model_dump())
    assert (response.status_code, transport.count) == (200, len(answers))
    body = response.json()
    assert body["action"] == action
    assert [{field: attempt[field] for field in want} for attempt, want in zip(body["attempts"], saved, strict=True)] == saved
    assert b"\\u0000" not in json.dumps(body, ensure_ascii=False).encode().replace(rb"\\", b"")


REPORTED = {
    "reasoning": "Odds are fine.", "finish_reason": "stop", "model": "vendor/served", "upstream_provider": "DeepInfra", "generation_id": "gen-1",
    "tokens_in": 100, "tokens_out": 20, "reasoning_tokens": 12, "cached_tokens": 8, "cost_usd": 0.002,
}
SENT_AT = {
    "reasoning": ("choices", 0, "message", "reasoning"), "finish_reason": ("choices", 0, "finish_reason"),
    "model": ("model",), "upstream_provider": ("provider",), "generation_id": ("id",),
    "tokens_in": ("usage", "prompt_tokens"), "tokens_out": ("usage", "completion_tokens"),
    "reasoning_tokens": ("usage", "completion_tokens_details", "reasoning_tokens"),
    "cached_tokens": ("usage", "prompt_tokens_details", "cached_tokens"), "cost_usd": ("usage", "cost"),
}
TEXTS = ("reasoning", "finish_reason", "model", "upstream_provider", "generation_id")
COUNTS = ("tokens_in", "tokens_out", "reasoning_tokens", "cached_tokens")
NOT_A_VALUE = {"list": "[5]", "object": '{"a": 5}', "NaN": "NaN", "too large": "9" * 5000}
ODD_VALUES = [
    *[(SENT_AT[f], (f,), kind, odd) for f in TEXTS for kind, odd in {**NOT_A_VALUE, "number": "5", "negative": "-5", "true": "true"}.items()],
    *[(SENT_AT[f], (f,), kind, odd) for f in COUNTS for kind, odd in {
        **NOT_A_VALUE, "number": "5.5", "text": '"many"', "one past 64 bits": str(2**63), "as text": f'"{2**63}"', "negative": "-1"}.items()],
    *[(SENT_AT["cost_usd"], ("cost_usd",), kind, odd) for kind, odd in {
        **NOT_A_VALUE, "text": '"free"', "infinite": "1e999", "infinite as text": '"1e999"', "NaN as text": '"nan"'}.items()],
    *[(path, missing, kind, odd) for path, missing in [
        (("usage",), (*COUNTS, "cost_usd")),
        (("usage", "completion_tokens_details"), ("reasoning_tokens",)),
        (("usage", "prompt_tokens_details"), ("cached_tokens",)),
    ] for kind, odd in {"number": "5", "text": '"none"', "list": "[5]", "true": "true", "NaN": "NaN"}.items()],
]


def reported_answer(content: str, odd_at: tuple = (), odd: str = "") -> httpx.Response:
    body = {
        "id": "gen-1", "model": "vendor/served", "provider": "DeepInfra",
        "choices": [{"finish_reason": "stop", "message": {"content": content, "reasoning": "Odds are fine."}}],
        "usage": {"prompt_tokens": 100, "completion_tokens": 20, "cost": 0.002,
                  "completion_tokens_details": {"reasoning_tokens": 12}, "prompt_tokens_details": {"cached_tokens": 8}},
    }
    if odd_at:
        *parents, last = odd_at
        holder = body
        for key in parents:
            holder = holder[key]
        holder[last] = "<odd>"
    return http_response(200, raw=json.dumps(body).replace('"<odd>"', odd).encode())


def reported_without(*missing: str) -> dict:
    return {**REPORTED, **{field: "microsoft/phi-4" if field == "model" else None for field in missing}}


def decided_over_http(monkeypatch) -> httpx.Response:
    monkeypatch.setattr(app, "complete", openrouter.complete)
    return TestClient(app.app, raise_server_exceptions=False).post("/decide", json=preflop_request().model_dump())


@pytest.mark.parametrize("odd_at,missing,odd", [
    pytest.param(path, missing, odd, id=f"{path[-1]}: {kind}") for path, missing, kind, odd in ODD_VALUES
])
def test_a_fact_the_provider_sends_oddly_counts_as_not_reported_and_the_reply_is_played(clock, transport_for, monkeypatch, odd_at, missing, odd):
    transport = transport_for(reported_answer(GOOD, odd_at, odd))
    response = decided_over_http(monkeypatch)
    assert (response.status_code, transport.count) == (200, 1)
    body = response.json()
    [attempt] = body["attempts"]
    assert (body["status"], body["action"], body["reason"]) == ("ok", "CALL", "Price is right.")
    assert {field: attempt[field] for field in REPORTED} == reported_without(*missing)


def test_an_odd_fact_in_the_answer_to_the_second_question_keeps_both_attempts(clock, transport_for, monkeypatch):
    transport = transport_for(reported_answer(ILLEGAL), reported_answer(GOOD, SENT_AT["tokens_in"], "[5]"))
    response = decided_over_http(monkeypatch)
    assert (response.status_code, transport.count) == (200, 2)
    body = response.json()
    assert (body["status"], body["action"]) == ("ok", "CALL")
    assert [(a["raw"], {field: a[field] for field in REPORTED}) for a in body["attempts"]] == [
        (ILLEGAL, REPORTED), (GOOD, reported_without("tokens_in"))]
