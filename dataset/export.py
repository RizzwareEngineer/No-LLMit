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

A day is refused (exit code 2, nothing more written) when its records break a rule: see checks.py and
replay.py.
"""

import argparse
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
from typing import NamedTuple

import pyarrow as pa
import pyarrow.parquet as pq

import card
import folder
import hh
from checks import check
from rows import Refused, flatten, hand_day, when
from schema import DAY_TABLES, SETTINGS, fingerprint

ROWS_PER_REQUEST = 500
IDS_PER_URL = 50
GET_ATTEMPTS = 3


class Batch(NamedTuple):
    hands: list
    prompts: list
    systems: list
    voided: dict | None = None
    window: list = []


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


def load_supabase(base, key, day, back=0):
    start, end = (datetime.combine(d, time(), hh.ET).astimezone(timezone.utc).isoformat()
                  for d in (day - timedelta(days=back), day + timedelta(days=1)))
    window = {"and": f"(started_at.gte.{start},started_at.lt.{end})"}
    hands = [r["doc"] for r in _paged(base, key, "hands", {"select": "doc", **window}, "hand_id")]
    prompts = []
    for i in range(0, len(hands), IDS_PER_URL):
        ids = ",".join(f'"{h["hand_id"]}"' for h in hands[i:i + IDS_PER_URL])
        prompts += _paged(base, key, "decision_prompts",
                          {"select": "prompt_id,n,prompt,raw_reply,retry_prompt,attempts", "hand_id": f"in.({ids})"},
                          "prompt_id")
    systems = _paged(base, key, "system_prompts", {"select": "prompt_version,system_prompt,settings"}, "prompt_version")
    try:
        rows = _paged(base, key, "hands_voided", {"select": "hand_id,started_at", **window}, "hand_id")
    except urllib.error.HTTPError as e:
        print(f"voided hands not readable ({e.code}); the card will not count them", file=sys.stderr)
        return hands, prompts, systems, None
    voided = Counter(hand_day(r) for r in rows)
    return hands, prompts, systems, {d: voided[d] for d in window_days(day, back)}


def write_day(path, hands, tables, histories):
    path.mkdir(parents=True, exist_ok=True)
    (path / folder.RECORDS).write_text("".join(json.dumps(h, separators=(",", ":")) + "\n" for h in hands))
    for name, schema in DAY_TABLES.items():
        pq.write_table(pa.Table.from_pylist(tables[name], schema=schema), path / folder.table_file(name), compression="zstd")
    (path / folder.HISTORIES).write_text("".join(text + "\n\n\n" for text in histories))


def export(hands, prompts, systems, out, seen=None, allow_empty_system_prompt=False, window=()):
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
    flat = {}
    for day, day_hands in sorted(days.items()):
        day_hands.sort(key=hh.start_order)
        try:
            flat[day] = flatten(day_hands, prompts_by_day[day])
        except Refused as e:
            problems += [f"day {day}: {p}" for p in e.problems]
    if problems:
        raise Refused(problems)

    os.makedirs(out, exist_ok=True)
    for day in set(window) - set(days):
        shutil.rmtree(Path(out, folder.day_folder(day)), ignore_errors=True)
    for day, (tables, histories) in flat.items():
        write_day(Path(out, folder.day_folder(day)), days[day], tables, histories)
    return list(flat)


def known_systems(out, systems):
    known = {row["prompt_version"]: row for row in folder.read_prompt_versions(out)}
    for s in systems:
        old = known.get(s["prompt_version"], {})
        settings = s.get("settings") or {}
        known[s["prompt_version"]] = {
            "prompt_version": s["prompt_version"],
            "system_prompt": s.get("system_prompt") or old.get("system_prompt") or "",
            **{k: settings.get(k, old.get(k)) for k in SETTINGS},
        }
    return known


def prompt_version_rows(out, systems):
    known, days = known_systems(out, systems), defaultdict(list)
    for h in folder.read_table(out, "hands", ["day", "prompt_version"]):
        if h["prompt_version"] is not None:
            days[h["prompt_version"]].append(h["day"])
    return [{"prompt_version": v, "system_prompt": known.get(v, {}).get("system_prompt") or None,
             **{k: known.get(v, {}).get(k) for k in SETTINGS},
             "first_day": min(days[v], default=None), "last_day": max(days[v], default=None), "hands": len(days[v])}
            for v in sorted({*known, *days})]


def voided_rows(out, voided):
    known = {r["day"]: r["voided_hands"] for r in folder.read_voided(out)} | voided
    return [{"day": d, "voided_hands": n} for d, n in sorted(known.items())]


def from_files(paths):
    hands, prompts, *systems = map(folder.read_jsonl, paths)
    yield Batch(hands, prompts, systems[0] if systems else [])


def from_supabase(day, back):
    base, key = os.environ.get("SUPABASE_URL"), os.environ.get("SUPABASE_SERVICE_KEY")
    if not base or not key:
        sys.exit("Set SUPABASE_URL and SUPABASE_SERVICE_KEY, or pass --from-jsonl.")
    base = base.rstrip("/")
    today = datetime.now(hh.ET).date()
    if day:
        last = today - timedelta(days=1) if day == "yesterday" else date.fromisoformat(day)
        loads = [(last, back)]
    else:
        first = _get(base, key, "hands", {"select": "started_at", "order": "started_at", "limit": 1})
        start = when(first[0]["started_at"]).astimezone(hh.ET).date() if first else today
        loads = [(start + timedelta(days=i), 0) for i in range((today - start).days + 1)]
    for last, back in loads:
        yield Batch(*load_supabase(base, key, last, back), window_days(last, back))


def export_all(batches, out, allow_empty_system_prompt):
    seen, systems, voided, exported, window = set(), [], {}, set(), set()
    n_hands = n_prompts = 0
    for batch in batches:
        systems += batch.systems
        voided |= batch.voided or {}
        days = export(batch.hands, batch.prompts, known_systems(out, systems), out, seen, allow_empty_system_prompt, batch.window)
        exported.update(days)
        window.update(days, batch.window)
        n_hands += len(batch.hands)
        n_prompts += len(batch.prompts)
    folder.write_prompt_versions(out, prompt_version_rows(out, systems))
    folder.write_voided(out, voided_rows(out, voided))
    card.write_card(out, os.environ.get("HF_REPO"))
    folder.write_days(out, folder.EXPORTED, sorted(exported))
    folder.write_days(out, folder.WINDOW, sorted(window))
    print(f"{n_hands} hands, {n_prompts} prompts -> {out} ({', '.join(sorted(exported)) or 'no days'})")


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

    batches = from_files(args.from_jsonl) if args.from_jsonl else from_supabase(args.day, args.back)
    try:
        export_all(batches, args.out, args.allow_empty_system_prompt)
    except Refused as e:
        print(f"export refused: {len(e.problems)} problem(s); nothing more was written", file=sys.stderr)
        for p in e.problems:
            print(f"  {p}", file=sys.stderr)
        sys.exit(2)


if __name__ == "__main__":
    main()
