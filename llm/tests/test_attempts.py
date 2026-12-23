import parsing
import pytest
import requests
from fastapi.testclient import TestClient

import app
import decide
from conftest import preflop_request, short_raise_request, turn_check_request
from fakes import FakeClock, ScriptedProvider
from prompts import prompt_version
from providers import openrouter
from providers.openrouter import ProviderError

GOOD = "ACTION: call\nAMOUNT: 0\nREASON: Price is right."
ILLEGAL = "ACTION: check\nAMOUNT: 0\nREASON: Free card."
ATTEMPT_KEYS = {
    "attempt", "raw", "reasoning", "parsed", "stated_action", "problem_code", "problem", "finish_reason", "model",
    "upstream_provider", "generation_id", "tokens_in", "tokens_out", "reasoning_tokens", "cached_tokens", "cost_usd",
    "latency_ms", "provider_retries", "timed_out", "error",
}


def full_reply(raw, finish_reason="stop"):
    return {
        "raw": raw, "model": "vendor/model-2", "upstream_provider": "Host", "finish_reason": finish_reason,
        "reasoning": "I think.", "generation_id": "gen-1", "cached_tokens": 64, "reasoning_tokens": 12,
        "usage": {"prompt_tokens": 100, "completion_tokens": 20, "cost": 0.002},
    }


def run(monkeypatch, request, *outcomes, seconds_per_call=0.0):
    clock = FakeClock()
    monkeypatch.setattr(decide, "time", clock)
    provider = ScriptedProvider(*outcomes, clock=clock, seconds_per_call=seconds_per_call)
    return decide.decide(request, provider), provider


def test_an_accepted_reply_is_one_attempt_with_its_metadata(monkeypatch):
    out, provider = run(monkeypatch, preflop_request(), full_reply(GOOD), seconds_per_call=1.25)
    assert provider.calls[0]["messages"][0]["role"] == "system"
    assert provider.calls[0]["messages"][1]["content"] == out["prompt"]
    assert len(out["attempts"]) == 1
    a = out["attempts"][0]
    assert set(a) == ATTEMPT_KEYS
    assert a == {
        "attempt": 1, "raw": GOOD, "reasoning": "I think.",
        "parsed": {"action": "CALL", "amount": 0, "reason": "Price is right."}, "stated_action": "CALL",
        "problem_code": None, "problem": None, "finish_reason": "stop", "model": "vendor/model-2",
        "upstream_provider": "Host", "generation_id": "gen-1", "tokens_in": 100, "tokens_out": 20,
        "reasoning_tokens": 12, "cached_tokens": 64, "cost_usd": 0.002, "latency_ms": 1250,
        "provider_retries": 0, "timed_out": False, "error": None,
    }
    assert (out["action"], out["amount"], out["status"]) == ("CALL", 0, "ok")


def test_a_retried_turn_has_two_attempts_and_the_first_says_why(monkeypatch):
    out, provider = run(monkeypatch, preflop_request(), full_reply(ILLEGAL), full_reply(GOOD))
    first, second = out["attempts"]
    assert (first["attempt"], first["problem_code"], first["stated_action"]) == (1, decide.PROBLEM_CHECK_FACING_BET, "CHECK")
    assert first["problem"] == "there is 10 to call, so check is not legal"
    assert first["parsed"] == {"action": "CHECK", "amount": 0, "reason": "Free card."}
    assert (second["attempt"], second["problem_code"], second["raw"]) == (2, None, GOOD)
    assert out["retried"] and (out["status"], out["action"], out["reason"]) == ("ok", "CALL", "Price is right.")
    assert out["raw"] == ILLEGAL + "\n\n--- retry ---\n" + GOOD
    retry = provider.calls[1]["messages"]
    assert retry[2] == {"role": "assistant", "content": ILLEGAL}
    assert retry[3]["content"] == out["retry_prompt"] == (
        "That reply wasn't legal: there is 10 to call, so check is not legal. "
        "Reply again in the three-line format with one of: fold, call 10, raise to 20–2,057, raise all-in 2,057.")
    assert out["usage"] == {"prompt_tokens": 200, "completion_tokens": 40, "cost": 0.004, "reasoning_tokens": 24}


@pytest.mark.parametrize("request_,reply,stated,played", [
    pytest.param(short_raise_request(), "ACTION: raise\nAMOUNT: 150\nREASON: Jam.", "RAISE", ("ALL_IN", 150), id="raise to the all-in total"),
    pytest.param(preflop_request(), "ACTION: raise\nAMOUNT: 2,057\nREASON: Jam.", "RAISE", ("RAISE", 2057), id="raise to the maximum"),
    pytest.param(preflop_request(), "ACTION: raise all-in\nAMOUNT: 2057\nREASON: Jam.", "ALL_IN", ("ALL_IN", 0), id="raise all-in"),
])
def test_the_stated_action_is_kept_before_a_raise_to_the_all_in_total_becomes_all_in(monkeypatch, request_, reply, stated, played):
    out, _ = run(monkeypatch, request_, reply)
    a = out["attempts"][0]
    assert (a["stated_action"], a["parsed"]["action"], a["parsed"]["amount"]) == (stated, *played)
    assert (out["action"], out["amount"], out["status"]) == (*played, "ok")


def test_nothing_parsed_leaves_parsed_and_the_top_level_action_empty(monkeypatch):
    out, _ = run(monkeypatch, turn_check_request(), "hmm", "still thinking")
    assert [a["problem_code"] for a in out["attempts"]] == [decide.PROBLEM_NO_ACTION, decide.PROBLEM_NO_ACTION]
    assert all(a["parsed"] is None and a["stated_action"] is None for a in out["attempts"])
    assert (out["action"], out["amount"], out["reason"], out["status"]) == (None, None, "", "unparseable")


@pytest.mark.parametrize("request_,first,code,problem,parsed,finish_reason", [
    pytest.param(turn_check_request(), full_reply("ACTION: bet\nAMOUNT: 12", "length"), decide.PROBLEM_CUT_OFF, decide.CUT_OFF,
                 None, "length", id="cut off"),
    pytest.param(preflop_request(), "ACTION: raise\nAMOUNT: 3 BB\nREASON: x", decide.PROBLEM_NOT_CHIPS, parsing.NOT_CHIPS,
                 {"action": "RAISE", "amount": None, "reason": "x"}, "stop", id="not chips"),
])
def test_a_refused_reply_keeps_its_problem_and_what_was_parsed(monkeypatch, request_, first, code, problem, parsed, finish_reason):
    out, _ = run(monkeypatch, request_, first, "ACTION: fold\nAMOUNT: 0\nREASON: ok")
    a = out["attempts"][0]
    assert (a["problem_code"], a["problem"], a["parsed"], a["finish_reason"]) == (code, problem, parsed, finish_reason)


def test_provider_retries_are_counted_and_latency_is_the_last_call_without_backoff(monkeypatch):
    out, provider = run(monkeypatch, preflop_request(), ProviderError("429"), ProviderError("502"), GOOD, seconds_per_call=0.5)
    a = out["attempts"][0]
    assert (a["provider_retries"], a["latency_ms"], a["error"]) == (2, 500, None)
    assert provider.clock.slept == list(decide.BACKOFF)


@pytest.mark.parametrize("outcomes,seconds_per_call,failed", [
    pytest.param([requests.ReadTimeout("slow")], 25.0, (True, "slow", decide.PROBLEM_TIMEOUT, 0, 25000), id="timed out"),
    pytest.param([ProviderError("502")] * 3, 0.0, (False, "502", decide.PROBLEM_API_ERROR, 2, 0), id="provider failure"),
])
def test_a_failed_attempt_has_no_reply_and_says_why(monkeypatch, outcomes, seconds_per_call, failed):
    out, _ = run(monkeypatch, preflop_request(), *outcomes, seconds_per_call=seconds_per_call)
    a = out["attempts"][0]
    assert (a["timed_out"], a["error"], a["problem_code"], a["provider_retries"], a["latency_ms"]) == failed
    assert a["raw"] is None and a["parsed"] is None and out["action"] is None


def test_an_attempt_never_sent_has_no_latency(monkeypatch):
    monkeypatch.setattr(decide, "TURN_BUDGET", 1.0)
    out, provider = run(monkeypatch, preflop_request())
    a = out["attempts"][0]
    assert (a["latency_ms"], a["timed_out"], a["error"]) == (None, True, "turn budget used up")
    assert (out["status"], provider.count) == ("timeout", 0)


ERRORED_CALL = full_reply("ACTION: call\nAMOUNT: 0", "error")


@pytest.mark.parametrize("first,retry,status,second", [
    pytest.param(ILLEGAL, [requests.ReadTimeout("slow")], "illegal", (True, decide.PROBLEM_TIMEOUT, None), id="illegal, the retry times out"),
    pytest.param(ILLEGAL, [ProviderError("x")] * 3, "illegal", (False, decide.PROBLEM_API_ERROR, None), id="illegal, the provider fails"),
    pytest.param("hmm", [ProviderError("x")] * 3, "unparseable", (False, decide.PROBLEM_API_ERROR, None), id="unreadable, the provider fails"),
    pytest.param(ILLEGAL, [ERRORED_CALL], "illegal", (False, decide.PROBLEM_API_ERROR, ERRORED_CALL["raw"]), id="illegal, the retry errors"),
])
def test_a_retry_that_brings_no_answer_keeps_the_first_replys_verdict(monkeypatch, first, retry, status, second):
    out, _ = run(monkeypatch, preflop_request(), first, *retry)
    one, two = out["attempts"]
    assert (out["status"], out["retried"], out["action"]) == (status, True, one["stated_action"])
    assert (two["attempt"], (two["timed_out"], two["problem_code"], two["raw"])) == (2, second)


@pytest.mark.parametrize("finish_reason,status,calls,code", [
    pytest.param("error", "api_error", 1, decide.PROBLEM_API_ERROR, id="errored"),
    pytest.param("content_filter", "ok", 2, decide.PROBLEM_CUT_OFF, id="stopped by the content filter"),
    pytest.param(None, "ok", 2, decide.PROBLEM_CUT_OFF, id="no finish reason"),
])
def test_an_unfinished_answer_is_never_played_and_its_usage_is_kept(monkeypatch, finish_reason, status, calls, code):
    out, provider = run(monkeypatch, preflop_request(), full_reply("ACTION: RAISE\nAMOUNT: 30", finish_reason), full_reply(GOOD))
    first = out["attempts"][0]
    assert (out["action"], out["amount"]) != ("RAISE", 30)
    assert (out["status"], provider.count, first["problem_code"]) == (status, calls, code)
    assert (first["tokens_in"], first["cost_usd"], out["usage"]["prompt_tokens"]) == (100, 0.002, 100 * calls)


def test_every_parse_problem_has_a_code():
    for text in (parsing.NO_ACTION, parsing.ONLY_THE_MOVE, parsing.ONE_ACTION, parsing.TOO_LONG, parsing.NO_SIZE,
                 parsing.ONE_NUMBER, parsing.NOT_CHIPS, parsing.TWO_SIZES, decide.CUT_OFF):
        assert decide.PARSE_PROBLEMS[text] in decide.PROBLEM_CODES


def test_the_prompt_endpoint_returns_the_settings():
    body = TestClient(app.app).get("/prompt").json()
    assert body["provider"] == "mock" and body["prompt_version"] == prompt_version
    assert body["system_prompt"].startswith("You are an expert No-Limit Texas Hold'em player")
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
    assert (body["status"], body["retried"], body["provider"], body["model"]) == ("ok", False, "mock", "mock")
    assert body["model_requested"] == "mock" and body["prompt_version"] == prompt_version
    assert body["reasoning_tokens"] is body["upstream_provider"] is body["error"] is None
    assert len(body["attempts"]) == 1 and set(body["attempts"][0]) == ATTEMPT_KEYS
    assert body["attempts"][0]["parsed"]["action"] == body["action"]
