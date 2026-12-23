import pytest

from conftest import read
from replay import played

ALLIN = "tbl_5c4e2a7f91d03b68-000003"
H1 = "tbl_5c4e2a7f91d03b68-000001"
H2 = "tbl_5c4e2a7f91d03b68-000002"
SIDE_POT = "tbl_5c4e2a7f91d03b68-000005"
REPLAY = ("stacks_behind", "effective_stack", "players_in_hand", "bets_this_street", "actions_before",
          "chips_added", "street_total", "is_all_in", "amount_adjusted", "played_action")


def behind(*rows):
    return [{"seat": s, "position": p, "stack": st, "in_hand": i} for s, p, st, i in rows]


def act(street, seat, position, action, total, all_in=False):
    return {"street": street, "seat": seat, "position": position, "action": action, "street_total": total, "is_all_in": all_in}


@pytest.fixture(scope="module")
def decisions(exported):
    out, _, _ = exported
    return {d["decision_id"]: d for d in read(out, "decisions")}


ALLIN_BLINDS = [act("preflop", 1, "SB", "small_blind", 5), act("preflop", 2, "BB", "big_blind", 10)]
EXPECTED = {
    f"{ALLIN}-01": dict(
        stacks_behind=behind((0, "BTN", 700, True), (1, "SB", 295, True), (2, "BB", 990, True)),
        effective_stack=700, players_in_hand=3, bets_this_street=0, actions_before=ALLIN_BLINDS,
        chips_added=40, street_total=40, is_all_in=False, amount_adjusted=False, played_action="raise"),
    f"{ALLIN}-02": dict(
        stacks_behind=behind((0, "BTN", 660, True), (1, "SB", 295, True), (2, "BB", 990, True)),
        effective_stack=295, players_in_hand=3, bets_this_street=1,
        actions_before=ALLIN_BLINDS + [act("preflop", 0, "BTN", "raise", 40)],
        chips_added=295, street_total=300, is_all_in=True, amount_adjusted=False, played_action="raise"),
    f"{ALLIN}-03": dict(
        stacks_behind=behind((0, "BTN", 660, True), (1, "SB", 0, True), (2, "BB", 990, True)),
        effective_stack=660, players_in_hand=3, bets_this_street=2,
        actions_before=ALLIN_BLINDS + [act("preflop", 0, "BTN", "raise", 40), act("preflop", 1, "SB", "raise", 300, True)],
        chips_added=990, street_total=1000, is_all_in=True, amount_adjusted=False, played_action="raise"),
    f"{ALLIN}-04": dict(
        stacks_behind=behind((0, "BTN", 660, True), (1, "SB", 0, True), (2, "BB", 0, True)),
        effective_stack=0, players_in_hand=3, bets_this_street=3,
        actions_before=ALLIN_BLINDS + [act("preflop", 0, "BTN", "raise", 40), act("preflop", 1, "SB", "raise", 300, True),
                                       act("preflop", 2, "BB", "raise", 1000, True)],
        chips_added=660, street_total=700, is_all_in=True, amount_adjusted=True, played_action="call"),
    f"{H1}-02": dict(
        stacks_behind=behind((0, "BTN", 970, True), (1, "SB", 995, True), (2, "BB", 990, True)),
        effective_stack=990, players_in_hand=3, bets_this_street=1,
        actions_before=[act("preflop", 1, "SB", "small_blind", 5), act("preflop", 2, "BB", "big_blind", 10),
                        act("preflop", 0, "BTN", "raise", 30)],
        chips_added=25, street_total=30, is_all_in=False, amount_adjusted=False, played_action="call"),
    f"{H1}-06": dict(
        stacks_behind=behind((0, "BTN", 930, True), (1, "SB", 970, True), (2, "BB", 990, False)),
        effective_stack=930, players_in_hand=2, bets_this_street=1,
        actions_before=[act("preflop", 1, "SB", "small_blind", 5), act("preflop", 2, "BB", "big_blind", 10),
                        act("preflop", 0, "BTN", "raise", 30), act("preflop", 1, "SB", "call", 30),
                        act("preflop", 2, "BB", "fold", 10), act("flop", 1, "SB", "check", 0), act("flop", 0, "BTN", "bet", 40)],
        chips_added=40, street_total=40, is_all_in=False, amount_adjusted=False, played_action="call"),
    f"{H2}-02": dict(
        stacks_behind=behind((0, "BB", 920, True), (1, "BTN", 1050, True), (2, "SB", 985, True)),
        effective_stack=985, players_in_hand=3, bets_this_street=1,
        actions_before=[act("preflop", 2, "SB", "small_blind", 5), act("preflop", 0, "BB", "big_blind", 10),
                        act("preflop", 1, "BTN", "raise", 30)],
        chips_added=0, street_total=5, is_all_in=False, amount_adjusted=False, played_action="fold"),
    f"{H2}-03": dict(
        stacks_behind=behind((0, "BB", 920, True), (1, "BTN", 1050, True), (2, "SB", 985, False)),
        effective_stack=920, players_in_hand=2, bets_this_street=1,
        actions_before=[act("preflop", 2, "SB", "small_blind", 5), act("preflop", 0, "BB", "big_blind", 10),
                        act("preflop", 1, "BTN", "raise", 30), act("preflop", 2, "SB", "fold", 5)],
        chips_added=0, street_total=10, is_all_in=False, amount_adjusted=False, played_action="fold"),
}


@pytest.mark.parametrize("decision_id", sorted(EXPECTED))
def test_replay_columns_match_hand_computed_values(decisions, decision_id):
    d = decisions[decision_id]
    assert {k: d[k] for k in REPLAY} == EXPECTED[decision_id]


def test_a_call_for_less_than_the_bet_on_a_street_with_a_shorter_all_in_behind_it(decisions):
    short, fold = decisions[f"{SIDE_POT}-20"], decisions[f"{SIDE_POT}-21"]
    assert {k: short[k] for k in REPLAY if k not in ("stacks_behind", "actions_before")} == dict(
        played_action="call", chips_added=180, street_total=180, is_all_in=True, effective_stack=180,
        players_in_hand=4, bets_this_street=1, amount_adjusted=True)
    assert {k: fold[k] for k in ("played_action", "effective_stack", "players_in_hand", "bets_this_street")} == dict(
        played_action="fold", effective_stack=480, players_in_hand=4, bets_this_street=1)
    assert fold["stacks_behind"] == behind((0, "BTN", 880, False), (1, "SB", 970, False), (2, "BB", 990, False), (3, "UTG", 0, True),
                                           (4, "MP", 480, True), (5, "HJ", 0, True), (6, "CO", 780, True))
    assert fold["actions_before"][-3:] == [act("turn", 0, "BTN", "fold", 0), act("river", 4, "MP", "bet", 300),
                                           act("river", 5, "HJ", "call", 180, True)]


@pytest.mark.parametrize("amount, top, move", [(300, 310, "call"), (300, 300, "call"), (300, 290, "raise"), (300, 0, "bet")])
def test_an_all_in_is_a_call_up_to_the_highest_bet_and_a_bet_or_raise_above_it(amount, top, move):
    assert played("ALL_IN", amount, 10, top) == (290, move)


def test_board_shows_only_the_cards_out_at_the_decision(decisions):
    board = ["3c", "8c", "5c", "7h", "2s"]
    for n, cards in (("01", 0), ("04", 3), ("07", 4), ("09", 5)):
        assert decisions[f"{H1}-{n}"]["board"] == board[:cards]


def test_seats_of_the_all_in_hand(exported):
    out, _, _ = exported
    seats = {s["seat"]: s for s in read(out, "seats") if s["hand_id"] == ALLIN}
    assert [(s["blind_posted"], s["contributed"], s["won"], s["net"]) for _, s in sorted(seats.items())] == [
        (0, 700, 0, -700), (5, 300, 900, 600), (10, 700, 800, 100)]
    assert [s["showdown_hand"] for _, s in sorted(seats.items())] == ["Q high", "Straight, 9 high", "Pair of Aces"]
    assert seats[2]["model_served"] == "model-C" and seats[2]["model_requested"] == "vendor/m-requested"
