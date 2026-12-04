import io
import json
import re
from collections import Counter, defaultdict
from datetime import date
from pathlib import Path

import pyarrow.parquet as pq
import pytest

import export
import hh
from conftest import GENERATED, REPRO, all_sources, jsonl, read, run_export, schema1, systems
from replay import kind
from rows import PROVIDER_FAILURES, SEP, hand_day, table_buy_in, when, word
from schema import ATTEMPTS, DAY_TABLES

DAYS = {"2026-10-09", "2026-11-02", "2026-11-03", "2026-12-02"}
VOCAB = {"fold", "check", "call", "bet", "raise", "all_in"}


def by(rows, key):
    return {r[key]: r for r in rows}


def test_every_file_of_every_day_and_the_row_counts(exported):
    out, hands, prompts = exported
    days = {p.name[4:] for p in out.glob("day=*")}
    assert days == DAYS
    assert (out / ".exported-days").read_text().split() == sorted(DAYS)
    assert len(read(out, "hands")) == len(hands)
    assert len(read(out, "seats")) == sum(len(h["seats"]) for h in hands)
    assert len(read(out, "decisions")) == sum(len(h["actions"]) for h in hands)
    assert len(read(out, "attempts")) == sum(len(a.get("attempts") or []) for h in hands if h["schema"] == 2 for a in h["actions"])
    for d in ("2026-10-09", "2026-11-02", "2026-11-03"):
        t = pq.read_table(out / f"day={d}" / "attempts.parquet")
        assert t.num_rows == 0 and t.schema.equals(ATTEMPTS)
    raw = [json.loads(line) for f in out.glob("day=*/hands.jsonl") for line in f.read_text().splitlines()]
    assert sorted(raw, key=lambda h: h["hand_id"]) == sorted(hands, key=lambda h: h["hand_id"])


def test_schema_2_decisions_round_trip(exported):
    out, hands, prompts = exported
    rows = by(read(out, "decisions"), "decision_id")
    texts = by(prompts, "prompt_id")
    seen = Counter()
    for h in (h for h in hands if h["schema"] == 2):
        for a in h["actions"]:
            r, p = rows[a["prompt_id"]], texts[a["prompt_id"]]
            atts = a["attempts"]
            assert r["hand_id"] == h["hand_id"] and r["decision_number"] == a["n"] and r["session_id"] == h["table_id"]
            assert r["decided_at"] == when(a["decided_at"])
            assert r["table_buy_in"] == h["config"]["starting_stack"]
            assert r["user_prompt"] == p["prompt"] and r["status"] == a["status"] and r["retried"] == a["retried"]
            assert r["model_served"] == (a.get("model") or None) and r["model_requested"] == (a.get("model_requested") or None
                                                                                         or next(s for s in h["seats"] if s["seat"] == a["seat"])["model_requested"])
            assert r["turn_latency_ms"] == a["latency_ms"] and r["to_call"] == a["to_call"]
            assert r["error"] == a["error"] and r["fallback_reason"] == a["fallback_reason"]
            if not atts:
                assert r["raw_reply"] is None and r["model_latency_ms"] is None and r["finish_reason"] is None
                continue
            final = atts[-1]
            want = word(a["parsed"]["action"], {kind(x["type"]) for x in a["legal_actions"]}) if a["parsed"] else None
            assert r["parsed_action"] == want, a["prompt_id"]
            seen["sized"] += want in ("bet", "raise")
            if want != "all_in":
                assert r["parsed_raise_to"] == (a["parsed"]["amount"] if want in ("bet", "raise") else None), a["prompt_id"]
            assert r["raw_reply"] == p["attempts"][-1]["raw"] == p["raw_reply"]
            assert r["reasoning_text"] == p["attempts"][-1]["reasoning"]
            assert r["model_latency_ms"] == final["latency_ms"] and r["generation_id"] == final["generation_id"]
            assert r["finish_reason"] == final["finish_reason"]
            for k in ("tokens_in", "tokens_out", "reasoning_tokens", "cached_tokens"):
                got = [x[k] for x in atts if x[k] is not None]
                assert r[k] == (sum(got) if got else None), k
            assert r["cost_usd"] == pytest.approx(sum(x["cost_usd"] for x in atts))
            if a["retried"]:
                seen["retried"] += 1
                assert r["rejected_reply"] == p["attempts"][0]["raw"] and r["rejection_reason"] == atts[0]["problem_code"]
                assert r["retry_prompt"] == p["retry_prompt"]
            else:
                assert r["rejected_reply"] is r["rejection_reason"] is r["retry_prompt"] is None
    assert seen["retried"] >= 2 and seen["sized"] >= 2, seen


def test_attempt_rows_round_trip(exported):
    out, hands, prompts = exported
    rows = {(a["decision_id"], a["attempt"]): a for a in read(out, "attempts")}
    texts = by(prompts, "prompt_id")
    checked = 0
    for h in (h for h in hands if h["schema"] == 2):
        for a in h["actions"]:
            for at in a["attempts"]:
                checked += 1
                r = rows[(a["prompt_id"], at["attempt"])]
                t = next(x for x in texts[a["prompt_id"]]["attempts"] if x["attempt"] == at["attempt"])
                assert r["raw_reply"] == t["raw"] and r["reasoning_text"] == t["reasoning"]
                for k in ("problem_code", "problem", "finish_reason", "generation_id", "tokens_in", "tokens_out",
                          "reasoning_tokens", "cached_tokens", "cost_usd", "latency_ms", "provider_retries", "timed_out", "error"):
                    assert r[k] == at[k], k
                assert r["model_served"] == at["model"] and r["upstream_provider"] == at["upstream_provider"]
                assert r["stated_action"] == word(at["stated_action"], {kind(x["type"]) for x in a["legal_actions"]})
    assert checked > 0


def test_schema_1_columns_it_cannot_fill_are_null(exported):
    out, hands, prompts = exported
    rows = by(read(out, "decisions"), "decision_id")
    texts = by(prompts, "prompt_id")
    seen = Counter()
    for h in (h for h in hands if h["schema"] == 1):
        for a in h["actions"]:
            r = rows[a["prompt_id"]]
            for k in ("decided_at", "model_requested", "reasoning_text", "rejection_reason", "fallback_reason",
                      "finish_reason", "model_latency_ms", "cached_tokens", "generation_id", "served_matches_requested"):
                assert r[k] is None, (a["prompt_id"], k)
            retried = a.get("retried") or False
            placeholder = a["status"] == "unparseable" or (a["status"] in PROVIDER_FAILURES and not retried)
            if placeholder:
                seen["placeholder"] += 1
                assert r["parsed_action"] is r["parsed_raise_to"] is r["parsed_reason"] is None, a["prompt_id"]
            else:
                assert r["parsed_action"] == word(a["parsed"]["action"], {kind(x["type"]) for x in a["legal_actions"]})
                assert r["parsed_reason"] == a["parsed"]["reason"]
            raw = texts[a["prompt_id"]]["raw_reply"]
            if retried:
                seen["retried"] += 1
                first, _, second = raw.partition(SEP)
                assert r["rejected_reply"] == first and r["raw_reply"] == (second or None)
            else:
                assert r["rejected_reply"] is None and r["raw_reply"] == (raw or None)
            assert r["turn_latency_ms"] == (None if a["status"] == "service_error" else a["latency_ms"])
            assert r["model_served"] == (a.get("model") or next(s for s in h["seats"] if s["seat"] == a["seat"]).get("model"))
    assert seen["placeholder"] > 10 and seen["retried"] > 10
    hand_rows = by(read(out, "hands"), "hand_id")
    for h in (h for h in hands if h["schema"] == 1):
        assert hand_rows[h["hand_id"]]["engine_commit"] is None and hand_rows[h["hand_id"]]["record_schema"] == 1
        assert hand_rows[h["hand_id"]]["table_buy_in"] is None
    assert hand_rows["tbl_5c4e2a7f91d03b68-000003"]["engine_commit"] == "0123abcd"


def test_schema_1_buy_in_comes_from_the_table_key():
    h = {"config": {"small_blind": 5, "big_blind": 10}, "table_key": "5-10-200bb"}
    assert table_buy_in(h) == 2000
    assert table_buy_in({**h, "table_key": None}) is None
    assert table_buy_in({**h, "config": {**h["config"], "starting_stack": 1000}}) == 1000


def test_parsed_and_played_vocabulary(exported):
    out, hands, _ = exported
    rows = read(out, "decisions")
    assert {r["parsed_action"] for r in rows} - {None} == VOCAB
    assert {r["played_action"] for r in rows} == {"fold", "check", "call", "bet", "raise"}
    assert {la["type"] for r in rows for la in r["legal_actions"]} == VOCAB
    for r in rows:
        if r["parsed_action"] in ("bet", "raise"):
            assert r["parsed_raise_to"] is not None or r["status"] != "ok", r["decision_id"]
        elif r["parsed_action"] != "all_in":
            assert r["parsed_raise_to"] is None, r["decision_id"]
        if r["status"] == "unparseable":
            assert r["parsed_action"] is None
        if r["status"] != "ok":
            assert r["played_action"] in ("fold", "check"), r["decision_id"]
    bet = by(rows, "decision_id")["tbl_5c4e2a7f91d03b68-000001-05"]
    legal = {la["type"]: la for la in bet["legal_actions"]}
    assert legal["check"] == {"type": "check", "amount": None, "min": None, "max": None}
    assert legal["bet"]["min"] == 10 and legal["bet"]["amount"] is None and legal["all_in"]["amount"] == 970


def test_nets_chips_and_returned_chips(exported):
    out, hands, _ = exported
    seats = read(out, "seats")
    decisions = read(out, "decisions")
    anomalous = {h["hand_id"] for h in read(out, "hands") if h["payout_anomaly"]}
    net = Counter()
    for s in seats:
        net[s["hand_id"]] += s["net"]
        assert s["won"] - s["contributed"] == s["net"] and s["won"] >= 0
        assert s["net_bb"] == pytest.approx(s["net"] / next(h["config"]["big_blind"] for h in hands if h["hand_id"] == s["hand_id"]))
    assert len(net) == len(hands) and not any(net.values())
    by_hand = {h["hand_id"]: h for h in hands}
    for s in seats:
        assert s["net"] == by_hand[s["hand_id"]]["result"]["net"].get(str(s["seat"]), 0)

    totals = defaultdict(dict)
    added = Counter()
    for s in seats:
        if s["blind_posted"]:
            totals[(s["hand_id"], "preflop")][s["seat"]] = s["blind_posted"]
    for d in decisions:
        totals[(d["hand_id"], d["street"])][d["seat"]] = d["street_total"]
        added[(d["hand_id"], d["seat"])] += d["chips_added"]
    returned = Counter()
    for (hid, _), street in totals.items():
        ranked = sorted(street.values(), reverse=True) + [0]
        if ranked[0] > ranked[1] and hid not in anomalous:
            seat = next(k for k, v in street.items() if v == ranked[0])
            returned[(hid, seat)] += ranked[0] - ranked[1]
    assert sum(returned.values()) > 0 and anomalous == {"tbl_a00000-000004"}
    for s in seats:
        k = (s["hand_id"], s["seat"])
        assert added[k] + s["blind_posted"] - returned[k] == s["contributed"], k


def test_hand_results_on_decisions_are_copied_from_seats(exported):
    out, _, _ = exported
    seats = {(s["hand_id"], s["seat"]): s for s in read(out, "seats")}
    for d in read(out, "decisions"):
        s = seats[(d["hand_id"], d["seat"])]
        assert d["hand_net_bb"] == s["net_bb"] and d["hand_all_in_ev_net_bb"] == s["all_in_ev_net_bb"]


def test_pot_and_pots(exported):
    out, hands, _ = exported
    rows = by(read(out, "hands"), "hand_id")
    split = rows["tbl_gen001-000002"]["pots"]
    assert split[0] == {"amount": 250, "eligible_seats": [3, 5, 1, 2], "winner_seats": [2, 3, 5, 1]}
    assert [p["winner_seats"] for p in split] == [[2, 3, 5, 1], [2, 5, 1], [2, 1]]
    seats = Counter()
    for s in read(out, "seats"):
        seats[s["hand_id"]] += s["contributed"]
    for hid, r in rows.items():
        assert r["pot"] == seats[hid]
        assert sum(p["amount"] for p in r["pots"]) == sum(p["amount"] for p in by_id(hands)[hid]["result"]["pots"])
        assert r["n_decisions"] == len(by_id(hands)[hid]["actions"]) and r["players_dealt"] == len(by_id(hands)[hid]["seats"])


def by_id(hands):
    return {h["hand_id"]: h for h in hands}


def test_prompt_versions(exported):
    out, hands, _ = exported
    rows = by(pq.read_table(out / "prompt_versions.parquet").to_pylist(), "prompt_version")
    v2 = rows["c8afdf7"]
    assert v2["system_prompt"].startswith("You are an expert") and v2["temperature"] == 0.7 and v2["retry_limit"] == 1
    assert (v2["first_day"], v2["last_day"], v2["hands"]) == ("2026-12-02", "2026-12-02", 3)
    assert rows["d7fd8ae"]["temperature"] is None and rows["d7fd8ae"]["hands"] == 40
    assert [json.loads(line) for line in (out / "prompt_versions.jsonl").read_text().splitlines()] == \
        pq.read_table(out / "prompt_versions.parquet").to_pylist()


ACTION = re.compile(r"^(?P<who>.+?): (?P<verb>folds|checks|calls|bets|raises|posts (?:small|big) blind)"
                    r"(?: (?P<a>\d+))?(?: to (?P<to>\d+))?(?P<allin> and is all-in)?$")
STREET = re.compile(r"^\*\*\* (FLOP|TURN|RIVER) \*\*\*")
SAID = re.compile(r'^(?P<who>.+?) said, "engine fallback: (?P<status>[a-z_]+)"$')


def parse_stars(text):
    hands = {}
    for block in text.strip().split("\n\n\n"):
        lines = block.splitlines()
        number = int(re.match(r"PokerStars Hand #(\d+):", lines[0]).group(1))
        street, total, actions = "preflop", Counter(), []
        for line in lines:
            if line.startswith("*** SUMMARY"):
                break
            if m := STREET.match(line):
                street, total = m.group(1).lower(), Counter()
                continue
            if m := re.match(r"^Uncalled bet \((\d+)\) returned to (.+)$", line):
                total[m.group(2)] -= int(m.group(1))
                continue
            if m := SAID.match(line):
                assert actions and actions[-1][1] == m["who"]
                actions[-1] = actions[-1][:6] + (m["status"],)
                continue
            m = ACTION.match(line)
            if not m:
                continue
            who, verb = m["who"], m["verb"].split()[0]
            before = total[who]
            if verb in ("calls", "posts"):
                total[who] += int(m["a"])
            elif verb == "bets":
                total[who] = int(m["a"])
            elif verb == "raises":
                total[who] = int(m["to"])
            if verb != "posts":
                actions.append((street, who, verb, total[who] - before, total[who], bool(m["allin"]), "ok"))
        hands[number] = actions
    return hands


VERB = {"fold": "folds", "check": "checks", "call": "calls", "bet": "bets", "raise": "raises"}


def test_pokerstars_matches_the_decisions_table(exported):
    out, hands, _ = exported
    parsed = {}
    for f in out.glob("day=*/pokerstars.txt"):
        parsed.update(parse_stars(f.read_text()))
    assert len(parsed) == len(hands)
    rows = defaultdict(list)
    for d in sorted(read(out, "decisions"), key=lambda d: (d["hand_id"], d["decision_number"])):
        rows[d["hand_id"]].append(d)
    fallbacks = 0
    for h in hands:
        got = parsed[hh.stars_hand_number(h)]
        assert len(got) == len(rows[h["hand_id"]]), h["hand_id"]
        for d, (street, who, verb, added, street_total, allin, status) in zip(rows[h["hand_id"]], got):
            assert (street, who, verb) == (d["street"], d["player"], VERB[d["played_action"]]), d["decision_id"]
            assert (added, street_total, allin) == (d["chips_added"], d["street_total"], d["is_all_in"]), d["decision_id"]
            assert status == d["status"], d["decision_id"]
            fallbacks += status != "ok"
    assert fallbacks > 10


def test_supabase_loader_pages_and_counts_voided_hands(monkeypatch):
    hs, ps = jsonl(GENERATED / "hands.jsonl"), jsonl(GENERATED / "prompts.jsonl")
    ps[0]["retry_prompt"] = "F"
    voided = [{"hand_id": "tbl_x-000007", "started_at": "2026-11-02T15:00:00Z"},
              {"hand_id": "tbl_x-000008", "started_at": "2026-11-02T16:00:00Z"}]
    tables = {"hands": [{"doc": h} for h in hs], "decision_prompts": ps, "hands_voided": voided,
              "system_prompts": [{"prompt_version": "d7fd8ae", "system_prompt": "S", "settings": {"temperature": 0.7}}]}
    calls = []

    def fake_get(base, key, path, params):
        calls.append((path, params))
        rows = tables[path]
        if path == "decision_prompts":
            wanted = set(params["hand_id"][4:-1].replace('"', "").split(","))
            rows = [p for p in rows if p["prompt_id"].rsplit("-", 1)[0] in wanted]
        cols = params["select"].split(",")
        return [{k: r.get(k) for k in cols} for r in rows[params["offset"]:params["offset"] + params["limit"]]]

    monkeypatch.setattr(export, "_get", fake_get)
    monkeypatch.setattr(export, "ROWS_PER_REQUEST", 7)
    hands, prompts, systems_rows, counts = export.load_supabase("https://x.supabase.co", "k", date(2026, 11, 3), back=2)
    assert len(hands) == len(hs) and len(prompts) == len(ps) and systems_rows[0]["settings"] == {"temperature": 0.7}
    assert {p["prompt_id"]: p for p in prompts}[ps[0]["prompt_id"]]["retry_prompt"] == "F"
    assert counts == {"2026-11-01": 0, "2026-11-02": 2, "2026-11-03": 0}
    first = calls[0][1]
    assert first["and"] == "(started_at.gte.2026-11-01T04:00:00+00:00,started_at.lt.2026-11-04T05:00:00+00:00)"
    assert "attempts" in next(p for path, p in calls if path == "decision_prompts")["select"]
    assert next(p for path, p in calls if path == "hands_voided")["and"] == first["and"]

    def no_voided(base, key, path, params):
        if path == "hands_voided":
            raise export.urllib.error.HTTPError("u", 401, "no", {}, None)
        return fake_get(base, key, path, params)

    monkeypatch.setattr(export, "_get", no_voided)
    assert export.load_supabase("https://x.supabase.co", "k", date(2026, 11, 3))[3] is None


def test_paged_survives_a_server_row_cap(monkeypatch):
    rows = list(range(25))
    monkeypatch.setattr(export, "_get", lambda b, k, path, p: rows[p["offset"]:p["offset"] + min(p["limit"], 4)])
    assert export._paged("b", "k", "t", {}, "id") == rows


def test_get_retries_a_dropped_connection_and_a_server_error_but_not_a_client_error(monkeypatch):
    calls = []

    def answer(*errors):
        def urlopen(req, timeout):
            calls.append(req.full_url)
            if len(calls) <= len(errors):
                raise errors[len(calls) - 1]
            return io.BytesIO(b'[{"hand_id": "h"}]')
        calls.clear()
        monkeypatch.setattr(export.urllib.request, "urlopen", urlopen)

    def http(code):
        return export.urllib.error.HTTPError("u", code, "x", {}, None)

    monkeypatch.setattr(export, "sleep", lambda seconds: None)
    answer(export.urllib.error.URLError("reset"))
    assert export._get("https://x.supabase.co", "k", "hands", {"limit": 1}) == [{"hand_id": "h"}]
    assert len(calls) == 2
    answer(http(404))
    with pytest.raises(export.urllib.error.HTTPError):
        export._get("https://x.supabase.co", "k", "hands", {"limit": 1})
    assert len(calls) == 1
    answer(http(503), TimeoutError(), http(502))
    with pytest.raises(export.urllib.error.HTTPError):
        export._get("https://x.supabase.co", "k", "hands", {"limit": 1})
    assert len(calls) == 3


def test_export_without_day_goes_one_day_at_a_time(monkeypatch, tmp_path, capsys):
    hs, ps = schema1()
    hs = [h for h in hs if h["hand_id"].startswith("tbl_gen")]
    first = min(hh.start_order(h) for h in hs)[0]
    loaded = []

    def fake_load(base, key, day, back):
        loaded.append((day, back))
        day_hands = [h for h in hs if hand_day(h) == day.isoformat()]
        ids = {h["hand_id"] for h in day_hands}
        return day_hands, [p for p in ps if p["prompt_id"].rsplit("-", 1)[0] in ids], systems(), {day.isoformat(): 1}

    monkeypatch.setenv("SUPABASE_URL", "https://x.supabase.co")
    monkeypatch.setenv("SUPABASE_SERVICE_KEY", "k")
    monkeypatch.setattr(export, "_get", lambda *a: [{"started_at": first.isoformat()}])
    monkeypatch.setattr(export, "load_supabase", fake_load)
    out = tmp_path / "out"
    export.main(["--out", str(out)])
    days = [d for d, _ in loaded]
    assert days[0] == first.astimezone(hh.ET).date() and len(days) > 1
    assert all(b == 0 for _, b in loaded) and days == sorted(set(days))
    assert days[-1] == export.datetime.now(hh.ET).date()
    assert (out / ".exported-days").read_text().split() == sorted({hand_day(h) for h in hs})
    assert (out / ".export-window").read_text().split() == [d.isoformat() for d in days]
    assert len(jsonl(out / "voided_per_day.jsonl")) == len(days)
    assert "hands," in capsys.readouterr().out


def test_a_re_export_removes_a_local_day_left_with_no_hands(tmp_path):
    hs, ps, sy = all_sources()
    out = tmp_path / "out"
    export.export(hs, ps, export.known_systems(str(out), sy), str(out))
    assert (out / "day=2026-11-03").exists()
    keep = [h for h in hs if hand_day(h) != "2026-11-03"]
    export.export(keep, ps, export.known_systems(str(out), sy), str(out), window=["2026-11-02", "2026-11-03"])
    assert not (out / "day=2026-11-03").exists() and (out / "day=2026-11-02").exists() and (out / "day=2026-12-02").exists()


def test_stars_hand_number_fits_64_bits_for_long_table_ids():
    short = {"table_id": "tbl_684679", "hand_number": 2}
    long = {"table_id": "tbl_ffffffffffffffff", "hand_number": 999_999}
    assert hh.stars_hand_number(short) == 0x684679 * 1_000_000 + 2
    assert 0 < hh.stars_hand_number(long) < 2**63


def test_engine_payout_hands_carry_a_note(exported, capsys):
    out, _, _ = exported
    text = (out / "day=2026-11-03" / "pokerstars.txt").read_text()
    assert "#note tbl_a00000-000004: engine payout" in text
    assert "P0 collected 23 from pot" in text and "returned to P2" not in text.split("000004")[1].split("PokerStars")[0]
    rows = by(read(out, "hands"), "hand_id")
    assert rows["tbl_a00000-000004"]["payout_anomaly"].startswith("engine payout: uncalled chips (2)")
    assert sum(r["payout_anomaly"] is not None for r in rows.values()) == 1
    hh.hands_to_text(jsonl(REPRO))
    assert "1 hand(s) carry a #note" in capsys.readouterr().err


def _at_table(hand, prompts, table_id, key, sb, bb):
    h = json.loads(json.dumps(hand))
    old = h["hand_id"]
    h["table_id"], h["table_key"] = table_id, key
    h["hand_id"] = f"{table_id}-{h['hand_number']:06d}"
    h["config"].update(small_blind=sb, big_blind=bb)
    for a in h["actions"]:
        a["prompt_id"] = h["hand_id"] + a["prompt_id"][len(old):]
    ps = [{**p, "prompt_id": h["hand_id"] + p["prompt_id"][len(old):]} for p in prompts if p["prompt_id"].startswith(old + "-")]
    return h, ps


def test_tables_dealing_at_once_stay_apart(tmp_path):
    src, prompts = jsonl(GENERATED / "hands.jsonl"), jsonl(GENERATED / "prompts.jsonl")
    a, pa_ = _at_table(src[11], prompts, "tbl_1111111111111111", "5-10-100bb", 5, 10)
    b, pb = _at_table(src[11], prompts, "tbl_2222222222222222", "5-10-200bb", 5, 10)
    old = {k: v for k, v in src[1].items() if k != "table_key"}
    old_prompts = [p for p in prompts if p["prompt_id"].startswith(old["hand_id"] + "-")]
    out = tmp_path / "out"
    export.export([a, b, old], pa_ + pb + old_prompts, export.known_systems(str(out), systems()), str(out))
    hands = read(out, "hands")
    assert sorted((h["hand_id"], h["table_key"], h["table_buy_in"]) for h in hands) == sorted(
        [(a["hand_id"], "5-10-100bb", 1000), (b["hand_id"], "5-10-200bb", 2000), (old["hand_id"], None, None)])
    for name in ("seats", "decisions"):
        assert {r["hand_id"]: r["table_key"] for r in read(out, name)} == {h["hand_id"]: h["table_key"] for h in hands}
    text = (out / f"day={hand_day(a)}" / "pokerstars.txt").read_text()
    numbers = re.findall(r"PokerStars Hand #(\d+):", text)
    assert len(numbers) == len(set(numbers)) == 3


def test_the_export_runs_twice_into_one_folder_and_gives_the_same_tables(tmp_path):
    hs, ps, sy = all_sources()
    out = run_export(tmp_path, hs, ps, sy)
    first = {n: read(out, n) for n in DAY_TABLES}
    run_export(tmp_path, hs, ps, sy, out=out)
    assert {n: read(out, n) for n in DAY_TABLES} == first
    assert Path(out / "prompt_versions.jsonl").read_text().count("\n") == 4
