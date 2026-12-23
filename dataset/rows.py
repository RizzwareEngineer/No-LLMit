from datetime import datetime, timezone

import hh
from checks import check_net_seats, check_seats
from replay import STREET_CARDS, kind, replay
from schema import DAY_TABLES

USAGE = ("tokens_in", "tokens_out", "reasoning_tokens", "cached_tokens", "cost_usd")
COPIED_FROM_TURN = ("player", "seat", "street", "pot_before", "to_call", "stack_before", "status", "retried", "error",
                    "fallback_reason")
COPIED_FROM_ATTEMPT = ("attempt", "problem_code", "problem", "finish_reason", "upstream_provider", "generation_id",
                       "latency_ms", "provider_retries", "timed_out", "error")


class Refused(Exception):
    def __init__(self, problems):
        super().__init__("\n".join(problems))
        self.problems = problems


def when(iso):
    return datetime.fromisoformat(iso).astimezone(timezone.utc)


def hand_day(hand) -> str:
    return when(hand["started_at"]).astimezone(hh.ET).date().isoformat()


def word(k, legal_kinds=()):
    k = kind(k)
    if not k:
        return None
    if k == "RAISE" and "BET" in legal_kinds:
        return "bet"
    return k.lower()


def _sum(values):
    got = [v for v in values if v is not None]
    if not got:
        return None
    return round(sum(got), 12) if any(isinstance(v, float) for v in got) else sum(got)


def _parsed(attempt, legal_kinds):
    p = attempt["parsed"] if attempt else None
    if not p:
        return {"parsed_action": None, "parsed_raise_to": None, "parsed_reason": None}
    k, stated = kind(p["action"]), kind(attempt["stated_action"])
    sized = k in ("RAISE", "BET") or (k == "ALL_IN" and stated in ("RAISE", "BET"))
    return {"parsed_action": word(k, legal_kinds), "parsed_raise_to": p["amount"] if sized else None,
            "parsed_reason": p["reason"]}


def _texts(prompt):
    return {x["attempt"]: x for x in prompt["attempts"]}


def _replies(a, prompt):
    attempts, texts = a["attempts"], _texts(prompt)
    final = texts[attempts[-1]["attempt"]] if attempts else {"raw": prompt["raw_reply"] or None, "reasoning": None}
    rejected = attempts[0] if attempts and a["retried"] else None
    return {"user_prompt": prompt["prompt"], "raw_reply": final["raw"], "reasoning_text": final["reasoning"] or None,
            "rejected_reply": texts[rejected["attempt"]]["raw"] if rejected else None,
            "rejection_reason": rejected["problem_code"] if rejected else None, "retry_prompt": prompt.get("retry_prompt")}


def _stated_total(parsed, a, state):
    before, action, raise_to = state["street_in_before"], parsed["parsed_action"], parsed["parsed_raise_to"]
    if action in ("fold", "check"):
        return before
    if action == "call":
        return before + a["to_call"]
    if action == "all_in" and raise_to is None:
        return before + a["stack_before"]
    return raise_to


def _amount_adjusted(parsed, a, state):
    if a["status"] != "ok":
        return False
    stated = _stated_total(parsed, a, state)
    return None if stated is None else stated != state["street_total"]


def _legal_kinds(a):
    return {kind(la["type"]) for la in a["legal_actions"]}


def _hand_key(h):
    return {"hand_id": h["hand_id"], "session_id": h["table_id"], "table_key": h["table_key"], "day": hand_day(h)}


def _stakes(h):
    cfg = h["config"]
    return {"small_blind": cfg["small_blind"], "big_blind": cfg["big_blind"], "table_buy_in": cfg["starting_stack"]}


def seat_rows(h, r):
    net = {int(k): v for k, v in h["result"]["net"].items()}
    shown = {s["seat"]: s["hand"] for s in h["result"]["showdown"]}
    seats, bb = {s["seat"]: s for s in h["seats"]}, h["config"]["big_blind"]
    return [{
        **_hand_key(h), "seat": s, "player": seats[s]["name"], "model_requested": seats[s]["model_requested"],
        "model_served": seats[s].get("model"), "position": seats[s]["position"],
        "stack_at_hand_start": seats[s]["stack_start"], "blind_posted": seat.blind,
        "hole_cards": seats[s]["hole_cards"], "contributed": seat.put_in, "won": net[s] + seat.put_in,
        "net": net[s], "net_bb": net[s] / bb, "all_in_ev_net_bb": h["aiev"][str(s)] / bb, "showdown": s in shown,
        "showdown_hand": shown.get(s), "rebought": seats[s].get("rebought", False),
    } for s, seat in r.seats.items()]


def decision_row(h, a, state, prompt, seat_row):
    attempts, parsed = a["attempts"], _parsed(a["attempts"][-1] if a["attempts"] else None, _legal_kinds(a))
    final = attempts[-1] if attempts else dict.fromkeys(("finish_reason", "latency_ms", "generation_id"))
    requested, served = a["model_requested"] or seat_row["model_requested"], a.get("model")
    return {
        **_hand_key(h), **_stakes(h), **state, **parsed, **_replies(a, prompt), **{k: a[k] for k in COPIED_FROM_TURN},
        **{k: _sum(x[k] for x in attempts) for k in USAGE},
        "decision_id": a["prompt_id"], "decision_number": a["n"], "decided_at": when(a["decided_at"]),
        "model_requested": requested, "model_served": served,
        "served_matches_requested": None if requested is None or served is None else requested == served,
        "upstream_provider": next((x["upstream_provider"] for x in reversed(attempts) if x["upstream_provider"]), None),
        "position": seat_row["position"], "hole_cards": seat_row["hole_cards"],
        "board": h["board"][:STREET_CARDS.get(a["street"], 0)],
        "legal_actions": [{"type": word(la["type"]), "amount": la.get("amount"), "min": la.get("min"),
                           "max": la.get("max")} for la in a["legal_actions"]],
        "prompt_version": a.get("prompt_version") or h["config"]["prompt_version"],
        "amount_adjusted": _amount_adjusted(parsed, a, state),
        "hand_net_bb": seat_row["net_bb"], "hand_all_in_ev_net_bb": seat_row["all_in_ev_net_bb"],
        "turn_latency_ms": a["latency_ms"], "model_latency_ms": final["latency_ms"],
        "finish_reason": final["finish_reason"], "generation_id": final["generation_id"],
    }


def attempt_row(a, attempt, prompt):
    text, legal_kinds = _texts(prompt)[attempt["attempt"]], _legal_kinds(a)
    return {
        **{k: attempt[k] for k in COPIED_FROM_ATTEMPT + USAGE}, **_parsed(attempt, legal_kinds),
        "decision_id": a["prompt_id"], "raw_reply": text["raw"], "reasoning_text": text["reasoning"] or None,
        "stated_action": word(attempt["stated_action"], legal_kinds), "model_served": attempt["model"],
    }


def hand_row(h, r, decisions):
    versions = {d["prompt_version"] for d in decisions} or {h["config"]["prompt_version"]}
    return {
        **_hand_key(h), **_stakes(h), "hand_number": h["hand_number"], "started_at": when(h["started_at"]),
        "ended_at": when(h["ended_at"]), "button_seat": h["button_seat"], "players_dealt": len(h["seats"]),
        "board": h["board"], "deck": h["deck"], "pot": r.pot, "pots": h["result"]["pots"],
        "showdown": bool(h["result"]["showdown"]), "n_decisions": len(h["actions"]),
        "prompt_version": versions.pop() if len(versions) == 1 else None,
        "engine_commit": h["config"]["engine_commit"] or None,
    }


def flatten(hands, prompts):
    by_id = {p["prompt_id"]: p for p in prompts}
    tables = {name: [] for name in DAY_TABLES}
    histories, problems = [], []
    for h in hands:
        r = replay(h)
        problems += r.problems + check_net_seats(h, r)
        try:
            histories.append(hh.render(h, r))
        except (KeyError, TypeError, ValueError) as e:
            problems.append(f"{h['hand_id']}: the PokerStars rendering failed: {e!r}")
        seats = seat_rows(h, r)
        problems += check_seats(h, r, seats)
        by_seat, decisions = {row["seat"]: row for row in seats}, []
        for a, state in zip(h["actions"], r.rows, strict=False):
            if a["seat"] not in by_seat:
                continue
            prompt = by_id.get(a["prompt_id"])
            if prompt is None:
                problems.append(f"{h['hand_id']}: no prompt row for decision {a['prompt_id']}")
                continue
            decisions.append(decision_row(h, a, state, prompt, by_seat[a["seat"]]))
            tables["attempts"] += [attempt_row(a, attempt, prompt) for attempt in a["attempts"]]
        if len(r.rows) != len(h["actions"]):
            problems.append(f"{h['hand_id']}: the replay covers {len(r.rows)} of {len(h['actions'])} decisions")
        tables["hands"].append(hand_row(h, r, decisions))
        tables["seats"] += seats
        tables["decisions"] += decisions
    if problems:
        raise Refused(list(dict.fromkeys(problems)))
    return tables, histories
