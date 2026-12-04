HELP = """Export No-LLMit hand history to an open dataset.

  python export.py --out out --day 2026-11-03            # from Supabase (SUPABASE_URL, SUPABASE_SERVICE_KEY)
  python export.py --out out --from-jsonl hands.jsonl prompts.jsonl [system_prompts.jsonl]
  python export.py --fingerprint                         # print the schema fingerprint and exit

Writes, per day (America/New_York date the hand started):
  out/day=YYYY-MM-DD/decisions.parquet  one row per decision (the main table)
  out/day=YYYY-MM-DD/hands.parquet      one row per hand
  out/day=YYYY-MM-DD/seats.parquet      one row per player dealt into a hand
  out/day=YYYY-MM-DD/attempts.parquet   one row per model call (empty for record schema 1)
  out/day=YYYY-MM-DD/hands.jsonl        the raw hand records
  out/day=YYYY-MM-DD/pokerstars.txt     PokerStars-format hand histories
and for the whole output dir:
  out/prompt_versions.parquet, out/prompt_versions.jsonl, out/voided_per_day.jsonl, out/README.md

A day is refused (exit code 2, nothing more written) when its records break a rule: see check(), replay()
and check_seats().
The all-in EV and showdown hand columns come from the Go command engine/cmd/handev (needs Go,
or a built binary in HANDEV).
"""

import argparse
import glob
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path
from time import sleep

import pyarrow as pa
import pyarrow.parquet as pq

import hh

ROWS_PER_REQUEST = 500
IDS_PER_URL = 50
GET_ATTEMPTS = 3
EXPORTED = ".exported-days"
WINDOW = ".export-window"
TAGS = ".hf-tags"
SEP = "\n\n--- retry ---\n"
PROVIDER_FAILURES = ("timeout", "api_error", "service_error")
ENGINE = Path(__file__).resolve().parent.parent / "engine"
TABLE_KEY = re.compile(r"^(\d+)-(\d+)-(\d+)bb$")
STREET_CARDS = {"preflop": 0, "flop": 3, "turn": 4, "river": 5}

TS = pa.timestamp("us", tz="UTC")
CARDS = pa.list_(pa.string())
SEAT_LIST = pa.list_(pa.int8())
LEGAL = pa.struct([("type", pa.string()), ("amount", pa.int64()), ("min", pa.int64()), ("max", pa.int64())])
BEHIND = pa.struct([("seat", pa.int8()), ("position", pa.string()), ("stack", pa.int64()), ("in_hand", pa.bool_())])
BEFORE = pa.struct([("street", pa.string()), ("seat", pa.int8()), ("position", pa.string()), ("action", pa.string()),
                    ("street_total", pa.int64()), ("is_all_in", pa.bool_())])
POT = pa.struct([("amount", pa.int64()), ("eligible_seats", SEAT_LIST), ("winner_seats", SEAT_LIST)])

DECISIONS = pa.schema([
    ("decision_id", pa.string()), ("hand_id", pa.string()), ("decision_number", pa.int16()),
    ("session_id", pa.string()), ("table_key", pa.string()), ("day", pa.string()), ("decided_at", TS),
    ("small_blind", pa.int32()), ("big_blind", pa.int32()), ("table_buy_in", pa.int64()),
    ("player", pa.string()), ("model_requested", pa.string()), ("model_served", pa.string()),
    ("served_matches_requested", pa.bool_()), ("upstream_provider", pa.string()),
    ("seat", pa.int8()), ("position", pa.string()), ("street", pa.string()),
    ("hole_cards", CARDS), ("board", CARDS), ("pot_before", pa.int64()), ("to_call", pa.int64()),
    ("stack_before", pa.int64()), ("effective_stack", pa.int64()), ("stacks_behind", pa.list_(BEHIND)),
    ("players_in_hand", pa.int8()), ("bets_this_street", pa.int8()), ("actions_before", pa.list_(BEFORE)),
    ("legal_actions", pa.list_(LEGAL)), ("prompt_version", pa.string()), ("user_prompt", pa.string()),
    ("raw_reply", pa.string()), ("reasoning_text", pa.string()), ("parsed_action", pa.string()),
    ("parsed_raise_to", pa.int64()), ("parsed_reason", pa.string()), ("status", pa.string()),
    ("retried", pa.bool_()), ("rejected_reply", pa.string()), ("rejection_reason", pa.string()),
    ("retry_prompt", pa.string()), ("error", pa.string()), ("fallback_reason", pa.string()),
    ("finish_reason", pa.string()), ("played_action", pa.string()), ("is_all_in", pa.bool_()),
    ("amount_adjusted", pa.bool_()), ("chips_added", pa.int64()), ("street_total", pa.int64()),
    ("hand_net_bb", pa.float64()), ("hand_all_in_ev_net_bb", pa.float64()),
    ("turn_latency_ms", pa.int64()), ("model_latency_ms", pa.int64()), ("tokens_in", pa.int64()),
    ("tokens_out", pa.int64()), ("reasoning_tokens", pa.int64()), ("cached_tokens", pa.int64()),
    ("cost_usd", pa.float64()), ("generation_id", pa.string()),
])
HANDS = pa.schema([
    ("hand_id", pa.string()), ("session_id", pa.string()), ("table_key", pa.string()), ("hand_number", pa.int32()),
    ("day", pa.string()), ("started_at", TS), ("ended_at", TS), ("small_blind", pa.int32()),
    ("big_blind", pa.int32()), ("table_buy_in", pa.int64()), ("button_seat", pa.int8()),
    ("players_dealt", pa.int8()), ("board", CARDS), ("deck", CARDS), ("pot", pa.int64()),
    ("pots", pa.list_(POT)), ("showdown", pa.bool_()), ("n_decisions", pa.int16()),
    ("prompt_version", pa.string()), ("record_schema", pa.int16()), ("engine_commit", pa.string()),
    ("payout_anomaly", pa.string()),
])
SEATS = pa.schema([
    ("hand_id", pa.string()), ("session_id", pa.string()), ("table_key", pa.string()), ("day", pa.string()),
    ("seat", pa.int8()), ("player", pa.string()), ("model_requested", pa.string()), ("model_served", pa.string()),
    ("position", pa.string()), ("stack_at_hand_start", pa.int64()), ("blind_posted", pa.int64()),
    ("hole_cards", CARDS), ("contributed", pa.int64()), ("won", pa.int64()), ("net", pa.int64()),
    ("net_bb", pa.float64()), ("all_in_ev_net_bb", pa.float64()), ("showdown", pa.bool_()),
    ("showdown_hand", pa.string()), ("rebought", pa.bool_()),
])
ATTEMPTS = pa.schema([
    ("decision_id", pa.string()), ("attempt", pa.int8()), ("raw_reply", pa.string()), ("reasoning_text", pa.string()),
    ("parsed_action", pa.string()), ("parsed_raise_to", pa.int64()), ("parsed_reason", pa.string()),
    ("stated_action", pa.string()), ("problem_code", pa.string()), ("problem", pa.string()),
    ("finish_reason", pa.string()), ("model_served", pa.string()), ("upstream_provider", pa.string()),
    ("generation_id", pa.string()), ("tokens_in", pa.int64()), ("tokens_out", pa.int64()),
    ("reasoning_tokens", pa.int64()), ("cached_tokens", pa.int64()), ("cost_usd", pa.float64()),
    ("latency_ms", pa.int64()), ("provider_retries", pa.int8()), ("timed_out", pa.bool_()), ("error", pa.string()),
])
PROMPT_VERSIONS = pa.schema([
    ("prompt_version", pa.string()), ("system_prompt", pa.string()), ("temperature", pa.float64()),
    ("max_tokens", pa.int32()), ("reasoning_max_tokens", pa.int32()), ("turn_budget_s", pa.float64()),
    ("retry_limit", pa.int8()), ("first_day", pa.string()), ("last_day", pa.string()), ("hands", pa.int32()),
])
VOIDED = pa.schema([("day", pa.string()), ("voided_hands", pa.int32())])
DAY_TABLES = {"decisions": DECISIONS, "hands": HANDS, "seats": SEATS, "attempts": ATTEMPTS}
TABLES = {**DAY_TABLES, "prompt_versions": PROMPT_VERSIONS, "voided_per_day": VOIDED}


class Refused(Exception):
    def __init__(self, problems):
        super().__init__("\n".join(problems))
        self.problems = problems


def fingerprint(tables=None):
    tables = TABLES if tables is None else tables
    text = "\n".join(f"{name}\n{schema.to_string(show_schema_metadata=False)}" for name, schema in sorted(tables.items()))
    return hashlib.sha256(text.encode()).hexdigest()[:16]


def _read_jsonl(path):
    with open(path) as f:
        return [json.loads(line) for line in f if line.strip()]


def _read_jsonl_if_exists(path):
    return _read_jsonl(path) if os.path.exists(path) else []


def _lines(path):
    return Path(path).read_text().split() if Path(path).exists() else []


def load_jsonl(hands_path, prompts_path, systems_path=None):
    return _read_jsonl(hands_path), _read_jsonl(prompts_path), _read_jsonl(systems_path) if systems_path else []


def _get(base, key, path, params):
    url = f"{base}/rest/v1/{path}?{urllib.parse.urlencode(params, safe='(),.:*')}"
    req = urllib.request.Request(url, headers={"apikey": key, "Authorization": f"Bearer {key}"})
    for attempt in range(1, GET_ATTEMPTS + 1):
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                return json.load(r)
        except (urllib.error.URLError, TimeoutError) as e:
            if attempt == GET_ATTEMPTS or isinstance(e, urllib.error.HTTPError) and e.code < 500:
                raise
            sleep(attempt)


def _paged(base, key, path, params, order):
    rows, offset = [], 0
    while True:
        page = _get(base, key, path, {**params, "order": order, "limit": ROWS_PER_REQUEST, "offset": offset})
        if not page:
            return rows
        rows += page
        offset += len(page)


def window_days(day, back):
    return [(day - timedelta(days=i)).isoformat() for i in range(back, -1, -1)]


def load_supabase(base, key, day=None, back=0):
    params = {"select": "doc"}
    voided_params = {"select": "hand_id,started_at"}
    if day:
        start, end = (datetime.combine(d, time(), hh.ET).astimezone(timezone.utc)
                      for d in (day - timedelta(days=back), day + timedelta(days=1)))
        params["and"] = voided_params["and"] = f"(started_at.gte.{start.isoformat()},started_at.lt.{end.isoformat()})"
    hands = [r["doc"] for r in _paged(base, key, "hands", params, "hand_id")]
    prompts = []
    ids = [h["hand_id"] for h in hands]
    for i in range(0, len(ids), IDS_PER_URL):
        chunk = ",".join(f'"{x}"' for x in ids[i:i + IDS_PER_URL])
        prompts += _paged(base, key, "decision_prompts",
                          {"select": "prompt_id,n,prompt,raw_reply,retry_prompt,attempts", "hand_id": f"in.({chunk})"},
                          "prompt_id")
    systems = _paged(base, key, "system_prompts", {"select": "prompt_version,system_prompt,settings"}, "prompt_version")
    voided = None
    if day:
        try:
            rows = _paged(base, key, "hands_voided", voided_params, "hand_id")
        except urllib.error.HTTPError as e:
            print(f"voided hands not readable ({e.code}); the card will not count them", file=sys.stderr)
        else:
            voided = Counter(hand_day(r) for r in rows)
            voided = {d: voided.get(d, 0) for d in window_days(day, back)}
    return hands, prompts, systems, voided


def when(iso):
    return datetime.fromisoformat(iso).astimezone(timezone.utc)


def hand_day(hand) -> str:
    return when(hand["started_at"]).astimezone(hh.ET).date().isoformat()


def kind(action):
    if not action:
        return ""
    k = action.upper().replace("-", "_").replace(" ", "_")
    return "ALL_IN" if k in ("ALL_IN", "ALLIN") else k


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


@dataclass(frozen=True)
class Replay:
    rows: list
    contributed: dict
    blind: dict
    folded: set
    anomaly: bool
    problems: list


def played(applied, amount, street_in, top):
    if applied in ("FOLD", "CHECK"):
        return 0, applied.lower()
    if applied == "CALL":
        return amount, "call"
    if applied in ("BET", "RAISE", "ALL_IN"):
        added = amount - street_in
        if applied != "ALL_IN":
            return added, applied.lower()
        if amount <= top:
            return added, "call"
        return added, "bet" if top == 0 else "raise"
    return 0, None


def replay(h):
    seats = {s["seat"]: s for s in h["seats"]}
    order = sorted(seats)
    pos = {s: seats[s]["position"] for s in order}
    stack = {s: seats[s]["stack_start"] for s in order}
    street_in = {s: 0 for s in order}
    total_in = {s: 0 for s in order}
    returned = {s: 0 for s in order}
    blind = {s: 0 for s in order}
    folded, history, rows, problems = set(), [], [], []
    hid = h["hand_id"]

    def put(s, chips):
        stack[s] -= chips
        street_in[s] += chips
        total_in[s] += chips

    def close_street():
        if len(street_in) < 2:
            return
        top, second = sorted(street_in.values(), reverse=True)[:2]
        if top > second:
            s = next(s for s in order if street_in[s] == top)
            put(s, second - top)
            returned[s] += top - second

    small = next((s for s in order if pos[s] == "SB"), None)
    if small is None:
        small = next((s for s in order if pos[s] == "BTN"), None)
    blinds = sorted(h.get("blinds") or [], key=lambda b: b["seat"] != small)
    for b in blinds:
        s = b["seat"]
        if s not in seats or b["amount"] < 0 or b["amount"] > stack[s]:
            problems.append(f"{hid}: blind of {b['amount']} from seat {s} does not fit the seat")
            continue
        put(s, b["amount"])
        blind[s] += b["amount"]
        history.append({"street": "preflop", "seat": s, "position": pos[s],
                        "action": "small_blind" if s == small else "big_blind",
                        "street_total": street_in[s], "is_all_in": stack[s] == 0})

    street = "preflop"
    for a in h["actions"]:
        s, pid = a["seat"], a["prompt_id"]
        if s not in seats:
            problems.append(f"{pid}: seat {s} was not dealt in")
            continue
        if a["street"] != street:
            if STREET_CARDS.get(a["street"], -1) <= STREET_CARDS[street]:
                problems.append(f"{pid}: street {a['street']} after {street}")
            close_street()
            street_in = {x: 0 for x in order}
            street = a["street"]
        top = max(street_in.values())
        if street == "preflop":
            top = max(top, h["config"]["big_blind"])
        if s in folded or stack[s] == 0:
            problems.append(f"{pid}: seat {s} acts after folding or going all-in")
        if stack[s] != a["stack_before"]:
            problems.append(f"{pid}: the replay has stack {stack[s]}, the record stack_before {a['stack_before']}")
        if top - street_in[s] != a["to_call"]:
            problems.append(f"{pid}: the replay has {top - street_in[s]} to call, the record {a['to_call']}")
        if sum(total_in.values()) != a["pot_before"]:
            problems.append(f"{pid}: the replay has pot {sum(total_in.values())}, the record pot_before {a['pot_before']}")
        others = [stack[x] for x in order if x != s and x not in folded]
        state = {
            "stacks_behind": [{"seat": x, "position": pos[x], "stack": stack[x], "in_hand": x not in folded} for x in order],
            "players_in_hand": sum(1 for x in order if x not in folded),
            "effective_stack": min(stack[s], max(others)) if others else None,
            "bets_this_street": sum(1 for e in history if e["street"] == street and e["action"] in ("bet", "raise")),
            "actions_before": [dict(e) for e in history],
            "street_in_before": street_in[s],
        }
        applied = kind(a["applied"]["type"])
        amount = a["applied"].get("amount") or 0
        added, action = played(applied, amount, street_in[s], top)
        if action is None:
            problems.append(f"{pid}: unknown applied action {a['applied']['type']!r}")
        if added < 0 or added > stack[s]:
            problems.append(f"{pid}: {applied} {amount} adds {added} chips to a stack of {stack[s]}")
            added = 0
        put(s, added)
        if applied == "FOLD":
            folded.add(s)
        all_in = applied != "FOLD" and stack[s] == 0
        if applied == "ALL_IN" and not all_in:
            problems.append(f"{pid}: ALL_IN leaves {stack[s]} chips behind")
        history.append({"street": street, "seat": s, "position": pos[s], "action": action,
                        "street_total": street_in[s], "is_all_in": all_in})
        rows.append({**state, "played_action": action, "chips_added": added, "street_total": street_in[s],
                     "is_all_in": all_in})
    close_street()

    net = {int(k): v for k, v in h["result"]["net"].items()}
    for k in net:
        if k not in seats:
            problems.append(f"{hid}: result.net names seat {k}, which was not dealt in")
    contributed = dict(total_in)
    anomaly = any(net.get(s, 0) + contributed[s] < 0 for s in order)
    if anomaly:
        contributed = {s: total_in[s] + returned[s] for s in order}
    return Replay(rows=rows, contributed=contributed, blind=blind, folded=folded, anomaly=anomaly, problems=problems)


def agrees(parsed, applied):
    if not parsed:
        return False
    p, t, amount = kind(parsed.get("action")), kind(applied["type"]), applied.get("amount") or 0
    if p == "RAISE":
        return t in ("RAISE", "BET", "ALL_IN") and amount == parsed.get("amount")
    if p == "CALL":
        return t in ("CALL", "ALL_IN")
    if p in ("FOLD", "CHECK", "ALL_IN"):
        return t == p
    return False


def system_text(systems, version):
    row = systems.get(version)
    return (row or {}).get("system_prompt") or ""


def same_move(a, b):
    if a is None or b is None:
        return a is None and b is None
    return (a.get("action"), a.get("amount") or 0, a.get("reason") or "") == (b.get("action"), b.get("amount") or 0, b.get("reason") or "")


def check(hands, prompts_by_id, systems, seen, allow_empty_system_prompt=False):
    problems, empty = [], {}
    for h in hands:
        hid = h["hand_id"]
        if hid in seen:
            problems.append(f"{hid}: hand id appears twice")
        seen.add(hid)
        net = h["result"]["net"]
        if sum(net.values()) != 0:
            problems.append(f"{hid}: nets sum to {sum(net.values())}, not zero")
        for a in h["actions"]:
            if a["prompt_id"] not in prompts_by_id:
                problems.append(f"{hid}: no prompt row for decision {a['prompt_id']}")
            if h.get("schema", 1) >= 2 and a["status"] == "ok" and not agrees(a.get("parsed"), a["applied"]):
                problems.append(f"{a['prompt_id']}: status ok but parsed {a.get('parsed')} and applied {a['applied']} disagree")
            final = (a.get("attempts") or [None])[-1]
            if h.get("schema", 1) >= 2 and final is not None and not same_move(a.get("parsed"), final.get("parsed")):
                problems.append(f"{a['prompt_id']}: parsed {a.get('parsed')} is not the final attempt's parsed {final.get('parsed')}")
            version = a.get("prompt_version") or h["config"]["prompt_version"]
            if not allow_empty_system_prompt and not system_text(systems, version):
                empty.setdefault(version, a["prompt_id"])
    for version, first in empty.items():
        problems.append(f"prompt_version {version} has an empty system prompt (first used by {first}); "
                        f"--allow-empty-system-prompt exports it anyway")
    return list(dict.fromkeys(problems))


def check_seats(h, r, seat_rows):
    problems = []
    net = {int(k): v for k, v in h["result"]["net"].items()}
    for row in seat_rows:
        s = row["seat"]
        if row["net"] != net.get(s, 0) or row["won"] - row["contributed"] != row["net"]:
            problems.append(f"{h['hand_id']}: seat {s} net {row['net']} differs from result.net {net.get(s, 0)}")
        if row["won"] < 0:
            problems.append(f"{h['hand_id']}: seat {s} lost {-row['net']}, more than the {row['contributed']} it put in")
        if s in r.folded and row["won"] != 0:
            problems.append(f"{h['hand_id']}: seat {s} folded but result.net gives it {row['net']} for {row['contributed']} put in")
    return problems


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
        for a, row in zip(h["actions"], r.rows):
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


def export(hands, prompts, systems, out, seen=None, allow_empty_system_prompt=False, window=None):
    seen = set() if seen is None else seen
    days, prompts_by_day = defaultdict(list), defaultdict(list)
    for h in hands:
        days[hand_day(h)].append(h)
    day_of = {h["hand_id"]: hand_day(h) for h in hands}
    for p in prompts:
        prompts_by_day[day_of.get(p["prompt_id"].rsplit("-", 1)[0])].append(p)
    by_id = {p["prompt_id"]: p for p in prompts}
    problems = check(hands, by_id, systems, seen, allow_empty_system_prompt)
    if problems:
        raise Refused(problems)
    tables = {}
    for day, day_hands in sorted(days.items()):
        day_hands.sort(key=hh.start_order)
        try:
            tables[day] = flatten(day_hands, prompts_by_day[day])
        except Refused as e:
            problems += [f"day {day}: {p}" for p in e.problems]
    if problems:
        raise Refused(problems)

    os.makedirs(out, exist_ok=True)
    for day in window or []:
        if day not in days:
            shutil.rmtree(os.path.join(out, f"day={day}"), ignore_errors=True)
    for day, day_hands in sorted(days.items()):
        d = os.path.join(out, f"day={day}")
        os.makedirs(d, exist_ok=True)
        with open(os.path.join(d, "hands.jsonl"), "w") as f:
            f.writelines(json.dumps(h, separators=(",", ":")) + "\n" for h in day_hands)
        for name, schema in DAY_TABLES.items():
            pq.write_table(pa.Table.from_pylist(tables[day][name], schema=schema), os.path.join(d, f"{name}.parquet"),
                           compression="zstd")
        with open(os.path.join(d, "pokerstars.txt"), "w") as f:
            f.write(hh.hands_to_text(day_hands))
    return sorted(days)


def _read_all(out, name, columns):
    files = sorted(glob.glob(os.path.join(out, "day=*", f"{name}.parquet")))
    return pa.concat_tables([pq.read_table(f, columns=columns) for f in files]).to_pylist() if files else []


def known_systems(out, systems):
    known = {row["prompt_version"]: row for row in _read_jsonl_if_exists(os.path.join(out, "prompt_versions.jsonl"))}
    for s in systems:
        old = known.get(s["prompt_version"], {})
        settings = s.get("settings") or {}
        known[s["prompt_version"]] = {
            "prompt_version": s["prompt_version"],
            "system_prompt": s.get("system_prompt") or old.get("system_prompt") or "",
            **{k: settings.get(k, old.get(k)) for k in ("temperature", "max_tokens", "reasoning_max_tokens",
                                                       "turn_budget_s", "retry_limit")},
        }
    return known


def write_prompt_versions(out, systems):
    known = known_systems(out, systems)
    hands = _read_all(out, "hands", ["day", "prompt_version"])
    span = {}
    for h in hands:
        v = h["prompt_version"]
        if v is None:
            continue
        lo, hi, n = span.get(v, (h["day"], h["day"], 0))
        span[v] = (min(lo, h["day"]), max(hi, h["day"]), n + 1)
    rows = []
    for v in sorted(set(known) | set(span)):
        k = known.get(v, {})
        lo, hi, n = span.get(v, (None, None, 0))
        rows.append({"prompt_version": v, "system_prompt": k.get("system_prompt") or None,
                     **{c: k.get(c) for c in ("temperature", "max_tokens", "reasoning_max_tokens", "turn_budget_s",
                                              "retry_limit")},
                     "first_day": lo, "last_day": hi, "hands": n})
    pq.write_table(pa.Table.from_pylist(rows, schema=PROMPT_VERSIONS), os.path.join(out, "prompt_versions.parquet"))
    with open(os.path.join(out, "prompt_versions.jsonl"), "w") as f:
        f.writelines(json.dumps(r) + "\n" for r in rows)
    return rows


def write_voided(out, voided):
    path = os.path.join(out, "voided_per_day.jsonl")
    known = {r["day"]: r["voided_hands"] for r in _read_jsonl_if_exists(path)}
    known.update(voided or {})
    with open(path, "w") as f:
        f.writelines(json.dumps({"day": d, "voided_hands": n}) + "\n" for d, n in sorted(known.items()))
    return known


def main(argv=None):
    ap = argparse.ArgumentParser(description=HELP, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out")
    ap.add_argument("--from-jsonl", nargs="+", metavar="FILE", help="HANDS PROMPTS [SYSTEM_PROMPTS]")
    ap.add_argument("--day", help="YYYY-MM-DD or 'yesterday' (ET); Supabase only, default every day, one day at a time")
    ap.add_argument("--back", type=int, default=0, help="also re-export this many days before --day")
    ap.add_argument("--allow-empty-system-prompt", action="store_true",
                    help="export old prompt versions whose system prompt was never saved")
    ap.add_argument("--fingerprint", action="store_true", help="print the schema fingerprint and exit")
    args = ap.parse_args(argv)
    if args.fingerprint:
        print(fingerprint())
        return
    if not args.out:
        ap.error("--out is required")
    if args.from_jsonl and len(args.from_jsonl) not in (2, 3):
        ap.error("--from-jsonl takes HANDS PROMPTS [SYSTEM_PROMPTS]")

    seen, days, window, all_systems, voided = set(), [], [], [], {}
    n_hands = n_prompts = 0
    try:
        if args.from_jsonl:
            hands, prompts, systems = load_jsonl(*args.from_jsonl)
            all_systems += systems
            known = known_systems(args.out, systems)
            n_hands, n_prompts = len(hands), len(prompts)
            days = export(hands, prompts, known, args.out, seen, args.allow_empty_system_prompt)
            window = days
        else:
            base, key = os.environ.get("SUPABASE_URL"), os.environ.get("SUPABASE_SERVICE_KEY")
            if not base or not key:
                sys.exit("Set SUPABASE_URL and SUPABASE_SERVICE_KEY, or pass --from-jsonl.")
            base = base.rstrip("/")
            today = datetime.now(hh.ET).date()
            if args.day:
                day = today - timedelta(days=1) if args.day == "yesterday" else date.fromisoformat(args.day)
                loads = [(day, args.back)]
            else:
                first = _get(base, key, "hands", {"select": "started_at", "order": "started_at", "limit": 1})
                start = when(first[0]["started_at"]).astimezone(hh.ET).date() if first else today
                loads = [(start + timedelta(days=i), 0) for i in range((today - start).days + 1)]
            for day, back in loads:
                hands, prompts, systems, day_voided = load_supabase(base, key, day, back)
                all_systems += systems
                voided.update(day_voided or {})
                span = window_days(day, back)
                n_hands, n_prompts = n_hands + len(hands), n_prompts + len(prompts)
                days += export(hands, prompts, known_systems(args.out, all_systems), args.out, seen,
                               args.allow_empty_system_prompt, span)
                window += span
    except Refused as e:
        print(f"export refused: {len(e.problems)} problem(s); nothing more was written", file=sys.stderr)
        for p in e.problems:
            print(f"  {p}", file=sys.stderr)
        sys.exit(2)
    days = sorted(set(days))
    write_prompt_versions(args.out, all_systems)
    write_voided(args.out, voided)
    import card
    card.write_card(args.out, os.environ.get("HF_REPO"))
    with open(os.path.join(args.out, EXPORTED), "w") as f:
        f.write("\n".join(days) + "\n")
    with open(os.path.join(args.out, WINDOW), "w") as f:
        f.write("\n".join(sorted(set(window))) + "\n")
    print(f"{n_hands} hands, {n_prompts} prompts -> {args.out} ({', '.join(days) or 'no days'})")


if __name__ == "__main__":
    main()
