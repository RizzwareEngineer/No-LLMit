import io
import json
import re
import shutil
import sys
from collections import Counter, defaultdict
from datetime import date

import pyarrow.parquet as pq
import pytest

import export
import folder
import hh
from conftest import all_sources, jsonl, mock, read, run_export, saved_record, scripted, systems
from replay import kind, replay
from rows import hand_day, when, word
from schema import DAY_TABLES
from upload import PULLED

SCRIPTED_DAYS = {"2026-12-01", "2026-12-02", "2026-12-03"}
VOCAB = {"fold", "check", "call", "bet", "raise", "all_in"}


def by(rows, key):
    return {r[key]: r for r in rows}


def test_every_file_of_every_day_and_the_row_counts(exported):
    out, hands, prompts = exported
    days = {p.name[4:] for p in out.glob("day=*")}
    assert days == SCRIPTED_DAYS | {hand_day(h) for h in hands}
    assert (out / ".exported-days").read_text().split() == sorted(days)
    assert len(read(out, "hands")) == len(hands)
    assert len(read(out, "seats")) == sum(len(h["seats"]) for h in hands)
    assert len(read(out, "decisions")) == sum(len(h["actions"]) for h in hands)
    assert len(read(out, "attempts")) == sum(len(a["attempts"]) for h in hands for a in h["actions"])
    raw = [json.loads(line) for f in out.glob("day=*/hands.jsonl") for line in f.read_text().splitlines()]
    assert sorted(raw, key=lambda h: h["hand_id"]) == sorted(hands, key=lambda h: h["hand_id"])


def test_every_hand_is_replayed_once_and_rendered_once(tmp_path):
    hands, prompts, system_rows = all_sources()
    watched, calls = {replay.__code__: "replay", hh.render.__code__: "render"}, Counter()

    def count(frame, event, _):
        if event == "call" and frame.f_code in watched:
            hand = frame.f_locals[frame.f_code.co_varnames[0]]
            calls[watched[frame.f_code], hand["hand_id"]] += 1

    sys.setprofile(count)
    try:
        run_export(tmp_path, hands, prompts, system_rows)
    finally:
        sys.setprofile(None)
    assert calls == {(step, h["hand_id"]): 1 for step in ("replay", "render") for h in hands}


def test_decisions_round_trip(exported):
    out, hands, prompts = exported
    rows = by(read(out, "decisions"), "decision_id")
    texts = by(prompts, "prompt_id")
    seen = Counter()
    for h in hands:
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
            assert r["raw_reply"] == p["attempts"][-1]["raw"] == (p["raw_reply"] or None)
            assert r["reasoning_text"] == p["attempts"][-1]["reasoning"]
            assert r["model_latency_ms"] == final["latency_ms"] and r["generation_id"] == final["generation_id"]
            assert r["finish_reason"] == final["finish_reason"]
            for k in ("tokens_in", "tokens_out", "reasoning_tokens", "cached_tokens"):
                got = [x[k] for x in atts if x[k] is not None]
                assert r[k] == (sum(got) if got else None), k
            costs = [x["cost_usd"] for x in atts if x["cost_usd"] is not None]
            assert r["cost_usd"] == (pytest.approx(sum(costs)) if costs else None)
            seen["cost partly unknown"] += 0 < len(costs) < len(atts)
            if a["retried"]:
                seen["retried"] += 1
                assert r["rejected_reply"] == p["attempts"][0]["raw"] and r["rejection_reason"] == atts[0]["problem_code"]
                assert r["retry_prompt"] == p["retry_prompt"]
            else:
                assert r["rejected_reply"] is r["rejection_reason"] is r["retry_prompt"] is None
    assert seen["retried"] == 3 and seen["sized"] >= 2 and seen["cost partly unknown"] == 1, seen


def test_attempt_rows_round_trip(exported):
    out, hands, prompts = exported
    rows = {(a["decision_id"], a["attempt"]): a for a in read(out, "attempts")}
    texts = by(prompts, "prompt_id")
    checked = 0
    for h in hands:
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


def test_an_attempt_keeps_its_provider_retries_and_its_timed_out_flag_as_two_separate_facts(tmp_path):
    hands, prompts, system_rows = scripted()
    retried, timed_out = hands[0]["actions"][0], hands[0]["actions"][1]
    retried["attempts"][0].update(provider_retries=2, timed_out=False)
    timed_out["attempts"][1].update(provider_retries=0, timed_out=True)
    out = tmp_path / "out"
    export.export(hands, prompts, export.known_systems(str(out), system_rows), str(out))
    rows = {(a["decision_id"], a["attempt"]): (a["provider_retries"], a["timed_out"]) for a in read(out, "attempts")}
    assert rows.pop((retried["prompt_id"], 1)) == (2, False)
    assert rows.pop((timed_out["prompt_id"], 2)) == (0, True)
    assert rows.pop((hands[3]["actions"][2]["prompt_id"], 1)) == (0, True)
    assert rows and set(rows.values()) == {(0, False)}


def test_a_service_error_leaves_the_reply_the_move_and_the_tokens_unknown_not_zero(tmp_path):
    saved = saved_record("won_by_folds_after_a_service_error")
    failed = next(a for a in saved["p_hand"]["actions"] if a["status"] == "service_error")
    assert failed["attempts"] == [] and not {"model", "prompt_version"} & set(failed)
    out = tmp_path / "out"
    export.export([saved["p_hand"]], saved["p_prompts"], export.known_systems(str(out), systems()), str(out))
    r = by(read(out, "decisions"), "decision_id")[failed["prompt_id"]]
    for k in ("raw_reply", "reasoning_text", "rejected_reply", "rejection_reason", "retry_prompt", "parsed_action",
              "parsed_raise_to", "parsed_reason", "finish_reason", "generation_id", "model_served", "upstream_provider",
              "served_matches_requested", "tokens_in", "tokens_out", "reasoning_tokens", "cached_tokens", "cost_usd",
              "turn_latency_ms", "model_latency_ms"):
        assert r[k] is None, k
    assert r["error"] and r["fallback_reason"] and r["amount_adjusted"] is False and r["retried"] is False
    assert r["prompt_version"] == saved["p_hand"]["config"]["prompt_version"]
    assert not [x for x in read(out, "attempts") if x["decision_id"] == failed["prompt_id"]]


@pytest.mark.parametrize("code", ["timeout", "api_error"])
def test_a_hand_is_exported_when_the_second_call_brought_no_answer_and_the_first_reply_was_illegal(tmp_path, code):
    saved = saved_record("a_second_try_and_an_unreadable_reply")
    a, p = saved["p_hand"]["actions"][2], saved["p_prompts"][2]
    move = {"action": "CHECK", "amount": 0, "reason": "free card"}
    a.update(status="illegal", parsed=move, error="no answer")
    first, second = a["attempts"]
    first.update(parsed=move, stated_action="CHECK", problem_code="check_facing_bet", problem="there is a bet to call")
    second.update(problem_code=code, problem="no answer", error="no answer", timed_out=code == "timeout")
    p["attempts"][1].update(raw=None, reasoning=None)
    out = tmp_path / "out"
    export.export([saved["p_hand"]], saved["p_prompts"], export.known_systems(str(out), systems()), str(out))
    r = by(read(out, "decisions"), "decision_id")[a["prompt_id"]]
    assert (r["status"], r["parsed_action"], r["raw_reply"], r["played_action"]) == ("illegal", None, None, "fold")
    assert (r["rejected_reply"], r["rejection_reason"]) == (p["attempts"][0]["raw"], "check_facing_bet")
    read_first, read_second = [x for x in read(out, "attempts") if x["decision_id"] == a["prompt_id"]]
    assert (read_first["parsed_action"], read_second["parsed_action"], read_second["problem_code"]) == ("check", None, code)


def test_a_call_that_never_named_a_model_or_a_host_leaves_both_unknown(tmp_path):
    saved = saved_record("won_by_folds_after_a_service_error")
    h = saved["p_hand"]
    a = next(a for a in h["actions"] if a["attempts"])
    a.pop("model", None)
    for at in a["attempts"]:
        at.update(model=None, upstream_provider=None)
    out = tmp_path / "out"
    export.export([h], saved["p_prompts"], export.known_systems(str(out), systems()), str(out))
    r = by(read(out, "decisions"), "decision_id")[a["prompt_id"]]
    assert r["model_served"] is r["upstream_provider"] is r["served_matches_requested"] is None
    assert r["raw_reply"] and r["model_requested"] == a["model_requested"]
    called = [x for x in read(out, "attempts") if x["decision_id"] == a["prompt_id"]]
    assert called and all(x["model_served"] is x["upstream_provider"] is None for x in called)


def test_a_decision_with_two_calls_sums_what_is_known_and_keeps_the_last_named_host(tmp_path):
    saved = saved_record("a_second_try_and_an_unreadable_reply")
    h = saved["p_hand"]
    first_named, both_named = h["actions"][2], h["actions"][1]
    assert [at["cost_usd"] for at in first_named["attempts"]] == [0.00011, None]
    first_named["attempts"][0]["upstream_provider"], first_named["attempts"][1]["upstream_provider"] = "host-1", None
    both_named["attempts"][0]["upstream_provider"], both_named["attempts"][1]["upstream_provider"] = "host-1", "host-2"
    out = tmp_path / "out"
    export.export([h], saved["p_prompts"], export.known_systems(str(out), systems()), str(out))
    rows = by(read(out, "decisions"), "decision_id")
    columns = ("tokens_in", "tokens_out", "reasoning_tokens", "cached_tokens", "cost_usd", "upstream_provider")
    assert [rows[first_named["prompt_id"]][k] for k in columns] == [480 + 560, 120 + 140, 60 + 70, 256, 0.00011, "host-1"]
    assert [rows[both_named["prompt_id"]][k] for k in columns] == [460 + 540, 115 + 135, 57 + 67, 256, 0.00022, "host-2"]


def test_a_hand_without_a_decision_because_the_blinds_put_everybody_all_in(tmp_path):
    h = json.loads(json.dumps(HEADS_UP))
    h["actions"] = []
    for seat, stack in zip(h["seats"], (10, 5), strict=True):
        seat["stack_start"] = stack
        del seat["model"]
    h["result"].update(net={"0": 5, "1": -5}, uncalled=[{"seat": 0, "amount": 5}],
                       pots=[{"amount": 10, "eligible_seats": [1, 0], "winner_seats": [0]}])
    h["aiev"] = {"0": 5, "1": -5}
    out = tmp_path / "out"
    export.export([h], [], export.known_systems(str(out), systems()), str(out))
    row = read(out, "hands")[0]
    assert (row["n_decisions"], row["prompt_version"], row["engine_commit"], row["pot"], row["showdown"]) == (0, "v1", None, 10, True)
    assert [(s["contributed"], s["won"], s["net"], s["model_served"], s["model_requested"]) for s in read(out, "seats")] == [
        (5, 10, 5, None, None), (5, 0, -5, None, None)]
    for name in ("decisions", "attempts"):
        table = pq.read_table(out / f"day={hand_day(h)}" / f"{name}.parquet")
        assert table.num_rows == 0 and table.schema.equals(DAY_TABLES[name])
    text = (out / f"day={hand_day(h)}" / "pokerstars.txt").read_text()
    assert "Uncalled bet (5) returned to Ada" in text and "Ada collected 10 from pot" in text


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
    net = Counter()
    for s in seats:
        net[s["hand_id"]] += s["net"]
        assert s["won"] - s["contributed"] == s["net"] and s["won"] >= 0
        assert s["net_bb"] == pytest.approx(s["net"] / next(h["config"]["big_blind"] for h in hands if h["hand_id"] == s["hand_id"]))
    assert len(net) == len(hands) and not any(net.values())
    by_hand = {h["hand_id"]: h for h in hands}
    for s in seats:
        assert s["net"] == by_hand[s["hand_id"]]["result"]["net"][str(s["seat"])]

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
        if ranked[0] > ranked[1]:
            seat = next(k for k, v in street.items() if v == ranked[0])
            returned[(hid, seat)] += ranked[0] - ranked[1]
    assert returned == {(h["hand_id"], u["seat"]): u["amount"] for h in hands for u in h["result"]["uncalled"]}
    assert returned[("tbl_5c4e2a7f91d03b68-000005", 4)] == 120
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
    assert rows["tbl_5c4e2a7f91d03b68-000004"]["pots"] == [
        {"amount": 16, "eligible_seats": [2, 0, 3], "winner_seats": [2]},
        {"amount": 13, "eligible_seats": [0, 3], "winner_seats": [3, 0]}]
    assert {s["seat"]: (s["won"], s["net"]) for s in read(out, "seats") if s["hand_id"] == "tbl_5c4e2a7f91d03b68-000004"} == {
        0: (6, -4), 1: (0, -5), 2: (16, 12), 3: (7, -3)}
    seats = Counter()
    for s in read(out, "seats"):
        seats[s["hand_id"]] += s["contributed"]
    for hid, r in rows.items():
        assert r["pot"] == seats[hid]
        assert r["pot"] == sum(p["amount"] for p in r["pots"]) == sum(p["amount"] for p in by_id(hands)[hid]["result"]["pots"])
        assert r["engine_commit"] == by_id(hands)[hid]["config"]["engine_commit"]
        assert r["n_decisions"] == len(by_id(hands)[hid]["actions"]) and r["players_dealt"] == len(by_id(hands)[hid]["seats"])


def by_id(hands):
    return {h["hand_id"]: h for h in hands}


def test_prompt_versions(exported):
    out, hands, _ = exported
    rows = by(pq.read_table(out / "prompt_versions.parquet").to_pylist(), "prompt_version")
    v2 = rows["c8afdf7"]
    assert v2["system_prompt"].startswith("You are an expert") and v2["temperature"] == 0.7 and v2["retry_limit"] == 1
    assert (v2["first_day"], v2["last_day"], v2["hands"]) == ("2026-12-01", "2026-12-03", 5)
    mocked = mock()[0]
    version = rows[mocked[0]["config"]["prompt_version"]]
    assert version["temperature"] is None and version["hands"] == len(mocked)


def test_older_prompt_versions_and_voided_counts_survive_a_pull_and_the_next_export(tmp_path, exported):
    published, _, _ = exported
    out = tmp_path / "out"
    for f in {f for pattern in PULLED for f in published.glob(pattern)}:
        (out / f.relative_to(published)).parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(f, out / f.relative_to(published))
    voided = '{"day": "2026-11-02", "voided_hands": 3}\n'
    assert (out / "voided_per_day.jsonl").exists()
    (out / "voided_per_day.jsonl").write_text(voided)
    before = by(folder.read_prompt_versions(published), "prompt_version")
    new = {"prompt_version": "new", "system_prompt": "S", "settings": {"temperature": 0.3}}
    hand = {**HEADS_UP, "config": {**HEADS_UP["config"], "prompt_version": "new"}}
    hand["actions"] = [{**a, "prompt_version": "new"} for a in hand["actions"]]
    run_export(tmp_path, [hand], HEADS_UP_PROMPTS, [new, {"prompt_version": "c8afdf7", "system_prompt": None, "settings": None}], out=out)
    after = by(folder.read_prompt_versions(out), "prompt_version")
    assert (after["new"]["system_prompt"], after["new"]["temperature"], after["new"]["hands"]) == ("S", 0.3, 1)
    assert before["c8afdf7"]["max_tokens"] == 1536
    assert {v: after[v] for v in before} == before
    assert (out / "voided_per_day.jsonl").read_text() == voided
    assert all(v in (out / "README.md").read_text() for v in after)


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
    assert fallbacks == 4


def test_supabase_loader_pages_and_counts_voided_hands(monkeypatch):
    hs, ps = mock()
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
    hs, ps, _ = scripted()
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
    assert (out / "day=2026-12-01").exists()
    keep = [h for h in hs if hand_day(h) != "2026-12-01"]
    export.export(keep, ps, export.known_systems(str(out), sy), str(out), window=["2026-12-01", "2026-12-02"])
    assert not (out / "day=2026-12-01").exists() and (out / "day=2026-12-02").exists() and (out / "day=2026-12-03").exists()


def test_stars_hand_number_fits_64_bits_for_long_table_ids():
    short = {"table_id": "tbl_684679", "hand_number": 2}
    long = {"table_id": "tbl_ffffffffffffffff", "hand_number": 999_999}
    assert hh.stars_hand_number(short) == 0x684679 * 1_000_000 + 2
    assert 0 < hh.stars_hand_number(long) < 2**63


def _at_table(hand, prompts, table_id, key, buy_in):
    h = json.loads(json.dumps(hand))
    old = h["hand_id"]
    h["table_id"], h["table_key"] = table_id, key
    h["hand_id"] = f"{table_id}-{h['hand_number']:06d}"
    h["config"]["starting_stack"] = buy_in
    for a in h["actions"]:
        a["prompt_id"] = h["hand_id"] + a["prompt_id"][len(old):]
    ps = [{**p, "prompt_id": h["hand_id"] + p["prompt_id"][len(old):]} for p in prompts if p["prompt_id"].startswith(old + "-")]
    return h, ps


def test_tables_dealing_at_once_stay_apart(tmp_path):
    src, prompts = mock()
    a, pa_ = _at_table(src[11], prompts, "tbl_1111111111111111", "5-10-100bb", 1000)
    b, pb = _at_table(src[11], prompts, "tbl_2222222222222222", "5-10-200bb", 2000)
    c = src[1]
    pc = [p for p in prompts if p["prompt_id"].startswith(c["hand_id"] + "-")]
    out = tmp_path / "out"
    export.export([a, b, c], pa_ + pb + pc, export.known_systems(str(out), systems()), str(out))
    hands = read(out, "hands")
    assert sorted((h["hand_id"], h["table_key"], h["table_buy_in"]) for h in hands) == sorted(
        [(a["hand_id"], "5-10-100bb", 1000), (b["hand_id"], "5-10-200bb", 2000), (c["hand_id"], "5-10-200bb", 2000)])
    for name in ("seats", "decisions"):
        assert {r["hand_id"]: r["table_key"] for r in read(out, name)} == {h["hand_id"]: h["table_key"] for h in hands}
    text = (out / f"day={hand_day(a)}" / "pokerstars.txt").read_text()
    numbers = re.findall(r"PokerStars Hand #(\d+):", text)
    assert len(numbers) == len(set(numbers)) == 3


def test_the_export_runs_twice_into_one_folder_and_gives_the_same_tables_in_the_order_the_hands_started(tmp_path):
    hs, ps, sy = all_sources()
    out = run_export(tmp_path, hs, ps, sy)
    first = {n: read(out, n) for n in DAY_TABLES}
    assert [h["hand_id"] for h in first["hands"]] == [h["hand_id"] for h in sorted(hs, key=hh.start_order)]
    run_export(tmp_path, hs[::-1], ps, sy, out=out)
    assert {n: read(out, n) for n in DAY_TABLES} == first
    assert len(folder.read_prompt_versions(out)) == 3


HEADS_UP = {
    'schema': 4,
    'hand_id': 'tbl_b00000-000002',
    'table_id': 'tbl_b00000',
    'table_key': '5-10-200bb',
    'hand_number': 2,
    'started_at': '2026-12-04T17:48:57.850309111Z',
    'ended_at': '2026-12-04T17:48:57.850400211Z',
    'config': {'small_blind': 5, 'big_blind': 10, 'starting_stack': 2000, 'provider': 'test', 'prompt_version': 'v1', 'memory': 'none', 'engine_commit': ''},
    'button_seat': 1,
    'seats': [{'seat': 0, 'name': 'Ada', 'model': 'model-Ada', 'model_requested': None, 'position': 'BB', 'stack_start': 2000, 'hole_cards': ['6h', '7d']},
              {'seat': 1, 'name': 'Bo', 'model': 'model-Bo', 'model_requested': None, 'position': 'BTN', 'stack_start': 2000, 'hole_cards': ['Qh', '9d']}],
    'blinds': [{'seat': 0, 'amount': 10}, {'seat': 1, 'amount': 5}],
    'deck': ['6h', 'Qh', '7d', '9d', 'Kh', 'Td', 'As', 'Ac', '4d', '7c', '2d', '4c', '3s', '5s', '9c', '2s', '5d', 'Ks', '2h', '4h', 'Ts', 'Jc', '6s', '8d', '6d', '5c']
        + ['5h', 'Ah', '9h', 'Kd', '8c', '8h', 'Js', '4s', '7h', 'Th', 'Tc', 'Jh', '8s', '9s', '3d', 'Ad', '3h', '2c', '7s', 'Jd', '6c', '3c', 'Kc', 'Qd', 'Qs', 'Qc'],
    'board': ['Td', 'As', 'Ac', '7c', '4c'],
    'actions': [
        {'n': 1, 'street': 'preflop', 'seat': 1, 'player': 'Bo', 'pot_before': 15, 'to_call': 5, 'stack_before': 1995,
         'legal_actions': [{'type': 'FOLD'}, {'type': 'CALL', 'amount': 5}, {'type': 'RAISE', 'min': 20, 'max': 2000}, {'type': 'ALL-IN', 'amount': 2000}],
         'prompt_id': 'tbl_b00000-000002-01', 'parsed': {'action': 'RAISE', 'amount': 30, 'reason': 'because'}, 'status': 'ok', 'retried': False,
         'applied': {'type': 'RAISE', 'amount': 30}, 'latency_ms': 0, 'prompt_version': 'v1',
         'model': 'model-Bo', 'decided_at': '2026-12-04T17:48:57.850335211Z', 'model_requested': None, 'error': None, 'fallback_reason': None,
         'attempts': []},
        {'n': 2, 'street': 'preflop', 'seat': 0, 'player': 'Ada', 'pot_before': 40, 'to_call': 20, 'stack_before': 1990,
         'legal_actions': [{'type': 'FOLD'}, {'type': 'CALL', 'amount': 20}, {'type': 'RAISE', 'min': 50, 'max': 2000}, {'type': 'ALL-IN', 'amount': 2000}],
         'prompt_id': 'tbl_b00000-000002-02', 'parsed': {'action': 'CALL', 'amount': 0, 'reason': 'because'}, 'status': 'ok', 'retried': False,
         'applied': {'type': 'CALL', 'amount': 20}, 'latency_ms': 0, 'prompt_version': 'v1',
         'model': 'model-Ada', 'decided_at': '2026-12-04T17:48:57.850339802Z', 'model_requested': None, 'error': None, 'fallback_reason': None,
         'attempts': []},
        {'n': 3, 'street': 'flop', 'seat': 0, 'player': 'Ada', 'pot_before': 60, 'to_call': 0, 'stack_before': 1970,
         'legal_actions': [{'type': 'FOLD'}, {'type': 'CHECK'}, {'type': 'BET', 'min': 10, 'max': 1970}, {'type': 'ALL-IN', 'amount': 1970}],
         'prompt_id': 'tbl_b00000-000002-03', 'parsed': {'action': 'CHECK', 'amount': 0, 'reason': 'because'}, 'status': 'ok', 'retried': False,
         'applied': {'type': 'CHECK'}, 'latency_ms': 0, 'prompt_version': 'v1',
         'model': 'model-Ada', 'decided_at': '2026-12-04T17:48:57.850346111Z', 'model_requested': None, 'error': None, 'fallback_reason': None,
         'attempts': []},
        {'n': 4, 'street': 'flop', 'seat': 1, 'player': 'Bo', 'pot_before': 60, 'to_call': 0, 'stack_before': 1970,
         'legal_actions': [{'type': 'FOLD'}, {'type': 'CHECK'}, {'type': 'BET', 'min': 10, 'max': 1970}, {'type': 'ALL-IN', 'amount': 1970}],
         'prompt_id': 'tbl_b00000-000002-04', 'parsed': {'action': 'RAISE', 'amount': 40, 'reason': 'because'}, 'status': 'ok', 'retried': False,
         'applied': {'type': 'BET', 'amount': 40}, 'latency_ms': 0, 'prompt_version': 'v1',
         'model': 'model-Bo', 'decided_at': '2026-12-04T17:48:57.850375887Z', 'model_requested': None, 'error': None, 'fallback_reason': None,
         'attempts': []},
        {'n': 5, 'street': 'flop', 'seat': 0, 'player': 'Ada', 'pot_before': 100, 'to_call': 40, 'stack_before': 1970,
         'legal_actions': [{'type': 'FOLD'}, {'type': 'CALL', 'amount': 40}, {'type': 'RAISE', 'min': 80, 'max': 1970}, {'type': 'ALL-IN', 'amount': 1970}],
         'prompt_id': 'tbl_b00000-000002-05', 'parsed': {'action': 'CALL', 'amount': 0, 'reason': 'because'}, 'status': 'ok', 'retried': False,
         'applied': {'type': 'CALL', 'amount': 40}, 'latency_ms': 0, 'prompt_version': 'v1',
         'model': 'model-Ada', 'decided_at': '2026-12-04T17:48:57.850378222Z', 'model_requested': None, 'error': None, 'fallback_reason': None,
         'attempts': []},
        {'n': 6, 'street': 'turn', 'seat': 0, 'player': 'Ada', 'pot_before': 140, 'to_call': 0, 'stack_before': 1930,
         'legal_actions': [{'type': 'FOLD'}, {'type': 'CHECK'}, {'type': 'BET', 'min': 10, 'max': 1930}, {'type': 'ALL-IN', 'amount': 1930}],
         'prompt_id': 'tbl_b00000-000002-06', 'parsed': {'action': 'CHECK', 'amount': 0, 'reason': 'because'}, 'status': 'ok', 'retried': False,
         'applied': {'type': 'CHECK'}, 'latency_ms': 0, 'prompt_version': 'v1',
         'model': 'model-Ada', 'decided_at': '2026-12-04T17:48:57.850383896Z', 'model_requested': None, 'error': None, 'fallback_reason': None,
         'attempts': []},
        {'n': 7, 'street': 'turn', 'seat': 1, 'player': 'Bo', 'pot_before': 140, 'to_call': 0, 'stack_before': 1930,
         'legal_actions': [{'type': 'FOLD'}, {'type': 'CHECK'}, {'type': 'BET', 'min': 10, 'max': 1930}, {'type': 'ALL-IN', 'amount': 1930}],
         'prompt_id': 'tbl_b00000-000002-07', 'parsed': {'action': 'CHECK', 'amount': 0, 'reason': 'because'}, 'status': 'ok', 'retried': False,
         'applied': {'type': 'CHECK'}, 'latency_ms': 0, 'prompt_version': 'v1',
         'model': 'model-Bo', 'decided_at': '2026-12-04T17:48:57.850385484Z', 'model_requested': None, 'error': None, 'fallback_reason': None,
         'attempts': []},
        {'n': 8, 'street': 'river', 'seat': 0, 'player': 'Ada', 'pot_before': 140, 'to_call': 0, 'stack_before': 1930,
         'legal_actions': [{'type': 'FOLD'}, {'type': 'CHECK'}, {'type': 'BET', 'min': 10, 'max': 1930}, {'type': 'ALL-IN', 'amount': 1930}],
         'prompt_id': 'tbl_b00000-000002-08', 'parsed': {'action': 'CHECK', 'amount': 0, 'reason': 'because'}, 'status': 'ok', 'retried': False,
         'applied': {'type': 'CHECK'}, 'latency_ms': 0, 'prompt_version': 'v1',
         'model': 'model-Ada', 'decided_at': '2026-12-04T17:48:57.850386807Z', 'model_requested': None, 'error': None, 'fallback_reason': None,
         'attempts': []},
        {'n': 9, 'street': 'river', 'seat': 1, 'player': 'Bo', 'pot_before': 140, 'to_call': 0, 'stack_before': 1930,
         'legal_actions': [{'type': 'FOLD'}, {'type': 'CHECK'}, {'type': 'BET', 'min': 10, 'max': 1930}, {'type': 'ALL-IN', 'amount': 1930}],
         'prompt_id': 'tbl_b00000-000002-09', 'parsed': {'action': 'CHECK', 'amount': 0, 'reason': 'because'}, 'status': 'ok', 'retried': False,
         'applied': {'type': 'CHECK'}, 'latency_ms': 0, 'prompt_version': 'v1',
         'model': 'model-Bo', 'decided_at': '2026-12-04T17:48:57.850388051Z', 'model_requested': None, 'error': None, 'fallback_reason': None,
         'attempts': []},
    ],
    'result': {'pots': [{'amount': 140, 'eligible_seats': [0, 1], 'winner_seats': [0]}], 'uncalled': [], 'showdown': [{'seat': 0, 'hole_cards': ['6h', '7d'], 'hand': 'Two Pair, Aces and 7s'},
              {'seat': 1, 'hole_cards': ['Qh', '9d'], 'hand': 'Pair of Aces'}], 'net': {'0': 70, '1': -70}},
    'aiev': {'0': 70, '1': -70},
}
HEADS_UP_PROMPTS = [
    {'prompt_id': 'tbl_b00000-000002-01', 'n': 1, 'prompt': 'You are Player 2 (BTN).\n\nLegal actions:\n- FOLD', 'raw_reply': 'ACTION: RAISE',
     'attempts': []},
    {'prompt_id': 'tbl_b00000-000002-02', 'n': 2, 'prompt': 'You are Player 1 (BB).\n\nLegal actions:\n- FOLD', 'raw_reply': 'ACTION: CALL',
     'attempts': []},
    {'prompt_id': 'tbl_b00000-000002-03', 'n': 3, 'prompt': 'You are Player 1 (BB).\n\nLegal actions:\n- FOLD', 'raw_reply': 'ACTION: CHECK',
     'attempts': []},
    {'prompt_id': 'tbl_b00000-000002-04', 'n': 4, 'prompt': 'You are Player 2 (BTN).\n\nLegal actions:\n- FOLD', 'raw_reply': 'ACTION: RAISE',
     'attempts': []},
    {'prompt_id': 'tbl_b00000-000002-05', 'n': 5, 'prompt': 'You are Player 1 (BB).\n\nLegal actions:\n- FOLD', 'raw_reply': 'ACTION: CALL',
     'attempts': []},
    {'prompt_id': 'tbl_b00000-000002-06', 'n': 6, 'prompt': 'You are Player 1 (BB).\n\nLegal actions:\n- FOLD', 'raw_reply': 'ACTION: CHECK',
     'attempts': []},
    {'prompt_id': 'tbl_b00000-000002-07', 'n': 7, 'prompt': 'You are Player 2 (BTN).\n\nLegal actions:\n- FOLD', 'raw_reply': 'ACTION: CHECK',
     'attempts': []},
    {'prompt_id': 'tbl_b00000-000002-08', 'n': 8, 'prompt': 'You are Player 1 (BB).\n\nLegal actions:\n- FOLD', 'raw_reply': 'ACTION: CHECK',
     'attempts': []},
    {'prompt_id': 'tbl_b00000-000002-09', 'n': 9, 'prompt': 'You are Player 2 (BTN).\n\nLegal actions:\n- FOLD', 'raw_reply': 'ACTION: CHECK',
     'attempts': []},
]


def test_heads_up_button_posts_the_small_blind(tmp_path):
    out = tmp_path / "out"
    export.export([HEADS_UP], HEADS_UP_PROMPTS, export.known_systems(str(out), systems()), str(out))
    text = (out / f"day={hand_day(HEADS_UP)}" / "pokerstars.txt").read_text()
    lines = text.splitlines()
    assert [line for line in lines if ": posts " in line] == ["Bo: posts small blind 5", "Ada: posts big blind 10"]
    summary = lines[lines.index("*** SUMMARY ***"):]
    assert "(button) (small blind)" in next(line for line in summary if line.startswith("Seat 2: Bo "))
    assert "(big blind)" in next(line for line in summary if line.startswith("Seat 1: Ada "))
    got = parse_stars(text)[hh.stars_hand_number(HEADS_UP)]
    rows = sorted(read(out, "decisions"), key=lambda d: d["decision_number"])
    assert got == [(d["street"], d["player"], VERB[d["played_action"]], d["chips_added"], d["street_total"], d["is_all_in"],
                    d["status"]) for d in rows]


def _refused_problems(tmp_path, capsys, hand):
    out = tmp_path / "out"
    with pytest.raises(SystemExit) as e:
        run_export(tmp_path, [hand], HEADS_UP_PROMPTS, systems(), out=out)
    assert e.value.code == 2
    assert not list(out.glob("day=*"))
    err = capsys.readouterr().err
    assert err.startswith("export refused:")
    prefix = f"day {hand_day(hand)}: "
    return [line.strip().removeprefix(prefix) for line in err.splitlines()[1:]]


def test_a_hand_whose_text_fails_to_render_is_refused_before_any_file(tmp_path, capsys):
    h = json.loads(json.dumps(HEADS_UP))
    h["result"]["showdown"].append({"seat": 5, "hole_cards": ["2c", "3c"], "hand": "Pair of Aces"})
    problems = _refused_problems(tmp_path, capsys, h)
    assert any(p.startswith(f"{h['hand_id']}: the PokerStars rendering failed:") for p in problems)


def test_a_hand_whose_actions_run_past_its_board_is_refused(tmp_path, capsys):
    h = json.loads(json.dumps(HEADS_UP))
    h["board"] = []
    problems = _refused_problems(tmp_path, capsys, h)
    assert any(p.startswith(f"{h['hand_id']}: the PokerStars rendering failed:") for p in problems)
