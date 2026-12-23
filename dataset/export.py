HELP = """Export No-LLMit hand history to an open dataset.

  python export.py --out out --day 2026-11-03            # from Supabase (SUPABASE_URL, SUPABASE_SERVICE_KEY)
  python export.py --out out --from-jsonl hands.jsonl prompts.jsonl [system_prompts.jsonl]
  python export.py --fingerprint                         # print the schema fingerprint and exit

Writes, per day (America/New_York date the hand started):
  out/day=YYYY-MM-DD/decisions.parquet  one row per decision (the main table)
  out/day=YYYY-MM-DD/hands.parquet      one row per hand
  out/day=YYYY-MM-DD/seats.parquet      one row per player dealt into a hand
  out/day=YYYY-MM-DD/attempts.parquet   one row per model call
  out/day=YYYY-MM-DD/hands.jsonl        the raw hand records
  out/day=YYYY-MM-DD/pokerstars.txt     PokerStars-format hand histories
and for the whole output dir:
  out/prompt_versions.parquet, out/voided_per_day.jsonl, out/README.md

A day is refused (exit code 2, nothing more written) when its records break a rule: see check(), replay()
and check_seats().
The all-in EV and showdown hand columns come from the Go command engine/cmd/handev (needs Go,
or a built binary in HANDEV).
"""

import argparse
import glob
import json
import os
import shutil
import sys
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path
from time import sleep

import pyarrow as pa
import pyarrow.parquet as pq

import hh
from replay import check
from rows import Refused, flatten, hand_day, when
from schema import DAY_TABLES, PROMPT_VERSIONS, fingerprint

ROWS_PER_REQUEST = 500
IDS_PER_URL = 50
GET_ATTEMPTS = 3
EXPORTED = ".exported-days"
WINDOW = ".export-window"
TAGS = ".hf-tags"
PROMPT_VERSIONS_FILE = "prompt_versions.parquet"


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


def export(hands, prompts, systems, out, seen=None, allow_empty_system_prompt=False, window=None):
    seen = set() if seen is None else seen
    by_id = {p["prompt_id"]: p for p in prompts}
    problems = check(hands, by_id, systems, seen, allow_empty_system_prompt)
    if problems:
        raise Refused(problems)
    days, prompts_by_day = defaultdict(list), defaultdict(list)
    for h in hands:
        days[hand_day(h)].append(h)
    day_of = {h["hand_id"]: hand_day(h) for h in hands}
    for p in prompts:
        prompts_by_day[day_of.get(p["prompt_id"].rsplit("-", 1)[0])].append(p)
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


def read_prompt_versions(out):
    path = os.path.join(out, PROMPT_VERSIONS_FILE)
    return pq.read_table(path).to_pylist() if os.path.exists(path) else []


def known_systems(out, systems):
    known = {row["prompt_version"]: row for row in read_prompt_versions(out)}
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
    pq.write_table(pa.Table.from_pylist(rows, schema=PROMPT_VERSIONS), os.path.join(out, PROMPT_VERSIONS_FILE))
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
                    help="export prompt versions that come without a system prompt, such as the engine's local files")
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
