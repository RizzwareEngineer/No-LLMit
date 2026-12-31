import logging
import time
from dataclasses import dataclass

from parsing import NO_ACTION, NO_SIZE, Problem, Reply, parse_response
from prompts import prompt_version, render_retry_prompt, render_user_prompt, system_prompt
from providers.openrouter import ProviderError
from sampling import MAX_TOKENS, REASONING_TOKENS, TEMPERATURE
from schemas import Attempt, DecisionRequest, DecisionResponse, ParsedMove

TURN_BUDGET = 45.0
REQUEST_TIMEOUT = 25.0
BACKOFF = (1.0, 2.0)
MIN_REQUEST = 3.0
ATTEMPTS = 2

CUT_OFF = Problem("cut_off", "the reply was cut off before it finished")
ERRORED = Problem("api_error", "the provider ended the reply with an error")

NO_ANSWER = ("timeout", "api_error")
FAILURES = (*NO_ANSWER, "service_error")

log = logging.getLogger(__name__)


@dataclass(frozen=True)
class Verdict:
    status: str
    problem: Problem | None = None
    stated_action: str | None = None
    move: ParsedMove | None = None


def action_to_play(reply: Reply, request: DecisionRequest) -> str | Problem:
    legal = {a.type.replace("-", "_"): a for a in request.legal_actions}
    action, amount, all_in = reply.action, reply.amount, legal.get("ALL_IN")
    if action is None:
        return reply.problem or NO_ACTION
    if action == "RAISE":
        sizing = legal.get("BET") or legal.get("RAISE")
        if not sizing:
            if all_in and amount == all_in.amount:
                return "ALL_IN"
            if all_in and request.to_call < request.stack:
                return Problem("only_all_in", f"the only bet or raise here is all-in {all_in.amount:,}")
            return Problem("no_raise", "no bet or raise is legal here")
        if amount is None:
            return reply.problem or NO_SIZE
        said = f"raise to {amount:,}" if sizing.type == "RAISE" else f"bet {amount:,}"
        if amount < sizing.min:
            return Problem("below_min", f"{said} is below the minimum {sizing.min:,}")
        if amount > sizing.max:
            return Problem("above_max", f"{said} is above the maximum {sizing.max:,}")
        return action
    if action in legal:
        return action
    if action == "CHECK":
        return Problem("check_facing_bet", f"there is {min(request.to_call, request.stack):,} to call, so check is not legal")
    if action == "CALL":
        return Problem("nothing_to_call", "there is nothing to call")
    return Problem("not_legal", f"{action.lower().replace('_', '-')} is not legal here")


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


def ask(complete, request: DecisionRequest, messages: list[dict], deadline: float, trace: dict) -> dict:
    tries = 0
    while True:
        remaining = deadline - time.monotonic()
        if _too_late(deadline):
            raise TimeoutError("turn budget used up")
        sent = time.monotonic()
        try:
            return complete(request, messages, min(REQUEST_TIMEOUT, remaining))
        except ProviderError:
            if tries >= len(BACKOFF) or deadline - time.monotonic() < BACKOFF[tries] + MIN_REQUEST:
                raise
        finally:
            trace["latency_ms"] = _ms_since(sent)
        time.sleep(BACKOFF[tries])
        tries += 1
        trace["provider_retries"] = tries


def _too_late(deadline: float) -> bool:
    return deadline - time.monotonic() < MIN_REQUEST


def _ms_since(sent: float) -> int:
    return int(round((time.monotonic() - sent) * 1000))


def judge(answer: dict, request: DecisionRequest) -> Verdict:
    if answer.get("finish_reason") == "error":
        return Verdict("api_error", ERRORED)
    try:
        reply = parse_response(answer["raw"])
    except Exception as e:
        log.exception("the parser failed on a reply")
        return Verdict("service_error", Problem("parser_error", f"parser: {e}"))
    if answer.get("finish_reason") != "stop" and not reply.complete:
        reply = Reply(problem=CUT_OFF)
    played = action_to_play(reply, request)
    action, problem = (reply.action, played) if isinstance(played, Problem) else (played, None)
    if action is None:
        return Verdict("unparseable", problem)
    move = ParsedMove(action=action, amount=reply.amount, reason=reply.reason)
    return Verdict("illegal" if problem else "ok", problem, reply.action, move)


def decide(request: DecisionRequest, complete) -> DecisionResponse:
    deadline = time.monotonic() + TURN_BUDGET
    prompt = render_user_prompt(request)
    messages = [{"role": "system", "content": system_prompt}, {"role": "user", "content": prompt}]
    attempts: list[Attempt] = []
    turn = retry_prompt = error = None
    while True:
        answer, trace = {}, {}
        try:
            answer = ask(complete, request, messages, deadline, trace)
        except TimeoutError as e:
            verdict = Verdict("timeout", Problem("timeout", str(e)))
        except ProviderError as e:
            verdict = Verdict("api_error", Problem("api_error", str(e)))
        else:
            verdict = judge(answer, request)
        problem = verdict.problem
        error = problem.text if problem and verdict.status in FAILURES else None
        attempts.append(Attempt(
            attempt=len(attempts) + 1, retry_prompt=retry_prompt, **answer, **trace,
            parsed=verdict.move, stated_action=verdict.stated_action,
            problem_code=problem.code if problem else None, problem=problem.text if problem else None,
            timed_out=verdict.status == "timeout", error=error,
        ))
        if turn is None or verdict.status not in NO_ANSWER:
            turn = verdict
        if problem is None or error is not None or len(attempts) == ATTEMPTS or _too_late(deadline):
            break
        retry_prompt = render_retry_prompt(problem.text, request)
        messages += [{"role": "assistant", "content": answer["raw"]}, {"role": "user", "content": retry_prompt}]
    move = turn.move
    return DecisionResponse(
        action=move.action if move else None, amount=move.amount if move else None, reason=move.reason if move else "",
        status=turn.status, error=error, prompt=prompt, prompt_version=prompt_version, attempts=attempts,
    )
