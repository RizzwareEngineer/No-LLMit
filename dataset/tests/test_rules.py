import ast

import pyarrow.parquet as pq
import pytest

import export
from checks import NO_ANSWER, check_seats
from conftest import HERE, run_export, saved_record, scripted
from replay import replay
from rows import Refused

H1 = "tbl_5c4e2a7f91d03b68-000001"
H2 = "tbl_5c4e2a7f91d03b68-000002"
ALLIN = "tbl_5c4e2a7f91d03b68-000003"
SPLIT = "tbl_5c4e2a7f91d03b68-000004"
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


REFUSALS = {
    "a decision without its prompt": (
        lambda h, p: p.pop(f"{H1}-04"),
        [f"{H1}: no prompt row for decision {H1}-04"]),
    "a decision with the prompt of another day": (
        lambda h, p: h[H2]["actions"][2].update(prompt_id=f"{LAST_DAY}-01"),
        [f"day 2026-12-02: {H2}: no prompt row for decision {LAST_DAY}-01"]),
    "a record of another schema before a bad one": (
        lambda h, p: (h[H2].update(schema=3), h[ALLIN]["aiev"].pop("1")),
        [f"{H2}: record schema 3, only 4 is read", f"{ALLIN}: no all-in EV for seat 1"]),
    "a blind from an empty seat": (
        lambda h, p: h[H1]["blinds"].append({"seat": 9, "amount": 10}),
        [f"day 2026-12-02: {H1}: blind of 10 from seat 9 does not fit the seat",
         f"day 2026-12-02: {H1}: the PokerStars rendering failed: KeyError(9)"]),
    "a blind below zero": (
        lambda h, p: h[H1]["blinds"].append({"seat": 0, "amount": -1}),
        [f"day 2026-12-02: {H1}: blind of -1 from seat 0 does not fit the seat"]),
    "a blind above the stack": (
        lambda h, p: h[H1]["blinds"].append({"seat": 0, "amount": 1001}),
        [f"day 2026-12-02: {H1}: blind of 1001 from seat 0 does not fit the seat"]),
    "a move from an empty seat": (
        lambda h, p: h[H1]["actions"][9].update(seat=9),
        [f"day 2026-12-02: {H1}-10: seat 9 was not dealt in",
         f"day 2026-12-02: {H1}: the PokerStars rendering failed: ValueError('zip() argument 2 is shorter than argument 1')",
         f"day 2026-12-02: {H1}: the replay covers 9 of 10 decisions"]),
    "a street after a later one": (
        lambda h, p: h[H1]["actions"][9].update(street="turn"),
        [f"day 2026-12-02: {H1}-10: street turn after river"]),
    "a move after a fold": (
        lambda h, p: h[H1]["actions"][9].update(seat=2, stack_before=990),
        [f"day 2026-12-02: {H1}-10: seat 2 acts after folding or going all-in"]),
    "a move after an all-in": (
        lambda h, p: h[SPLIT]["actions"][8].update(seat=2, stack_before=0),
        [f"day 2026-12-01: {SPLIT}-09: seat 2 acts after folding or going all-in"]),
    "another stack": (
        lambda h, p: h[H1]["actions"][3].update(stack_before=971),
        [f"day 2026-12-02: {H1}-04: the replay has stack 970, the record stack_before 971"]),
    "another pot": (
        lambda h, p: h[H1]["actions"][3].update(pot_before=71),
        [f"day 2026-12-02: {H1}-04: the replay has pot 70, the record pot_before 71"]),
    "an unknown move": (
        lambda h, p: h[H1]["actions"][9].update(status="timeout", applied={"type": "SHOW"}),
        [f"day 2026-12-02: {H1}-10: unknown applied action 'SHOW'",
         f"day 2026-12-02: {H1}: the PokerStars rendering failed: KeyError(None)"]),
    "a move that takes chips back": (
        lambda h, p: h[H1]["actions"][9].update(status="timeout", applied={"type": "CALL", "amount": -1}),
        [f"day 2026-12-02: {H1}-10: CALL -1 adds -1 chips to a stack of 930"]),
    "a move above the stack": (
        lambda h, p: h[H1]["actions"][9].update(status="timeout", applied={"type": "CALL", "amount": 931}),
        [f"day 2026-12-02: {H1}-10: CALL 931 adds 931 chips to a stack of 930"]),
    "an all-in that keeps chips": (
        lambda h, p: h[H1]["actions"][9].update(status="timeout", applied={"type": "ALL_IN", "amount": 10}),
        [f"day 2026-12-02: {H1}-10: ALL_IN leaves 920 chips behind"]),
    "a net for an empty seat": (
        lambda h, p: h[H1]["result"]["net"].update({"9": 0}),
        [f"day 2026-12-02: {H1}: result.net names seat 9, which was not dealt in"]),
}


@pytest.mark.parametrize("name", REFUSALS)
def test_a_changed_record_is_refused_with_exactly_these_lines(tmp_path, capsys, name):
    hands, prompts, systems = source()
    by_id = {p["prompt_id"]: p for p in prompts}
    change, lines = REFUSALS[name]
    change({h["hand_id"]: h for h in hands}, by_id)
    err = refused(tmp_path, capsys, hands, list(by_id.values()), systems)
    assert err.splitlines()[1:] == [f"  {line}" for line in lines]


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


def test_a_hand_id_that_comes_again_in_a_later_batch_is_refused(tmp_path):
    hands, prompts, systems = source()
    batch = export.Batch(hands[:1], prompts, systems)
    with pytest.raises(Refused, match=f"^{H1}: hand id appears twice$"):
        export.export_all([batch, batch], str(tmp_path / "out"), False)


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


def test_a_bad_day_stops_the_whole_export_and_names_the_day(tmp_path, capsys):
    hands, prompts, systems = source()
    hand(hands, LAST_DAY)["actions"][2]["to_call"] = 11
    err = refused(tmp_path, capsys, hands, prompts, systems)
    assert f"day 2026-12-03: {LAST_DAY}-03: the replay has 30 to call, the record 11" in err


def test_the_model_service_and_the_exporter_name_the_same_calls_without_an_answer():
    service = ast.parse((HERE.parent.parent / "llm" / "decide.py").read_text())
    named = {node.targets[0].id: node.value for node in service.body
             if isinstance(node, ast.Assign) and isinstance(node.targets[0], ast.Name)}
    assert ast.literal_eval(named["NO_ANSWER"]) == NO_ANSWER
