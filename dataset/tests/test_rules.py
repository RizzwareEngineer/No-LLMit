import copy

import pyarrow.parquet as pq
import pytest

import export
from conftest import run_export, schema1, schema2
from replay import check, check_seats, replay
from rows import Refused

H1 = "tbl_5c4e2a7f91d03b68-000001"
H2 = "tbl_5c4e2a7f91d03b68-000002"


def refused(tmp_path, capsys, hands, prompts, systems, *flags):
    out = tmp_path / "out"
    with pytest.raises(SystemExit) as e:
        run_export(tmp_path, hands, prompts, systems, *flags, out=out)
    assert e.value.code == 2
    assert not list(out.glob("day=*")) and not (out / "README.md").exists()
    err = capsys.readouterr().err
    assert err.startswith("export refused:")
    return err


def source():
    hands, prompts, systems = schema2()
    return copy.deepcopy(hands), copy.deepcopy(prompts), copy.deepcopy(systems)


def hand(hands, hid):
    return next(h for h in hands if h["hand_id"] == hid)


def test_a_decision_with_no_prompt_row_is_refused(tmp_path, capsys):
    hands, prompts, systems = source()
    prompts = [p for p in prompts if p["prompt_id"] != f"{H1}-04"]
    assert f"{H1}: no prompt row for decision {H1}-04" in refused(tmp_path, capsys, hands, prompts, systems)


@pytest.mark.parametrize("nets, error", [
    ({"1": 16}, f"{H2}: nets sum to 1, not zero"),
    ({"0": -5, "1": 10}, f"{H2}: seat 0 folded but result.net gives it -5 for 10 put in"),
    ({"2": -50, "1": 60}, f"{H2}: seat 2 lost 50, more than the 5 it put in"),
])
def test_nets_that_do_not_match_the_chips_put_in_are_refused(tmp_path, capsys, nets, error):
    hands, prompts, systems = source()
    hand(hands, H2)["result"]["net"].update(nets)
    assert error in refused(tmp_path, capsys, hands, prompts, systems)


def test_seat_rows_must_carry_result_net(monkeypatch):
    hands, prompts, _ = source()
    h = hand(hands, H2)
    r = replay(h)
    rows = [{"seat": 1, "net": 14, "won": 24, "contributed": 10}]
    assert check_seats(h, r, rows) == [f"{H2}: seat 1 net 14 differs from result.net 15"]


def test_an_ok_schema_2_decision_whose_parsed_and_applied_moves_disagree_is_refused(tmp_path, capsys):
    hands, prompts, systems = source()
    hand(hands, H1)["actions"][0]["parsed"]["amount"] = 35
    err = refused(tmp_path, capsys, hands, prompts, systems)
    assert f"{H1}-01: status ok but parsed" in err and "disagree" in err


def test_a_schema_2_decision_whose_parsed_is_not_its_final_attempts_is_refused(tmp_path, capsys):
    hands, prompts, systems = source()
    hand(hands, H2)["actions"][2]["attempts"][-1]["parsed"]["action"] = "CALL"
    err = refused(tmp_path, capsys, hands, prompts, systems)
    assert f"{H2}-03: parsed" in err and "is not the final attempt's parsed" in err


def test_schema_1_records_are_not_held_to_the_agreement_rule(tmp_path):
    hands, prompts = schema1()
    hands, prompts = copy.deepcopy(hands), copy.deepcopy(prompts)
    gen = next(h for h in hands if h["hand_id"] == "tbl_gen001-000001")
    gen["actions"][1]["parsed"]["action"] = "FOLD"
    assert check([gen], {p["prompt_id"]: p for p in prompts}, {}, set(), allow_empty_system_prompt=True) == []


def test_a_hand_id_seen_again_in_a_later_load_is_refused(tmp_path):
    hands, prompts, systems = source()
    seen = set()
    export.export(hands[:1], prompts, export.known_systems(str(tmp_path / "a"), systems), str(tmp_path / "a"), seen)
    with pytest.raises(Refused, match="hand id appears twice"):
        export.export(hands[:1], prompts, export.known_systems(str(tmp_path / "b"), systems), str(tmp_path / "b"), seen)


@pytest.mark.parametrize("missing", [False, True])
def test_an_empty_or_missing_system_prompt_is_refused_unless_allowed(tmp_path, capsys, missing):
    hands, prompts, systems = source()
    systems[0]["system_prompt"] = ""
    err = refused(tmp_path, capsys, hands, prompts, None if missing else systems)
    assert "prompt_version c8afdf7 has an empty system prompt" in err and "--allow-empty-system-prompt" in err
    assert err.count("empty system prompt") == 1
    out = run_export(tmp_path, hands, prompts, systems, "--allow-empty-system-prompt")
    row = pq.read_table(out / "prompt_versions.parquet").to_pylist()[0]
    assert row["prompt_version"] == "c8afdf7" and row["system_prompt"] is None and row["temperature"] == 0.7


def test_a_record_the_replay_cannot_follow_is_refused(tmp_path, capsys):
    hands, prompts, systems = source()
    hand(hands, H1)["actions"][3]["stack_before"] = 971
    err = refused(tmp_path, capsys, hands, prompts, systems)
    assert f"{H1}-04: the replay has stack 970, the record stack_before 971" in err


def test_a_bad_day_stops_the_whole_export_and_names_the_day(tmp_path, capsys):
    hands, prompts, systems = source()
    old, old_prompts = schema1()
    hands += copy.deepcopy(old)
    prompts += copy.deepcopy(old_prompts)
    systems += [{"prompt_version": v, "system_prompt": "S"} for v in ("d7fd8ae", "f605559", "v1")]
    hand(hands, "tbl_gen001-000005")["actions"][2]["to_call"] = 11
    err = refused(tmp_path, capsys, hands, prompts, systems)
    assert "day 2026-11-02: tbl_gen001-000005-03: the replay has 32 to call, the record 11" in err
