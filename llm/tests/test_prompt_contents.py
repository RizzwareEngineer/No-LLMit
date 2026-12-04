import random
import re

import pytest

from prompts import render_user_prompt
from registry import MODELS
from schemas import DecisionRequest

RANKS = "23456789TJQKA"
SUITS = "shdc"
DECK = [r + s for r in RANKS for s in SUITS]
CARD_TOKEN = re.compile(r"(?<![\w])[2-9TJQKA][shdc](?![\w])")
NUMBER_TOKEN = re.compile(r"\d+(?:,\d{3})*(?:\.\d+)?")
MIDDLE_POSITIONS = {
    1: ["CO"], 2: ["UTG", "CO"], 3: ["UTG", "MP", "CO"], 4: ["UTG", "MP", "HJ", "CO"],
    5: ["UTG", "UTG+1", "MP", "HJ", "CO"], 6: ["UTG", "UTG+1", "MP", "MP+1", "HJ", "CO"],
}
STREET_NAMES = ["preflop", "flop", "turn", "river"]
BOARD_SIZES = [0, 3, 4, 5]
WAGERS = ("post", "raise", "all_in")


def positions_clockwise_after_the_button(players: int) -> list[str]:
    if players == 2:
        return ["BB", "BTN"]
    if players == 3:
        return ["SB", "BB", "BTN"]
    return ["SB", "BB", *MIDDLE_POSITIONS[players - 3], "BTN"]


def bb_text(chips: int, big_blind: int) -> str:
    return f"{chips / big_blind:.1f}".rstrip("0").rstrip(".")


def random_legal_actions(rng: random.Random, to_call: int, stack: int, big_blind: int) -> list[dict]:
    if to_call >= stack:
        return [{"type": "FOLD"}, {"type": "CALL", "amount": stack}, {"type": "ALL-IN", "amount": stack + rng.randint(0, 50)}]
    already_in = rng.randint(0, 200)
    total = stack + already_in
    actions = [{"type": "FOLD"}]
    if to_call == 0:
        actions.append({"type": "CHECK"})
    else:
        actions.append({"type": "CALL", "amount": to_call})
    minimum = already_in + to_call + max(big_blind, to_call)
    if minimum < total and rng.random() < 0.8:
        actions.append({"type": "BET" if to_call == 0 and already_in == 0 else "RAISE", "min": minimum, "max": total})
    actions.append({"type": "ALL-IN", "amount": total})
    return actions


def random_state(seed: int) -> tuple[DecisionRequest, dict[int, list[str]]]:
    rng = random.Random(seed)
    players = rng.randint(2, 9)
    button = rng.randrange(players)
    order = [(button + i) % players for i in range(1, players + 1)]
    names = positions_clockwise_after_the_button(players)
    position_of = dict(zip(order, names))
    big_blind = rng.choice([2, 10, 20, 50, 100, 200])
    small_blind = big_blind // 2
    deck = DECK[:]
    rng.shuffle(deck)
    hole = {seat: [deck.pop(), deck.pop()] for seat in order}
    board = [deck.pop() for _ in range(5)]
    stacks = {seat: rng.choice([0, rng.randint(1, 40_000)]) for seat in order}
    hero = rng.choice(order)
    stacks[hero] = rng.randint(1, 40_000)

    current = rng.randrange(4)
    streets, pot = [], 0
    for index in range(current + 1):
        actions = []
        if index == 0:
            sb_seat, bb_seat = (order[-1], order[0]) if players == 2 else (order[0], order[1])
            actions += [{"seat": sb_seat, "action": "post", "amount": small_blind},
                        {"seat": bb_seat, "action": "post", "amount": big_blind}]
        for _ in range(rng.randint(0, 2 * players)):
            kind = rng.choice(["fold", "check", "call", "raise", "all_in"])
            amount = 0 if kind in ("fold", "check") else rng.randint(1, 30_000)
            actions.append({"seat": rng.choice(order), "action": kind, "amount": amount})
        streets.append({"street": STREET_NAMES[index], "board": board[:BOARD_SIZES[index]], "pot": pot, "actions": actions})
        pot += sum(a["amount"] for a in actions) + rng.randint(0, 100)
    to_call = rng.choice([0, rng.randint(1, 50_000)])
    request = DecisionRequest(
        player_name=rng.choice(list(MODELS)), small_blind=small_blind, big_blind=big_blind,
        seats=[{"seat": s, "position": position_of[s], "stack": stacks[s]} for s in order],
        streets=streets, seat=hero, position=position_of[hero], hole_cards=hole[hero], pot=pot,
        to_call=to_call, stack=stacks[hero], legal_actions=random_legal_actions(rng, to_call, stacks[hero], big_blind),
    )
    opponents_hole_cards = {s: cards for s, cards in hole.items() if s != hero}
    return request, opponents_hole_cards


STATES = [random_state(seed) for seed in range(400)]
STATE_IDS = [f"seed {seed}" for seed in range(len(STATES))]


def label(seat: int, position: str) -> str:
    return f"Player {seat + 1} ({position})"


def street_lines(prompt: str, request: DecisionRequest) -> list[str]:
    lines = prompt.splitlines()
    start = next(i for i, line in enumerate(lines) if line.startswith("Preflop"))
    return lines[start:start + len(request.streets)]


def legal_line(prompt: str) -> str:
    last = prompt.splitlines()[-1]
    assert last.startswith("Legal actions: ") and last.endswith(".")
    return last[len("Legal actions: "):-1]


def numbers_the_state_holds(request: DecisionRequest) -> set[str]:
    chips = {request.small_blind, request.big_blind, request.pot, request.stack, request.to_call}
    chips |= {s.stack for s in request.seats}
    chips |= {st.pot for st in request.streets}
    chips |= {a.amount for st in request.streets for a in st.actions}
    chips |= {v for a in request.legal_actions for v in (a.amount, a.min, a.max)}
    texts = {f"{n:,}" for n in chips}
    texts |= {bb_text(s.stack, request.big_blind) for s in request.seats} | {bb_text(request.stack, request.big_blind)}
    texts |= {str(s.seat + 1) for s in request.seats}
    return texts


@pytest.mark.parametrize("request_,opponents", STATES, ids=STATE_IDS)
def test_the_pot_after_each_street_ends_its_line_and_the_current_pot_ends_the_last(request_, opponents):
    lines = street_lines(render_user_prompt(request_), request_)
    after = [st.pot for st in request_.streets[1:]] + [request_.pot]
    assert [line.rsplit(" Pot ", 1)[1] for line in lines] == [f"{p:,}." for p in after]


@pytest.mark.parametrize("request_,opponents", STATES, ids=STATE_IDS)
def test_every_board_card_appears_and_no_card_beyond_the_board_and_the_heros_hand(request_, opponents):
    prompt = render_user_prompt(request_)
    board = request_.streets[-1].board
    assert set(CARD_TOKEN.findall(prompt)) == set(board) | set(request_.hole_cards)
    for line, st, previous in zip(street_lines(prompt, request_)[1:], request_.streets[1:], request_.streets):
        so_far = f" [{' '.join(previous.board)}]" if previous.board else ""
        assert line.startswith(f"{st.street.capitalize()}{so_far} [{' '.join(st.board[len(previous.board):])}]:")


@pytest.mark.parametrize("request_,opponents", STATES, ids=STATE_IDS)
def test_every_action_so_far_appears_in_order_on_its_street(request_, opponents):
    position = {s.seat: s.position for s in request_.seats}
    for line, st in zip(street_lines(render_user_prompt(request_), request_), request_.streets):
        said = line.split(": ", 1)[1].rsplit(". Pot ", 1)[0]
        if not st.actions:
            assert said == "no action yet"
            continue
        wagered = False
        expected = []
        for a in st.actions:
            who = label(a.seat, position[a.seat])
            expected.append({
                "post": f"{who} posts {a.amount:,}", "fold": f"{who} folds", "check": f"{who} checks",
                "call": f"{who} calls {a.amount:,}", "all_in": f"{who} all-in for {a.amount:,}",
                "raise": f"{who} {'raises to' if wagered else 'bets'} {a.amount:,}",
            }[a.action])
            wagered = wagered or (a.action in WAGERS and a.amount > 0)
        assert said == ", ".join(expected)


@pytest.mark.parametrize("request_,opponents", STATES, ids=STATE_IDS)
def test_the_legal_actions_shown_are_exactly_the_engines(request_, opponents):
    line = legal_line(render_user_prompt(request_))
    parts = line.split(", ")
    covered = request_.to_call >= request_.stack
    for action in request_.legal_actions:
        if action.type == "FOLD":
            assert "fold" in parts
        elif action.type == "CHECK":
            assert "check" in parts
        elif action.type == "CALL":
            assert (f"call all-in {request_.stack:,}" if covered else f"call {action.amount:,}") in parts
        elif action.type == "BET":
            assert f"bet {action.min:,}–{action.max:,}" in parts
        elif action.type == "RAISE":
            assert f"raise to {action.min:,}–{action.max:,}" in parts
        elif action.type == "ALL-IN":
            assert any(p.endswith(f"all-in {request_.stack if covered else action.amount:,}") for p in parts)
    assert len(parts) == len(request_.legal_actions) - (1 if covered else 0)
    words = {p.split(" ")[0] for p in parts}
    listed = {a.type for a in request_.legal_actions}
    word_for = {"FOLD": "fold", "CHECK": "check", "CALL": "call", "BET": "bet", "RAISE": "raise", "ALL-IN": "all-in"}
    allowed = {word_for[t] for t in listed}
    if covered and "ALL-IN" in listed:
        allowed.add("call")
    assert words <= allowed


@pytest.mark.parametrize("request_,opponents", STATES, ids=STATE_IDS)
def test_no_model_name_or_model_id_appears(request_, opponents):
    prompt = render_user_prompt(request_)
    assert request_.player_name not in prompt
    for name, slug in MODELS.items():
        assert name not in prompt and slug not in prompt


@pytest.mark.parametrize("request_,opponents", STATES, ids=STATE_IDS)
def test_every_number_in_the_prompt_comes_from_the_state(request_, opponents):
    prompt = render_user_prompt(request_)
    prompt = CARD_TOKEN.sub(" ", prompt).replace("UTG+1", "UTG").replace("MP+1", "MP")
    assert set(NUMBER_TOKEN.findall(prompt)) <= numbers_the_state_holds(request_)


@pytest.mark.parametrize("request_,opponents", STATES, ids=STATE_IDS)
def test_each_opponent_is_listed_once_with_its_stack_and_the_hero_line_holds_the_heros_hand(request_, opponents):
    lines = render_user_prompt(request_).splitlines()
    big_blind = request_.big_blind
    assert lines[0] == f"Blinds {request_.small_blind:,}/{big_blind:,}."
    start = lines.index("Opponents:") + 1
    listed = lines[start:lines.index("", start)]
    assert listed == [f"{label(s.seat, s.position)}: {s.stack:,} ({bb_text(s.stack, big_blind)} BB)"
                      for s in request_.seats if s.seat != request_.seat]
    hero = (f"You are {label(request_.seat, request_.position)}, {request_.stack:,} "
            f"({bb_text(request_.stack, big_blind)} BB), holding {' '.join(request_.hole_cards)}.")
    assert hero in lines
