import zlib
from datetime import datetime
from zoneinfo import ZoneInfo

from replay import STREET_CARDS, Replay

ET = ZoneInfo("America/New_York")


def stars_hand_number(hand: dict) -> int:
    suffix = hand["table_id"].removeprefix("tbl_")
    try:
        if len(suffix) > 6:
            raise ValueError
        table = int(suffix, 16)
    except ValueError:
        table = zlib.crc32(hand["table_id"].encode())
    return table * 1_000_000 + hand["hand_number"]


def _when(iso: str) -> str:
    t = datetime.fromisoformat(iso).astimezone(ET)
    return f"{t:%Y/%m/%d} {t.hour}:{t:%M:%S} ET"


def _cards(cards: list) -> str:
    return "[" + " ".join(cards) + "]"


def _opening(hand: dict, r: Replay, seats: dict):
    cfg = hand["config"]
    yield (f"PokerStars Hand #{stars_hand_number(hand)}:  Hold'em No Limit "
           f"({cfg['small_blind']}/{cfg['big_blind']}) - {_when(hand['started_at'])}")
    yield f"Table '{hand['table_id']}' 9-max (Play Money) Seat #{hand['button_seat'] + 1} is the button"
    for s in r.seats:
        yield f"Seat {s + 1}: {seats[s]['name']} ({seats[s]['stack_start']} in chips)"
    for b in sorted(hand["blinds"], key=lambda b: b["seat"] != r.small):
        seat, size = seats[b["seat"]], "small" if b["seat"] == r.small else "big"
        yield f"{seat['name']}: posts {size} blind {b['amount']}{' and is all-in' if b['amount'] == seat['stack_start'] else ''}"
    yield "*** HOLE CARDS ***"
    for s in r.seats:
        yield f"Dealt to {seats[s]['name']} {_cards(seats[s]['hole_cards'])}"


def _streets(hand: dict, r: Replay, seats: dict):
    board, played, rendered = hand["board"], list(zip(hand["actions"], r.rows, strict=True)), 0
    for street, shown in STREET_CARDS.items():
        moves = [(a, row) for a, row in played if a["street"] == street]
        if shown:
            if len(board) < shown or not (moves or hand["result"]["showdown"]):
                break
            yield f"*** {street.upper()} *** " + (_cards(board[:3]) if shown == 3 else
                                                  f"{_cards(board[:shown - 1])} {_cards(board[shown - 1:shown])}")
        for a, row in moves:
            yield f"{seats[a['seat']]['name']}: {_action_words(a, row)}"
            if a["status"] != "ok":
                yield f'{seats[a["seat"]]["name"]} said, "engine fallback: {a["status"]}"'
        yield from (f"Uncalled bet ({chips}) returned to {seats[s]['name']}" for on, s, chips in r.returns if on == street)
        rendered += len(moves)
    if rendered != len(played):
        raise ValueError(f"{hand['hand_id']}: {len(played) - rendered} action(s) run past the board")


def _showdown(hand: dict, seats: dict, collected: dict):
    showdown = hand["result"]["showdown"]
    if showdown:
        yield "*** SHOW DOWN ***"
    for sd in showdown:
        yield f"{seats[sd['seat']]['name']}: shows {_cards(sd['hole_cards'])}"
    for s in sorted(collected, key=lambda s: -collected[s]):
        yield f"{seats[s]['name']} collected {collected[s]} from pot"
    if not showdown:
        yield from (f"{seats[s]['name']}: doesn't show hand" for s in collected)


def _summary(hand: dict, r: Replay, seats: dict, collected: dict):
    folded_on = {a["seat"]: a["street"] for a, row in zip(hand["actions"], r.rows, strict=True) if row["played_action"] == "fold"}
    shown = {sd["seat"] for sd in hand["result"]["showdown"]}
    yield "*** SUMMARY ***"
    yield f"Total pot {r.pot} | Rake 0"
    if hand["board"]:
        yield f"Board {_cards(hand['board'])}"
    for s, seat in seats.items():
        tag = " (button)" if s == hand["button_seat"] else ""
        tag += " (small blind)" if s == r.small else " (big blind)" if seat["position"] == "BB" else ""
        if s in folded_on:
            end = "folded before Flop" if folded_on[s] == "preflop" else f"folded on the {folded_on[s].capitalize()}"
            end += "" if r.seats[s].put_in else " (didn't bet)"
        elif s in shown:
            end = f"showed {_cards(seat['hole_cards'])} and " + (f"won ({collected[s]})" if s in collected else "lost")
        else:
            end = f"collected ({collected[s]})" if s in collected else "mucked"
        yield f"Seat {s + 1}: {seat['name']}{tag} {end}"


def render(hand: dict, r: Replay) -> str:
    seats = {s["seat"]: s for s in hand["seats"]}
    lines = [*_opening(hand, r, seats), *_streets(hand, r, seats)]
    won = {s: hand["result"]["net"][str(s)] + r.seats[s].put_in for s in seats}
    collected = {s: chips for s, chips in won.items() if chips > 0}
    return "\n".join([*lines, *_showdown(hand, seats, collected), *_summary(hand, r, {s: seats[s] for s in r.seats}, collected)])


def _action_words(a: dict, row: dict) -> str:
    allin = " and is all-in" if row["is_all_in"] else ""
    action, total = row["played_action"], row["street_total"]
    if action == "call":
        return f"calls {row['chips_added']}{allin}"
    if action == "bet":
        return f"bets {total}{allin}"
    if action == "raise":
        return f"raises {total - (a['to_call'] + row['street_in_before'])} to {total}{allin}"
    return {"fold": "folds", "check": "checks"}[action]


def start_order(hand: dict):
    return datetime.fromisoformat(hand["started_at"]), hand["table_id"], hand["hand_number"]
