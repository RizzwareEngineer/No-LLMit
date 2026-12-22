import json

import pytest
import requests

import decide
from conftest import preflop_request
from fakes import FakeClock, ScriptedProvider
from providers import openrouter
from providers.openrouter import ProviderError

GOOD = "ACTION: call\nAMOUNT: 0\nREASON: Price is right."
ILLEGAL = "ACTION: check\nAMOUNT: 0\nREASON: Free card."
ATTEMPTS_WITH_FULL_BUDGET = 1 + len(decide.BACKOFF)


def http_response(status: int, body: dict | None = None, raw: bytes | None = None) -> requests.Response:
    response = requests.Response()
    response.status_code = status
    response.url = openrouter.API_URL
    response.reason = {429: "Too Many Requests", 502: "Bad Gateway", 503: "Service Unavailable"}.get(status, "OK")
    response._content = raw if raw is not None else json.dumps(body or {}).encode()
    return response


def openrouter_body(content: str, finish_reason: str = "stop", usage: dict | None = None) -> dict:
    return {"model": "microsoft/phi-4", "choices": [{"finish_reason": finish_reason, "message": {"content": content}}], "usage": usage or {}}


class FakeTransport:
    def __init__(self, *outcomes, clock: FakeClock | None = None, seconds_per_call: float = 0.0):
        self.outcomes = list(outcomes)
        self.clock = clock
        self.seconds_per_call = seconds_per_call
        self.timeouts: list[float] = []

    def post(self, url, headers, json, timeout):
        self.timeouts.append(timeout)
        if len(self.timeouts) > len(self.outcomes):
            raise AssertionError("the transport was used more often than scripted")
        if self.clock is not None:
            self.clock.advance(self.seconds_per_call)
        outcome = self.outcomes[len(self.timeouts) - 1]
        if isinstance(outcome, BaseException):
            raise outcome
        return outcome

    @property
    def count(self) -> int:
        return len(self.timeouts)


FAILURE_KINDS = [
    pytest.param(lambda: requests.ConnectionError("network unreachable"), "api_error", id="network error"),
    pytest.param(lambda: http_response(429, {"error": {"message": "rate limited"}}), "api_error", id="rate limited 429"),
    pytest.param(lambda: http_response(502), "api_error", id="bad gateway 502"),
    pytest.param(lambda: http_response(503), "api_error", id="service unavailable 503"),
    pytest.param(lambda: http_response(200, {"error": {"message": "upstream overloaded"}}), "api_error", id="error in a 200 body"),
    pytest.param(lambda: http_response(200, {"error": "rate limited"}), "api_error", id="error string in a 200 body"),
    pytest.param(lambda: http_response(200, raw=b"<html>Bad gateway</html>"), "api_error", id="html body"),
    pytest.param(lambda: http_response(200, raw=b"null"), "api_error", id="null body"),
    pytest.param(lambda: http_response(200, {}), "api_error", id="no choices"),
    pytest.param(lambda: http_response(200, {"choices": []}), "api_error", id="empty choices"),
    pytest.param(lambda: http_response(200, {"choices": [None]}), "api_error", id="null choice"),
    pytest.param(lambda: http_response(200, {"choices": [{"finish_reason": "stop"}]}), "api_error", id="choice without message"),
    pytest.param(lambda: http_response(200, {"choices": [{"message": None}]}), "api_error", id="null message"),
    pytest.param(lambda: http_response(200, {"choices": [{"message": {"content": ["x"]}}]}), "api_error", id="list content"),
    pytest.param(lambda: requests.ConnectTimeout("connect timed out"), "timeout", id="connect timeout"),
]


@pytest.fixture
def clock(monkeypatch):
    fake = FakeClock()
    monkeypatch.setattr(decide, "time", fake)
    return fake


@pytest.fixture
def transport_for(monkeypatch):
    monkeypatch.setenv("OPENROUTER_API_KEY", "test-key")

    def install(*outcomes, **kw):
        transport = FakeTransport(*outcomes, **kw)
        monkeypatch.setattr(openrouter.requests, "post", transport.post)
        return transport

    return install


@pytest.mark.parametrize("failure,status", FAILURE_KINDS)
def test_a_provider_failure_that_persists_is_retried_with_backoff_then_reported_with_its_status(clock, transport_for, failure, status):
    transport = transport_for(*[failure() for _ in range(ATTEMPTS_WITH_FULL_BUDGET)])
    out = decide.decide(preflop_request(), openrouter.complete)
    assert (out["status"], out["retried"], transport.count) == (status, False, ATTEMPTS_WITH_FULL_BUDGET)
    assert clock.slept == list(decide.BACKOFF)
    assert out["error"] and out["raw"] == "" and out["reason"] == ""


def test_a_provider_failure_that_clears_is_followed_by_the_models_move(clock, transport_for):
    transport = transport_for(http_response(502), http_response(200, openrouter_body(GOOD)))
    out = decide.decide(preflop_request(), openrouter.complete)
    assert (out["action"], out["status"], out["retried"], transport.count) == ("CALL", "ok", False, 2)
    assert clock.slept == [decide.BACKOFF[0]]


def test_an_empty_reply_is_the_models_miss_with_its_usage_and_gets_the_one_retry(clock, transport_for):
    empty = http_response(200, openrouter_body("", usage={"prompt_tokens": 100, "completion_tokens": 7, "cost": 0.0625}))
    good = http_response(200, openrouter_body(GOOD, usage={"prompt_tokens": 130, "completion_tokens": 20, "cost": 0.125}))
    transport = transport_for(empty, good)
    out = decide.decide(preflop_request(), openrouter.complete)
    assert (transport.count, out["status"], out["retried"], out["action"]) == (2, "ok", True, "CALL")
    first, second = out["attempts"]
    assert (first["raw"], first["tokens_in"], first["tokens_out"], first["cost_usd"]) == ("", 100, 7, 0.0625)
    assert (first["problem_code"], second["problem_code"]) == (decide.PROBLEM_NO_ACTION, None)
    assert out["usage"] == {"prompt_tokens": 230, "completion_tokens": 27, "cost": 0.1875}
    assert clock.slept == []


def test_an_empty_reply_twice_is_unparseable_after_two_calls(clock, transport_for):
    transport = transport_for(http_response(200, openrouter_body("")), http_response(200, openrouter_body("")))
    out = decide.decide(preflop_request(), openrouter.complete)
    assert (transport.count, out["status"], out["retried"], len(out["attempts"])) == (2, "unparseable", True, 2)


def test_a_read_timeout_through_the_transport_is_not_retried(clock, transport_for):
    transport = transport_for(requests.ReadTimeout("slow body"), http_response(200, openrouter_body(GOOD)))
    out = decide.decide(preflop_request(), openrouter.complete)
    assert (out["status"], transport.count, clock.slept) == ("timeout", 1, [])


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
    assert (out["status"], provider.count, clock.slept) == ("api_error", calls, slept)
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
    sent_retry = calls == 2
    assert (out["status"], provider.count, len(out["attempts"])) == (status, calls, calls)
    assert (out["retried"], out["retry_prompt"] is not None) == (sent_retry, sent_retry)
