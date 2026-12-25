import itertools

import parsing
import pytest
from fastapi.testclient import TestClient

import app
import decide
from conftest import preflop_request, short_raise_request, turn_check_request
from fakes import FakeClock, ScriptedProvider
from prompts import prompt_version, system_prompt
from providers import openrouter
from providers.openrouter import ProviderError
from schemas import Attempt, ParsedMove

GOOD = "ACTION: call\nAMOUNT: 0\nREASON: Price is right."
ILLEGAL = "ACTION: check\nAMOUNT: 0\nREASON: Free card."
ATTEMPT_KEYS = {
    "attempt", "retry_prompt", "raw", "reasoning", "parsed", "stated_action", "problem_code", "problem", "finish_reason", "model",
    "upstream_provider", "generation_id", "tokens_in", "tokens_out", "reasoning_tokens", "cached_tokens", "cost_usd",
    "latency_ms", "provider_retries", "timed_out", "error",
}

RESPONSE_KEYS = {
    "action", "amount", "reason", "status", "error", "latency_ms", "prompt", "prompt_version", "provider",
    "model_requested", "system_prompt", "settings", "attempts",
}


def full_reply(raw, finish_reason="stop"):
    return {
        "raw": raw, "model": "vendor/model-2", "upstream_provider": "Host", "finish_reason": finish_reason,
        "reasoning": "I think.", "generation_id": "gen-1", "cached_tokens": 64, "reasoning_tokens": 12,
        "tokens_in": 100, "tokens_out": 20, "cost_usd": 0.002,
    }


def run(monkeypatch, request, *outcomes, seconds_per_call=0.0):
    clock = FakeClock()
    monkeypatch.setattr(decide, "time", clock)
    provider = ScriptedProvider(*outcomes, clock=clock, seconds_per_call=seconds_per_call)
    return decide.decide(request, provider), provider


def test_an_accepted_reply_is_one_attempt_with_its_metadata(monkeypatch):
    out, provider = run(monkeypatch, preflop_request(), full_reply(GOOD), seconds_per_call=1.25)
    assert provider.calls[0]["messages"][0]["role"] == "system"
    assert provider.calls[0]["messages"][1]["content"] == out.prompt
    assert len(out.attempts) == 1
    a = out.attempts[0]
    assert a.model_dump() == {
        "attempt": 1, "retry_prompt": None, "raw": GOOD, "reasoning": "I think.",
        "parsed": {"action": "CALL", "amount": 0, "reason": "Price is right."}, "stated_action": "CALL",
        "problem_code": None, "problem": None, "finish_reason": "stop", "model": "vendor/model-2",
        "upstream_provider": "Host", "generation_id": "gen-1", "tokens_in": 100, "tokens_out": 20,
        "reasoning_tokens": 12, "cached_tokens": 64, "cost_usd": 0.002, "latency_ms": 1250,
        "provider_retries": 0, "timed_out": False, "error": None,
    }
    assert (out.action, out.amount, out.status) == ("CALL", 0, "ok")


@pytest.mark.parametrize("field,odd", [("model", 5), ("cost_usd", float("inf")), ("cost_usd", float("nan")), ("cost_usd", "1e999")])
def test_an_attempt_itself_holds_no_odd_model_and_no_cost_that_is_not_finite(field, odd):
    assert getattr(Attempt.model_validate({"attempt": 1, field: odd}), field) is None


def requests_named_to_the_engine():
    return TestClient(app.app).get("/models").json()["requests_per_turn"]


FAILED = ProviderError("502")


@pytest.mark.parametrize("outcomes,sent", [
    pytest.param(["hmm"] * 20, 2, id="only nonsense"),
    pytest.param([TimeoutError("slow")] * 20, 1, id="never an answer"),
    pytest.param([FAILED] * 20, 3, id="always a failure"),
    pytest.param(["hmm"] + [FAILED] * 20, 4, id="nonsense, then only failures"),
    pytest.param([FAILED, FAILED, "hmm"] * 10, 6, id="nonsense after two failures"),
])
def test_the_attempts_name_every_request_of_a_turn(monkeypatch, outcomes, sent):
    out, provider = run(monkeypatch, preflop_request(), *outcomes)
    assert provider.count == sum(1 + a.provider_retries for a in out.attempts) == sent


def test_the_engine_is_told_the_most_requests_one_turn_can_send(monkeypatch):
    sent = [run(monkeypatch, preflop_request(), *script, *[FAILED] * 6)[1].count
            for n in range(7) for script in itertools.product(["hmm", FAILED, TimeoutError("slow")], repeat=n)]
    assert max(sent) == requests_named_to_the_engine() == 6


def test_a_retried_turn_has_two_attempts_and_the_first_says_why(monkeypatch):
    out, provider = run(monkeypatch, preflop_request(), full_reply(ILLEGAL), full_reply(GOOD))
    first, second = out.attempts
    assert (first.attempt, first.problem_code, first.stated_action) == (1, "check_facing_bet", "CHECK")
    assert first.problem == "there is 10 to call, so check is not legal"
    assert first.parsed == ParsedMove(action="CHECK", amount=0, reason="Free card.")
    assert (second.attempt, second.problem_code, second.raw) == (2, None, GOOD)
    assert (first.raw, out.status, out.action, out.reason) == (ILLEGAL, "ok", "CALL", "Price is right.")
    retry = provider.calls[1]["messages"]
    assert retry[2] == {"role": "assistant", "content": ILLEGAL}
    assert retry[3]["content"] == second.retry_prompt == (
        "That reply wasn't legal: there is 10 to call, so check is not legal. "
        "Reply again in the three-line format with one of: fold, call 10, raise to 20–2,057, raise all-in 2,057.")
    assert [(a.tokens_in, a.tokens_out, a.reasoning_tokens, a.cost_usd) for a in out.attempts] == [(100, 20, 12, 0.002)] * 2


@pytest.mark.parametrize("request_,reply,stated,played", [
    pytest.param(short_raise_request(), "ACTION: raise\nAMOUNT: 150\nREASON: Jam.", "RAISE", ("ALL_IN", 150), id="raise to the all-in total"),
    pytest.param(preflop_request(), "ACTION: raise\nAMOUNT: 2,057\nREASON: Jam.", "RAISE", ("RAISE", 2057), id="raise to the maximum"),
    pytest.param(preflop_request(), "ACTION: raise all-in\nAMOUNT: 2057\nREASON: Jam.", "ALL_IN", ("ALL_IN", 0), id="raise all-in"),
])
def test_the_stated_action_is_kept_before_a_raise_to_the_all_in_total_becomes_all_in(monkeypatch, request_, reply, stated, played):
    out, _ = run(monkeypatch, request_, reply)
    a = out.attempts[0]
    assert (a.stated_action, a.parsed.action, a.parsed.amount) == (stated, *played)
    assert (out.action, out.amount, out.status) == (*played, "ok")


def test_nothing_parsed_leaves_parsed_and_the_top_level_action_empty(monkeypatch):
    out, _ = run(monkeypatch, turn_check_request(), "hmm", "still thinking")
    assert [a.problem_code for a in out.attempts] == ["no_action", "no_action"]
    assert all(a.parsed is None and a.stated_action is None for a in out.attempts)
    assert (out.action, out.amount, out.reason, out.status) == (None, None, "", "unparseable")


@pytest.mark.parametrize("request_,first,code,problem,parsed,finish_reason", [
    pytest.param(turn_check_request(), full_reply("ACTION: bet\nAMOUNT: 12", "length"), "cut_off", decide.CUT_OFF.text,
                 None, "length", id="cut off"),
    pytest.param(preflop_request(), "ACTION: raise\nAMOUNT: 3 BB\nREASON: x", "not_chips", parsing.NOT_CHIPS.text,
                 ParsedMove(action="RAISE", amount=None, reason="x"), "stop", id="not chips"),
])
def test_a_refused_reply_keeps_its_problem_and_what_was_parsed(monkeypatch, request_, first, code, problem, parsed, finish_reason):
    out, _ = run(monkeypatch, request_, first, "ACTION: fold\nAMOUNT: 0\nREASON: ok")
    a = out.attempts[0]
    assert (a.problem_code, a.problem, a.parsed, a.finish_reason) == (code, problem, parsed, finish_reason)


def test_provider_retries_are_counted_and_latency_is_the_last_call_without_backoff(monkeypatch):
    out, provider = run(monkeypatch, preflop_request(), ProviderError("429"), ProviderError("502"), GOOD, seconds_per_call=0.5)
    a = out.attempts[0]
    assert (a.provider_retries, a.latency_ms, a.error) == (2, 500, None)
    assert provider.clock.slept == list(decide.BACKOFF)


@pytest.mark.parametrize("outcomes,seconds_per_call,failed", [
    pytest.param([TimeoutError("slow")], 25.0, (True, "slow", "timeout", 0, 25000), id="timed out"),
    pytest.param([ProviderError("502")] * 3, 0.0, (False, "502", "api_error", 2, 0), id="provider failure"),
])
def test_a_failed_attempt_has_no_reply_and_says_why(monkeypatch, outcomes, seconds_per_call, failed):
    out, _ = run(monkeypatch, preflop_request(), *outcomes, seconds_per_call=seconds_per_call)
    a = out.attempts[0]
    assert (a.timed_out, a.error, a.problem_code, a.provider_retries, a.latency_ms) == failed
    assert a.raw is None and a.parsed is None and out.action is None


def test_an_attempt_never_sent_has_no_latency(monkeypatch):
    monkeypatch.setattr(decide, "TURN_BUDGET", 1.0)
    out, provider = run(monkeypatch, preflop_request())
    a = out.attempts[0]
    assert (a.latency_ms, a.timed_out, a.error) == (None, True, "turn budget used up")
    assert (out.status, provider.count) == ("timeout", 0)


ERRORED_CALL = full_reply("ACTION: call\nAMOUNT: 0", "error")


@pytest.mark.parametrize("first,retry,status,second", [
    pytest.param(ILLEGAL, [TimeoutError("slow")], "illegal", (True, "timeout", None), id="illegal, the retry times out"),
    pytest.param(ILLEGAL, [ProviderError("x")] * 3, "illegal", (False, "api_error", None), id="illegal, the provider fails"),
    pytest.param("hmm", [ProviderError("x")] * 3, "unparseable", (False, "api_error", None), id="unreadable, the provider fails"),
    pytest.param(ILLEGAL, [ERRORED_CALL], "illegal", (False, "api_error", ERRORED_CALL["raw"]), id="illegal, the retry errors"),
])
def test_a_retry_that_brings_no_answer_keeps_the_first_replys_verdict(monkeypatch, first, retry, status, second):
    out, _ = run(monkeypatch, preflop_request(), first, *retry)
    one, two = out.attempts
    assert (out.status, out.action) == (status, one.stated_action)
    assert (two.attempt, (two.timed_out, two.problem_code, two.raw)) == (2, second)


@pytest.mark.parametrize("finish_reason,status,calls,code", [
    pytest.param("error", "api_error", 1, "api_error", id="errored"),
    pytest.param("content_filter", "ok", 2, "cut_off", id="stopped by the content filter"),
    pytest.param(None, "ok", 2, "cut_off", id="no finish reason"),
])
def test_an_unfinished_answer_is_never_played_and_its_usage_is_kept(monkeypatch, finish_reason, status, calls, code):
    out, provider = run(monkeypatch, preflop_request(), full_reply("ACTION: RAISE\nAMOUNT: 30", finish_reason), full_reply(GOOD))
    first = out.attempts[0]
    assert (out.action, out.amount) != ("RAISE", 30)
    assert (out.status, provider.count, first.problem_code) == (status, calls, code)
    assert (first.tokens_in, first.cost_usd, len(out.attempts)) == (100, 0.002, calls)


def test_decide_returns_the_system_prompt_and_the_settings_it_was_made_with():
    body = TestClient(app.app).post("/decide", json=preflop_request().model_dump()).json()
    assert body["provider"] == "mock" and body["prompt_version"] == prompt_version
    assert body["system_prompt"] == system_prompt
    assert body["settings"] == {
        "temperature": openrouter.TEMPERATURE, "max_tokens": openrouter.MAX_TOKENS,
        "reasoning_max_tokens": openrouter.REASONING_TOKENS, "turn_budget_s": decide.TURN_BUDGET,
        "request_timeout_s": decide.REQUEST_TIMEOUT, "retry_limit": 1, "provider_retry_limit": len(decide.BACKOFF),
        "provider_backoff_s": list(decide.BACKOFF), "min_request_s": decide.MIN_REQUEST,
    }
    assert body["settings"] == {
        "temperature": 0.7, "max_tokens": 1536, "reasoning_max_tokens": 1024, "turn_budget_s": 45.0,
        "request_timeout_s": 25.0, "retry_limit": 1, "provider_retry_limit": 2, "provider_backoff_s": [1.0, 2.0],
        "min_request_s": 3.0,
    }


def test_decide_returns_the_attempts_and_the_requested_model():
    body = TestClient(app.app).post("/decide", json=preflop_request().model_dump()).json()
    [attempt] = body["attempts"]
    assert set(body) == RESPONSE_KEYS and set(attempt) == ATTEMPT_KEYS
    assert (body["status"], body["provider"], attempt["model"]) == ("ok", "mock", "mock")
    assert body["model_requested"] == "mock" and body["prompt_version"] == prompt_version
    assert attempt["reasoning_tokens"] is attempt["upstream_provider"] is body["error"] is None
    assert attempt["parsed"]["action"] == body["action"]
