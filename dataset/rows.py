import json
import os
import shutil
import subprocess
import tempfile
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

import hh
from replay import STREET_CARDS, check_seats, kind, replay
from schema import DAY_TABLES

ENGINE = Path(__file__).resolve().parent.parent / "engine"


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


def seat_values(hands):
    values = _run_handev(hands) if hands else {}
    return {(hid, seat): v for hid, seats in values.items() for seat, v in seats.items()}


def _run_handev(hands):
    with tempfile.TemporaryDirectory() as d:
        path = os.path.join(d, "hands.jsonl")
        with open(path, "w") as f:
            f.writelines(json.dumps(h, separators=(",", ":")) + "\n" for h in hands)
        binary = os.environ.get("HANDEV")
        if binary:
            cmd, cwd = [binary, "-in", path], None
        elif shutil.which("go"):
            cmd, cwd = ["go", "run", "./cmd/handev", "-in", path], ENGINE
        else:
            raise Refused(["the all-in EV step needs the Go toolchain or a built engine/cmd/handev in HANDEV"])
        run = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True)
        if run.returncode:
            raise Refused([f"engine/cmd/handev failed: {run.stderr.strip()}"])
    values = defaultdict(dict)
    for line in run.stdout.splitlines():
        v = json.loads(line)
        values[v["hand_id"]][v["seat"]] = v
    return values


def _pots(result):
    pots = {}
    for p in result["pots"]:
        k = p["pot_number"]
        if k not in pots:
            pots[k] = {"amount": 0, "eligible_seats": p["eligible_seats"], "winner_seats": []}
        pots[k]["amount"] += p["amount"]
        pots[k]["winner_seats"].append(p["winner_seat"])
    return list(pots.values())


def _attempt_parse(at, legal_kinds):
    p = at["parsed"] if at else None
    if not p:
        return None, None, None
    k, stated = kind(p["action"]), kind(at["stated_action"])
    sized = k in ("RAISE", "BET") or (k == "ALL_IN" and stated in ("RAISE", "BET"))
    return word(k, legal_kinds), p["amount"] if sized else None, p["reason"]


def _replies(a, prompt, texts):
    atts = a["attempts"]
    if not atts:
        return prompt["raw_reply"] or None, None, None, None
    first, final = texts[atts[0]["attempt"]], texts[atts[-1]["attempt"]]
    rejected, rejection = (first["raw"], atts[0]["problem_code"]) if a["retried"] else (None, None)
    return final["raw"], final["reasoning"] or None, rejected, rejection


def _stated_total(parsed_action, raise_to, row, a):
    before = row["street_in_before"]
    if parsed_action in ("fold", "check"):
        return before
    if parsed_action == "call":
        return before + a["to_call"]
    if parsed_action in ("bet", "raise"):
        return raise_to
    if parsed_action == "all_in":
        return raise_to if raise_to is not None else before + a["stack_before"]
    return None


def _seat_rows(hid, seats, ev, r, common, net, shown, bb):
    seat_rows, problems = [], []
    for s in sorted(seats):
        seat = seats[s]
        v = ev.get((hid, s))
        if v is None:
            problems.append(f"{hid}: engine/cmd/handev gave no value for seat {s}")
            v = {"all_in_ev_net_bb": None, "showdown_hand": None}
        contributed = r.contributed[s]
        seat_rows.append({
            **common, "seat": s, "player": seat["name"], "model_requested": seat["model_requested"],
            "model_served": seat.get("model"), "position": seat["position"],
            "stack_at_hand_start": seat["stack_start"], "blind_posted": r.blind[s],
            "hole_cards": seat["hole_cards"], "contributed": contributed,
            "won": net.get(s, 0) + contributed, "net": net.get(s, 0), "net_bb": net.get(s, 0) / bb,
            "all_in_ev_net_bb": v["all_in_ev_net_bb"], "showdown": s in shown,
            "showdown_hand": v["showdown_hand"], "rebought": seat.get("rebought", False),
        })
    return seat_rows, problems


def flatten(hands, prompts, ev=None):
    by_id = {p["prompt_id"]: p for p in prompts}
    ev = ev if ev is not None else seat_values(hands)
    out = {name: [] for name in DAY_TABLES}
    problems = []
    for h in hands:
        cfg, res, day, hid = h["config"], h["result"], hand_day(h), h["hand_id"]
        bb = cfg["big_blind"]
        r = replay(h)
        problems += r.problems
        net = {int(k): v for k, v in res["net"].items()}
        shown = {s["seat"] for s in res["showdown"]}
        seats = {s["seat"]: s for s in h["seats"]}
        common = {"hand_id": hid, "session_id": h["table_id"], "table_key": h["table_key"], "day": day}
        buy_in = cfg["starting_stack"]
        try:
            hh.render(h, r)
        except (KeyError, TypeError, ValueError) as e:
            problems.append(f"{hid}: the PokerStars rendering failed: {e!r}")
        pot = sum(r.contributed.values())

        seat_rows, seat_problems = _seat_rows(hid, seats, ev, r, common, net, shown, bb)
        problems += seat_problems
        problems += check_seats(h, r, seat_rows)
        by_seat = {row["seat"]: row for row in seat_rows}
        out["seats"] += seat_rows

        versions = set()
        for a, row in zip(h["actions"], r.rows, strict=False):
            prompt = by_id.get(a["prompt_id"])
            if a["seat"] not in seats:
                continue
            if prompt is None:
                problems.append(f"{hid}: no prompt row for decision {a['prompt_id']}")
                continue
            seat = seats[a["seat"]]
            legal_kinds = {kind(la["type"]) for la in a["legal_actions"]}
            atts = a["attempts"]
            final = atts[-1] if atts else None
            texts = {x["attempt"]: x for x in prompt["attempts"]}
            parsed_action, raise_to, reason = _attempt_parse(final, legal_kinds)
            raw, reasoning, rejected, rejection = _replies(a, prompt, texts)
            version = a.get("prompt_version") or cfg["prompt_version"]
            versions.add(version)
            model_served = a.get("model")
            requested = a["model_requested"] or seat["model_requested"]
            adjusted = False
            if a["status"] == "ok":
                stated = _stated_total(parsed_action, raise_to, row, a)
                adjusted = None if stated is None else stated != row["street_total"]
            if atts:
                tokens = {k: _sum(x[k] for x in atts)
                          for k in ("tokens_in", "tokens_out", "reasoning_tokens", "cached_tokens", "cost_usd")}
            else:
                tokens = {"tokens_in": a["tokens_in"], "tokens_out": a["tokens_out"],
                          "reasoning_tokens": a.get("reasoning_tokens"), "cached_tokens": None, "cost_usd": a["cost_usd"]}
            board_cards = STREET_CARDS.get(a["street"], 0)
            out["decisions"].append({
                "decision_id": a["prompt_id"], "hand_id": hid, "decision_number": a["n"],
                "session_id": h["table_id"], "table_key": h["table_key"], "day": day,
                "decided_at": when(a["decided_at"]),
                "small_blind": cfg["small_blind"], "big_blind": bb, "table_buy_in": buy_in,
                "player": a["player"], "model_requested": requested, "model_served": model_served,
                "served_matches_requested": None if requested is None or model_served is None else requested == model_served,
                "upstream_provider": a.get("upstream_provider"),
                "seat": a["seat"], "position": seat["position"], "street": a["street"],
                "hole_cards": seat["hole_cards"], "board": h["board"][:board_cards],
                "pot_before": a["pot_before"], "to_call": a["to_call"], "stack_before": a["stack_before"],
                "effective_stack": row["effective_stack"], "stacks_behind": row["stacks_behind"],
                "players_in_hand": row["players_in_hand"], "bets_this_street": row["bets_this_street"],
                "actions_before": row["actions_before"],
                "legal_actions": [{"type": word(la["type"]), "amount": la.get("amount"), "min": la.get("min"),
                                   "max": la.get("max")} for la in a["legal_actions"]],
                "prompt_version": version, "user_prompt": prompt["prompt"], "raw_reply": raw,
                "reasoning_text": reasoning, "parsed_action": parsed_action, "parsed_raise_to": raise_to,
                "parsed_reason": reason, "status": a["status"], "retried": a["retried"], "rejected_reply": rejected,
                "rejection_reason": rejection, "retry_prompt": prompt.get("retry_prompt"),
                "error": a["error"], "fallback_reason": a["fallback_reason"],
                "finish_reason": final["finish_reason"] if final else None, "played_action": row["played_action"],
                "is_all_in": row["is_all_in"], "amount_adjusted": adjusted, "chips_added": row["chips_added"],
                "street_total": row["street_total"], "hand_net_bb": by_seat[a["seat"]]["net_bb"],
                "hand_all_in_ev_net_bb": by_seat[a["seat"]]["all_in_ev_net_bb"],
                "turn_latency_ms": a["latency_ms"], "model_latency_ms": final["latency_ms"] if final else None,
                **tokens, "generation_id": final["generation_id"] if final else None,
            })
            for at in atts:
                text = texts[at["attempt"]]
                p_action, p_raise, p_reason = _attempt_parse(at, legal_kinds)
                out["attempts"].append({
                    "decision_id": a["prompt_id"], "attempt": at["attempt"], "raw_reply": text["raw"],
                    "reasoning_text": text["reasoning"] or None, "parsed_action": p_action,
                    "parsed_raise_to": p_raise, "parsed_reason": p_reason,
                    "stated_action": word(at["stated_action"], legal_kinds), "problem_code": at["problem_code"],
                    "problem": at["problem"], "finish_reason": at["finish_reason"],
                    "model_served": at["model"], "upstream_provider": at["upstream_provider"],
                    "generation_id": at["generation_id"], "tokens_in": at["tokens_in"],
                    "tokens_out": at["tokens_out"], "reasoning_tokens": at["reasoning_tokens"],
                    "cached_tokens": at["cached_tokens"], "cost_usd": at["cost_usd"],
                    "latency_ms": at["latency_ms"], "provider_retries": at["provider_retries"],
                    "timed_out": at["timed_out"], "error": at["error"],
                })
        if len(r.rows) != len(h["actions"]):
            problems.append(f"{hid}: the replay covers {len(r.rows)} of {len(h['actions'])} decisions")

        out["hands"].append({
            **common, "hand_number": h["hand_number"], "started_at": when(h["started_at"]),
            "ended_at": when(h["ended_at"]), "small_blind": cfg["small_blind"], "big_blind": bb,
            "table_buy_in": buy_in, "button_seat": h["button_seat"], "players_dealt": len(h["seats"]),
            "board": h["board"], "deck": h["deck"], "pot": pot, "pots": _pots(res), "showdown": bool(shown),
            "n_decisions": len(h["actions"]),
            "prompt_version": versions.pop() if len(versions) == 1 else (None if versions else cfg["prompt_version"]),
            "engine_commit": cfg["engine_commit"] or None,
        })
    if problems:
        raise Refused(list(dict.fromkeys(problems)))
    return out
