"""One turn: render the prompts, ask the model, parse and check the reply, retry once on
the model's own miss, retry provider failures while time remains, then fall back."""

import logging
import time

import requests

from parsing import NO_ACTION, NO_SIZE, NOT_CHIPS, ONE_ACTION, ONE_NUMBER, ONLY_THE_MOVE, TOO_LONG, TWO_SIZES, parse_response
from prompts import render_retry_prompt, render_user_prompt, system_prompt
from providers.openrouter import MAX_TOKENS, REASONING_TOKENS, TEMPERATURE, ProviderError
from schemas import DecisionRequest

# Time budget for the whole turn, every call included; the engine waits TURN_BUDGET + 5s.
TURN_BUDGET = 45.0
# One request: a 1024-token think plus the reply at ~50 tok/s on a slow host.
REQUEST_TIMEOUT = 25.0
# Pauses before retrying a provider failure (network, 429, 5xx); the last one
# only happens when the budget still has room for a full request.
BACKOFF = (1.0, 2.0)
MIN_REQUEST = 3.0  # not worth asking with less time than this left

SUM_FIELDS = ("prompt_tokens", "completion_tokens", "cost", "reasoning_tokens")
ATTEMPTS = 2
CUT_OFF = "the reply was cut off before it finished"
ERRORED = "the provider ended the reply with an error"

PROBLEM_NO_ACTION = "no_action"
PROBLEM_ONLY_THE_MOVE = "only_the_move"
PROBLEM_ONE_ACTION = "one_action"
PROBLEM_TOO_LONG = "too_long"
PROBLEM_CUT_OFF = "cut_off"
PROBLEM_UNREADABLE = "unreadable"
PROBLEM_NO_SIZE = "no_size"
PROBLEM_ONE_NUMBER = "one_number"
PROBLEM_NOT_CHIPS = "not_chips"
PROBLEM_TWO_SIZES = "two_sizes"
PROBLEM_BELOW_MIN = "below_min"
PROBLEM_ABOVE_MAX = "above_max"
PROBLEM_ONLY_ALL_IN = "only_all_in"
PROBLEM_NO_RAISE = "no_raise"
PROBLEM_CHECK_FACING_BET = "check_facing_bet"
PROBLEM_NOTHING_TO_CALL = "nothing_to_call"
PROBLEM_NOT_LEGAL = "not_legal"
PROBLEM_TIMEOUT = "timeout"
PROBLEM_API_ERROR = "api_error"
PROBLEM_PARSER_ERROR = "parser_error"

PROBLEM_CODES = (
    PROBLEM_NO_ACTION, PROBLEM_ONLY_THE_MOVE, PROBLEM_ONE_ACTION, PROBLEM_TOO_LONG, PROBLEM_CUT_OFF,
    PROBLEM_UNREADABLE, PROBLEM_NO_SIZE, PROBLEM_ONE_NUMBER, PROBLEM_NOT_CHIPS, PROBLEM_TWO_SIZES,
    PROBLEM_BELOW_MIN, PROBLEM_ABOVE_MAX, PROBLEM_ONLY_ALL_IN, PROBLEM_NO_RAISE, PROBLEM_CHECK_FACING_BET,
    PROBLEM_NOTHING_TO_CALL, PROBLEM_NOT_LEGAL, PROBLEM_TIMEOUT, PROBLEM_API_ERROR, PROBLEM_PARSER_ERROR,
)

PARSE_PROBLEMS = {
    NO_ACTION: PROBLEM_NO_ACTION,
    ONLY_THE_MOVE: PROBLEM_ONLY_THE_MOVE,
    ONE_ACTION: PROBLEM_ONE_ACTION,
    TOO_LONG: PROBLEM_TOO_LONG,
    CUT_OFF: PROBLEM_CUT_OFF,
    NO_SIZE: PROBLEM_NO_SIZE,
    ONE_NUMBER: PROBLEM_ONE_NUMBER,
    NOT_CHIPS: PROBLEM_NOT_CHIPS,
    TWO_SIZES: PROBLEM_TWO_SIZES,
}

log = logging.getLogger(__name__)


def check_legal(parsed: dict, request: DecisionRequest) -> str:
    """Why the parsed reply cannot be played, or "" when it can. The engine's legal list
    is the source of truth; the engine checks the move again before applying it. A raise
    to the all-in total when no raise is legal is rewritten to ALL_IN. A "call" for the
    whole stack needs no rewrite: the engine lists CALL there and plays it as the all-in."""
    return legality(parsed, request)[1]


def legality(parsed: dict, request: DecisionRequest) -> tuple[str | None, str]:
    if parsed["status"] == "unparseable":
        problem = parsed.get("problem") or NO_ACTION
        return PARSE_PROBLEMS.get(problem, PROBLEM_UNREADABLE), problem
    legal = {a.type.replace("-", "_"): a for a in request.legal_actions}
    action, amount, all_in = parsed["action"], parsed["amount"], legal.get("ALL_IN")
    if action == "RAISE":
        sizing = legal.get("BET") or legal.get("RAISE")
        if not sizing:
            if all_in and amount == all_in.amount and not parsed.get("size_problem"):
                parsed["action"] = "ALL_IN"
                return None, ""
            if all_in and request.to_call < request.stack:
                return PROBLEM_ONLY_ALL_IN, f"the only bet or raise here is all-in {all_in.amount:,}"
            return PROBLEM_NO_RAISE, "no bet or raise is legal here"
        if parsed.get("size_problem"):
            # "30 BB" played as 30 chips, or the first number of a sum, would not be the model's bet.
            return PARSE_PROBLEMS.get(parsed["size_problem"], PROBLEM_UNREADABLE), parsed["size_problem"]
        said = f"raise to {amount:,}" if sizing.type == "RAISE" else f"bet {amount:,}"
        if amount < sizing.min:
            return PROBLEM_BELOW_MIN, f"{said} is below the minimum {sizing.min:,}"
        if amount > sizing.max:
            return PROBLEM_ABOVE_MAX, f"{said} is above the maximum {sizing.max:,}"
        return None, ""
    if action in legal:
        return None, ""
    if action == "CHECK":
        return PROBLEM_CHECK_FACING_BET, f"there is {min(request.to_call, request.stack):,} to call, so check is not legal"
    if action == "CALL":
        return PROBLEM_NOTHING_TO_CALL, "there is nothing to call"
    return PROBLEM_NOT_LEGAL, f"{action.lower().replace('_', '-')} is not legal here"


def settings() -> dict:
    return {
        "temperature": TEMPERATURE,
        "max_tokens": MAX_TOKENS,
        "reasoning_max_tokens": REASONING_TOKENS,
        "turn_budget_s": TURN_BUDGET,
        "request_timeout_s": REQUEST_TIMEOUT,
        "retry_limit": ATTEMPTS - 1,
        "provider_retry_limit": len(BACKOFF),
        "provider_backoff_s": list(BACKOFF),
        "min_request_s": MIN_REQUEST,
    }


def ask(complete, request: DecisionRequest, messages: list[dict], deadline: float, trace: dict | None = None) -> dict:
    """complete() with provider failures retried while the budget allows. Raises the last
    failure (requests.Timeout or ProviderError) when it gives up."""
    trace = {} if trace is None else trace
    tries = 0
    while True:
        remaining = deadline - time.monotonic()
        if _too_late(deadline):
            raise requests.Timeout("turn budget used up")
        sent = time.monotonic()
        try:
            reply = complete(request, messages, min(REQUEST_TIMEOUT, remaining))
        except requests.ReadTimeout:
            trace["latency_ms"] = _ms_since(sent)
            raise  # the model got the request and is billed for it in full; a retry would get less time
        except (requests.Timeout, ProviderError):
            trace["latency_ms"] = _ms_since(sent)
            if tries >= len(BACKOFF) or deadline - time.monotonic() < BACKOFF[tries] + MIN_REQUEST:
                raise
            time.sleep(BACKOFF[tries])
            tries += 1
            trace["provider_retries"] = tries
            continue
        trace["latency_ms"] = _ms_since(sent)
        return reply


def _too_late(deadline: float) -> bool:
    return deadline - time.monotonic() < MIN_REQUEST


def _ms_since(sent: float) -> int:
    return int(round((time.monotonic() - sent) * 1000))


def new_attempt(n: int) -> dict:
    return {
        "attempt": n, "raw": None, "reasoning": None, "parsed": None, "stated_action": None,
        "problem_code": None, "problem": None, "finish_reason": None, "model": None,
        "upstream_provider": None, "generation_id": None, "tokens_in": None, "tokens_out": None,
        "reasoning_tokens": None, "cached_tokens": None, "cost_usd": None, "latency_ms": None,
        "provider_retries": 0, "timed_out": False, "error": None,
    }


def _record_reply(attempt: dict, reply: dict):
    usage = reply.get("usage") or {}
    attempt.update(
        raw=reply["raw"],
        reasoning=reply.get("reasoning") or None,
        finish_reason=reply.get("finish_reason"),
        model=reply.get("model"),
        upstream_provider=reply.get("upstream_provider"),
        generation_id=reply.get("generation_id"),
        tokens_in=usage.get("prompt_tokens"),
        tokens_out=usage.get("completion_tokens"),
        reasoning_tokens=reply.get("reasoning_tokens"),
        cached_tokens=reply.get("cached_tokens"),
        cost_usd=usage.get("cost"),
    )


def decide(request: DecisionRequest, complete) -> dict:
    """The decision for one turn. complete(request, messages, timeout) is the provider."""
    deadline = time.monotonic() + TURN_BUDGET
    prompt = render_user_prompt(request)
    messages = [{"role": "system", "content": system_prompt}, {"role": "user", "content": prompt}]
    out = {
        "action": None, "amount": None, "reason": "", "raw": "", "status": "ok",
        "retried": False, "error": None, "prompt": prompt, "retry_prompt": None,
        "model": None, "usage": {}, "attempts": [],
    }
    raws = []
    for n in range(1, ATTEMPTS + 1):
        attempt = new_attempt(n)
        out["attempts"].append(attempt)
        try:
            reply = ask(complete, request, messages, deadline, attempt)
        except (requests.Timeout, ProviderError) as e:
            timed_out = isinstance(e, requests.Timeout)
            attempt["timed_out"] = timed_out
            _no_answer(out, attempt, PROBLEM_TIMEOUT if timed_out else PROBLEM_API_ERROR, str(e))
            break
        raws.append(reply["raw"])
        _merge(out, reply)
        _record_reply(attempt, reply)
        if reply.get("finish_reason") == "error":
            _no_answer(out, attempt, PROBLEM_API_ERROR, ERRORED)
            break
        try:
            parsed = parse_response(reply["raw"])
        except Exception as e:  # our bug, not the model's miss: never a 500, never charged to the model
            log.exception("the parser failed on a reply")
            out.update(status="service_error", error=f"parser: {e}", action=None, amount=None, reason="")
            attempt.update(problem_code=PROBLEM_PARSER_ERROR, problem=f"parser: {e}", error=f"parser: {e}")
            break
        # A reply that stopped before the end of its answer (the REASON comes last), for the
        # token limit or any other reason, is not an answer: "bet 12" may be half of 120.
        if reply.get("finish_reason") != "stop" and not parsed.get("complete"):
            parsed.update(action="FOLD", amount=0, status="unparseable", problem=CUT_OFF)
        stated = parsed["action"] if parsed["status"] != "unparseable" else None
        code, problem = legality(parsed, request)
        out.update(action=None, amount=None, reason="")
        if stated is not None:
            amount = None if parsed.get("size_problem") else parsed["amount"]
            attempt.update(stated_action=stated, parsed={"action": parsed["action"], "amount": amount, "reason": parsed["reason"]})
            out.update(action=parsed["action"], amount=amount, reason=parsed["reason"])
        attempt.update(problem_code=code, problem=problem or None)
        if code is None:
            out["status"] = "ok"
            break
        out["status"] = "unparseable" if parsed["status"] == "unparseable" else "illegal"
        if n == ATTEMPTS or _too_late(deadline):
            break
        out["retried"] = True
        out["retry_prompt"] = render_retry_prompt(problem, request)
        messages += [{"role": "assistant", "content": reply["raw"]}, {"role": "user", "content": out["retry_prompt"]}]
    out["raw"] = "\n\n--- retry ---\n".join(raws)
    return out


def _no_answer(out: dict, attempt: dict, code: str, error: str):
    if attempt["attempt"] == 1:
        out["status"] = "timeout" if code == PROBLEM_TIMEOUT else "api_error"
    out["error"] = error
    attempt.update(error=error, problem=error, problem_code=code)


def _merge(out: dict, reply: dict):
    """Keep the latest reply's metadata and sum token counts and cost over the turn."""
    usage = reply.get("usage") or {}
    for k in SUM_FIELDS:
        v = usage.get(k) if k != "reasoning_tokens" else reply.get("reasoning_tokens")
        if v is not None:
            out["usage"][k] = out["usage"].get(k, 0) + v
    for k in ("model", "upstream_provider"):
        if reply.get(k) is not None:
            out[k] = reply[k]
