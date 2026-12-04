import json
import os
import re
import shutil
import subprocess
import tempfile
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

import hh
from replay import STREET_CARDS, check_seats, kind, replay
from schema import DAY_TABLES

SEP = "\n\n--- retry ---\n"
PROVIDER_FAILURES = ("timeout", "api_error", "service_error")
ENGINE = Path(__file__).resolve().parent.parent / "engine"
TABLE_KEY = re.compile(r"^(\d+)-(\d+)-(\d+)bb$")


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


def table_buy_in(h):
    stack = h["config"].get("starting_stack")
    if isinstance(stack, int) and stack > 0:
        return stack
    m = TABLE_KEY.match(h.get("table_key") or "")
    return int(m.group(2)) * int(m.group(3)) if m else None


def _blank(v):
    return v if v not in ("", None) else None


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
    for p in result.get("pots") or []:
        k = p.get("pot_number", 0)
        if k not in pots:
            pots[k] = {"amount": 0, "eligible_seats": p.get("eligible_seats") or None, "winner_seats": []}
        pots[k]["amount"] += p["amount"]
        pots[k]["winner_seats"].append(p["winner_seat"])
    return list(pots.values())


def _attempt_parse(at, legal_kinds):
    p = at.get("parsed") if at else None
    if not p:
        return None, None, None
    k, stated = kind(p.get("action")), kind(at.get("stated_action"))
    sized = k in ("RAISE", "BET") or (k == "ALL_IN" and stated in ("RAISE", "BET"))
    return word(k, legal_kinds), p.get("amount") if sized else None, p.get("reason")


def _v1_parse(a, legal_kinds):
    p = a.get("parsed") or {}
    retried = a.get("retried") or False
    if a["status"] == "unparseable" or (a["status"] in PROVIDER_FAILURES and not retried) or not kind(p.get("action")):
        return None, None, None
    k = kind(p.get("action"))
    return word(k, legal_kinds), (p.get("amount") or None) if k in ("RAISE", "BET") else None, p.get("reason")


def _replies(h, a, prompt):
    retried = a.get("retried") or False
    if h.get("schema", 1) >= 2:
        atts = a.get("attempts") or []
        texts = {x.get("attempt"): x for x in prompt.get("attempts") or []}
        if atts:
            final = texts.get(atts[-1]["attempt"])
            raw = final.get("raw") if final else _blank(prompt.get("raw_reply"))
            reasoning = final.get("reasoning") if final else None
            first = texts.get(atts[0]["attempt"])
            rejected = first.get("raw") if retried and first and len(atts) > 1 else None
            reason = atts[0].get("problem_code") if retried and len(atts) > 1 else None
        else:
            raw, reasoning, rejected, reason = _blank(prompt.get("raw_reply")), None, None, None
        return raw, reasoning, rejected, reason
    parts = (prompt.get("raw_reply") or "").split(SEP)
    if retried:
        return (parts[1] if len(parts) > 1 else None), None, parts[0], None
    return _blank(prompt.get("raw_reply")), None, None, None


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
            **common, "seat": s, "player": seat["name"], "model_requested": _blank(seat.get("model_requested")),
            "model_served": _blank(seat.get("model")), "position": seat["position"],
            "stack_at_hand_start": seat["stack_start"], "blind_posted": r.blind[s],
            "hole_cards": seat["hole_cards"], "contributed": contributed,
            "won": net.get(s, 0) + contributed, "net": net.get(s, 0), "net_bb": net.get(s, 0) / bb,
            "all_in_ev_net_bb": v["all_in_ev_net_bb"], "showdown": s in shown,
            "showdown_hand": v["showdown_hand"], "rebought": bool(seat.get("rebought", False)),
        })
    return seat_rows, problems


def flatten(hands, prompts, ev=None):
    by_id = {p["prompt_id"]: p for p in prompts}
    ev = ev if ev is not None else seat_values(hands)
    out = {name: [] for name in DAY_TABLES}
    problems = []
    for h in hands:
        cfg, res, day, hid = h["config"], h["result"], hand_day(h), h["hand_id"]
        schema = h.get("schema", 1)
        bb = cfg["big_blind"]
        r = replay(h)
        problems += r.problems
        net = {int(k): v for k, v in res["net"].items()}
        shown = {s["seat"] for s in res["showdown"]}
        seats = {s["seat"]: s for s in h["seats"]}
        common = {"hand_id": hid, "session_id": h["table_id"], "table_key": h.get("table_key"), "day": day}
        buy_in = table_buy_in(h)
        try:
            _, rendered_pot, note = hh.render(h)
        except Exception as e:  # noqa: BLE001
            problems.append(f"{hid}: the PokerStars rendering failed: {e!r}")
            rendered_pot, note = None, None
        if bool(note) != r.anomaly or (note and not note.startswith("engine payout")):
            problems.append(f"{hid}: payout note {note!r} does not match the replay")
        pot = sum(r.contributed.values())
        if rendered_pot is not None and rendered_pot != pot:
            problems.append(f"{hid}: pot {pot} from the replay, {rendered_pot} in the PokerStars text")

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
            atts = (a.get("attempts") or []) if schema >= 2 else []
            final = atts[-1] if atts else None
            if schema >= 2:
                parsed_action, raise_to, reason = _attempt_parse(final, legal_kinds)
            else:
                parsed_action, raise_to, reason = _v1_parse(a, legal_kinds)
            raw, reasoning, rejected, rejection = _replies(h, a, prompt)
            retried = a.get("retried") or False
            version = a.get("prompt_version") or cfg["prompt_version"]
            versions.add(version)
            model_served = _blank(a.get("model")) if schema >= 2 else (_blank(a.get("model")) or _blank(seat.get("model")))
            requested = _blank(a.get("model_requested")) or _blank(seat.get("model_requested"))
            adjusted = False
            if a["status"] == "ok":
                stated = _stated_total(parsed_action, raise_to, row, a)
                adjusted = None if stated is None else stated != row["street_total"]
            if atts:
                tokens = {k: _sum(x.get(k) for x in atts)
                          for k in ("tokens_in", "tokens_out", "reasoning_tokens", "cached_tokens", "cost_usd")}
            else:
                tokens = {"tokens_in": a.get("tokens_in"), "tokens_out": a.get("tokens_out"),
                          "reasoning_tokens": a.get("reasoning_tokens"), "cached_tokens": None, "cost_usd": a.get("cost_usd")}
            latency = a.get("latency_ms")
            if schema < 2 and a["status"] == "service_error":
                latency = None
            decided = a.get("decided_at")
            board_cards = STREET_CARDS.get(a["street"], 0)
            out["decisions"].append({
                "decision_id": a["prompt_id"], "hand_id": hid, "decision_number": a["n"],
                "session_id": h["table_id"], "table_key": h.get("table_key"), "day": day,
                "decided_at": when(decided) if decided else None,
                "small_blind": cfg["small_blind"], "big_blind": bb, "table_buy_in": buy_in,
                "player": a["player"], "model_requested": requested, "model_served": model_served,
                "served_matches_requested": None if requested is None or model_served is None else requested == model_served,
                "upstream_provider": _blank(a.get("upstream_provider")) or _blank((final or {}).get("upstream_provider")),
                "seat": a["seat"], "position": seat["position"], "street": a["street"],
                "hole_cards": seat["hole_cards"], "board": h["board"][:board_cards],
                "pot_before": a["pot_before"], "to_call": a["to_call"], "stack_before": a["stack_before"],
                "effective_stack": row["effective_stack"], "stacks_behind": row["stacks_behind"],
                "players_in_hand": row["players_in_hand"], "bets_this_street": row["bets_this_street"],
                "actions_before": row["actions_before"],
                "legal_actions": [{"type": word(la["type"]), "amount": la.get("amount"), "min": la.get("min"),
                                   "max": la.get("max")} for la in a["legal_actions"]],
                "prompt_version": version, "user_prompt": prompt["prompt"], "raw_reply": raw,
                "reasoning_text": _blank(reasoning), "parsed_action": parsed_action, "parsed_raise_to": raise_to,
                "parsed_reason": reason, "status": a["status"], "retried": retried, "rejected_reply": rejected,
                "rejection_reason": rejection, "retry_prompt": _blank(prompt.get("retry_prompt")),
                "error": _blank(a.get("error")), "fallback_reason": _blank(a.get("fallback_reason")),
                "finish_reason": (final or {}).get("finish_reason"), "played_action": row["played_action"],
                "is_all_in": row["is_all_in"], "amount_adjusted": adjusted, "chips_added": row["chips_added"],
                "street_total": row["street_total"], "hand_net_bb": by_seat[a["seat"]]["net_bb"],
                "hand_all_in_ev_net_bb": by_seat[a["seat"]]["all_in_ev_net_bb"],
                "turn_latency_ms": latency, "model_latency_ms": (final or {}).get("latency_ms"),
                **tokens, "generation_id": (final or {}).get("generation_id"),
            })
            texts = {x.get("attempt"): x for x in prompt.get("attempts") or []}
            for at in atts:
                text = texts.get(at["attempt"], {})
                p_action, p_raise, p_reason = _attempt_parse(at, legal_kinds)
                out["attempts"].append({
                    "decision_id": a["prompt_id"], "attempt": at["attempt"], "raw_reply": text.get("raw"),
                    "reasoning_text": _blank(text.get("reasoning")), "parsed_action": p_action,
                    "parsed_raise_to": p_raise, "parsed_reason": p_reason,
                    "stated_action": word(at.get("stated_action"), legal_kinds), "problem_code": at.get("problem_code"),
                    "problem": at.get("problem"), "finish_reason": at.get("finish_reason"),
                    "model_served": at.get("model"), "upstream_provider": at.get("upstream_provider"),
                    "generation_id": at.get("generation_id"), "tokens_in": at.get("tokens_in"),
                    "tokens_out": at.get("tokens_out"), "reasoning_tokens": at.get("reasoning_tokens"),
                    "cached_tokens": at.get("cached_tokens"), "cost_usd": at.get("cost_usd"),
                    "latency_ms": at.get("latency_ms"), "provider_retries": at.get("provider_retries") or 0,
                    "timed_out": bool(at.get("timed_out")), "error": at.get("error"),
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
            "record_schema": schema, "engine_commit": _blank(cfg.get("engine_commit")), "payout_anomaly": note,
        })
    if problems:
        raise Refused(list(dict.fromkeys(problems)))
    return out
