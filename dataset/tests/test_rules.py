import pyarrow.parquet as pq
import pytest

import export
from checks import check_seats
from conftest import run_export, saved_record, scripted
from replay import replay
from rows import Refused

H1 = "tbl_5c4e2a7f91d03b68-000001"
H2 = "tbl_5c4e2a7f91d03b68-000002"
ALLIN = "tbl_5c4e2a7f91d03b68-000003"
LAST_DAY = "tbl_5c4e2a7f91d03b68-000005"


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
    return scripted()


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


@pytest.mark.parametrize("version, named", [(3, "3"), (5, "5"), (None, "None"), ("4", "'4'"), (4.0, "4.0")])
def test_a_record_of_another_schema_is_refused_by_name_whatever_its_shape(tmp_path, capsys, version, named):
    hands, prompts, systems = source()
    other = {"hand_id": H2} if version is None else {"schema": version, "hand_id": H2}
    hands[hands.index(hand(hands, H2))] = other
    err = refused(tmp_path, capsys, hands, prompts, systems)
    assert err.splitlines()[1:] == [f"  {H2}: record schema {named}, only 4 is read"]


@pytest.mark.parametrize("change, error", [
    (lambda h: h.pop("aiev"), "no all-in EV for seat 0"),
    (lambda h: h["aiev"].pop("1"), "no all-in EV for seat 1"),
    (lambda h: h["result"]["net"].pop("1"), "no net for seat 1"),
    (lambda h: h["result"]["net"].clear(), "no net for seat 0"),
    (lambda h: h["result"]["showdown"][1].pop("hand"), "seat 1 shows a hand without a name"),
    (lambda h: h["result"]["showdown"][1].update(hand=""), "seat 1 shows a hand without a name"),
    (lambda h: h["seats"][2].update(name="A"), "two seats are named 'A'"),
])
def test_a_record_without_a_seats_all_in_ev_its_net_a_shown_hands_name_or_its_own_player_is_refused(tmp_path, capsys, change, error):
    hands, prompts, systems = source()
    change(hand(hands, ALLIN))
    assert f"  {ALLIN}: {error}" in refused(tmp_path, capsys, hands, prompts, systems).splitlines()


def test_a_payout_that_kept_an_uncalled_bet_is_refused(tmp_path, capsys):
    hands, prompts, systems = source()
    h = hand(hands, ALLIN)
    assert h["result"]["uncalled"] == [{"seat": 2, "amount": 300}]
    h["result"]["net"] = {"0": -700, "1": 1700, "2": -1000}
    err = refused(tmp_path, capsys, hands, prompts, systems)
    assert f"{ALLIN}: seat 2 lost 1000, more than the 700 it put in" in err
    assert f"{ALLIN}: seat 1 won 2000, more than the 900 its 300 chips could win" in err


def test_a_short_all_in_paid_more_than_its_chips_could_win_after_all_fold_is_refused(tmp_path, capsys):
    saved = saved_record("a_split_side_pot_with_an_odd_chip_after_a_timeout")
    h = saved["p_hand"]
    h["board"], h["actions"] = h["board"][:3], h["actions"][:5]
    for a in h["actions"][3:]:
        a["applied"] = {"type": "FOLD"}
        a["parsed"]["action"] = a["attempts"][0]["parsed"]["action"] = "FOLD"
    h["result"] = {"pots": [{"amount": 29, "eligible_seats": [2], "winner_seats": [2]}], "uncalled": [],
                   "showdown": [], "net": {"0": -10, "1": -5, "2": 25, "3": -10}}
    err = refused(tmp_path, capsys, [h], saved["p_prompts"], source()[2])
    assert f"{h['hand_id']}: seat 2 won 29, more than the 16 its 4 chips could win" in err


def test_seat_rows_must_carry_result_net(monkeypatch):
    hands, prompts, _ = source()
    h = hand(hands, H2)
    r = replay(h)
    rows = [{"seat": 1, "net": 14, "won": 24, "contributed": 10}]
    assert check_seats(h, r, rows) == [f"{H2}: seat 1 net 14 differs from result.net 15"]


def test_an_ok_decision_whose_parsed_and_applied_moves_disagree_is_refused(tmp_path, capsys):
    hands, prompts, systems = source()
    hand(hands, H1)["actions"][0]["parsed"]["amount"] = 35
    err = refused(tmp_path, capsys, hands, prompts, systems)
    assert f"{H1}-01: status ok but parsed" in err and "disagree" in err


def test_a_decision_whose_parsed_is_not_its_last_answers_is_refused(tmp_path, capsys):
    hands, prompts, systems = source()
    hand(hands, H2)["actions"][2]["attempts"][-1]["parsed"]["action"] = "CALL"
    err = refused(tmp_path, capsys, hands, prompts, systems)
    assert f"{H2}-03: parsed" in err and "is not the last answer's parsed" in err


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
    hand(hands, LAST_DAY)["actions"][2]["to_call"] = 11
    err = refused(tmp_path, capsys, hands, prompts, systems)
    assert f"day 2026-12-03: {LAST_DAY}-03: the replay has 30 to call, the record 11" in err
