import json

import pytest
import requests
from fastapi.testclient import TestClient

import app
import decide
from conftest import preflop_request
from fakes import FakeClock, ScriptedProvider
from providers import openrouter
from providers.openrouter import ProviderError

GOOD = "ACTION: call\nAMOUNT: 0\nREASON: Price is right."
ILLEGAL = "ACTION: check\nAMOUNT: 0\nREASON: Free card."
ATTEMPTS_WITH_FULL_BUDGET = 1 + len(decide.BACKOFF)


def http_response(status: int, body: dict | None = None) -> requests.Response:
    response = requests.Response()
    response.status_code = status
    response.url = openrouter.API_URL
    response.reason = {429: "Too Many Requests", 502: "Bad Gateway", 503: "Service Unavailable"}.get(status, "OK")
    response._content = json.dumps(body or {}).encode()
    return response


def openrouter_body(content: str, finish_reason: str = "stop") -> dict:
    return {"model": "microsoft/phi-4", "choices": [{"finish_reason": finish_reason, "message": {"content": content}}], "usage": {}}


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
    pytest.param(lambda: http_response(200, openrouter_body("")), "api_error", id="empty reply"),
    pytest.param(lambda: http_response(200, {"error": {"message": "upstream overloaded"}}), "api_error", id="error in a 200 body"),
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


@pytest.mark.parametrize("failure,status", FAILURE_KINDS)
def test_a_provider_failure_that_clears_is_followed_by_the_models_move(clock, transport_for, failure, status):
    transport = transport_for(failure(), http_response(200, openrouter_body(GOOD)))
    out = decide.decide(preflop_request(), openrouter.complete)
    assert (out["action"], out["status"], out["retried"], transport.count) == ("CALL", "ok", False, 2)
    assert clock.slept == [decide.BACKOFF[0]]


def test_a_read_timeout_through_the_transport_is_not_retried(clock, transport_for):
    transport = transport_for(requests.ReadTimeout("slow body"), http_response(200, openrouter_body(GOOD)))
    out = decide.decide(preflop_request(), openrouter.complete)
    assert (out["status"], transport.count, clock.slept) == ("timeout", 1, [])


@pytest.mark.parametrize("seconds_per_call,calls,slept", [
    pytest.param(0.0, 3, [1.0, 2.0], id="instant failures use every backoff"),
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


def test_each_call_is_given_no_more_time_than_the_turn_budget_has_left(clock):
    provider = ScriptedProvider(ProviderError("503"), ProviderError("503"), clock=clock, seconds_per_call=30.0)
    decide.decide(preflop_request(), provider)
    remaining_for_second = decide.TURN_BUDGET - 30.0 - decide.BACKOFF[0]
    assert [c["timeout"] for c in provider.calls] == [decide.REQUEST_TIMEOUT, remaining_for_second]


def test_no_call_is_made_once_the_budget_has_less_than_a_minimum_request_left(clock):
    provider = ScriptedProvider(ILLEGAL, GOOD, clock=clock, seconds_per_call=decide.TURN_BUDGET - decide.MIN_REQUEST + 0.5)
    out = decide.decide(preflop_request(), provider)
    assert (out["status"], out["retried"], provider.count) == ("timeout", True, 1)


def test_the_retry_for_a_models_miss_still_happens_when_the_budget_allows(clock):
    provider = ScriptedProvider(ILLEGAL, GOOD, clock=clock, seconds_per_call=decide.TURN_BUDGET - decide.MIN_REQUEST - 0.5)
    out = decide.decide(preflop_request(), provider)
    assert (out["status"], out["retried"], provider.count) == ("ok", True, 2)


def test_three_ten_second_failures_with_backoff_end_inside_the_turn_budget(clock):
    start = clock.now
    provider = ScriptedProvider(*[ProviderError("429")] * 3, clock=clock, seconds_per_call=10.0)
    decide.decide(preflop_request(), provider)
    assert clock.now - start <= decide.TURN_BUDGET


@pytest.mark.parametrize("failure,status", [
    pytest.param(ProviderError("429 Too Many Requests"), "api_error", id="provider error"),
    pytest.param(requests.ConnectTimeout("connect"), "timeout", id="connect timeout"),
])
def test_the_decide_route_answers_200_with_the_failure_status(monkeypatch, clock, failure, status):
    provider = ScriptedProvider(failure, failure, failure)
    monkeypatch.setattr(app, "complete", provider)
    res = TestClient(app.app).post("/decide", json=preflop_request().model_dump())
    assert (res.status_code, res.json()["status"], provider.count) == (200, status, ATTEMPTS_WITH_FULL_BUDGET)
    assert res.json()["error"] == str(failure)
