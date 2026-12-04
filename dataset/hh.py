import sys
import zlib
from datetime import datetime
from zoneinfo import ZoneInfo

from replay import Replay, replay

ET = ZoneInfo("America/New_York")
STREETS = ["preflop", "flop", "turn", "river"]
STREET_TITLE = {"flop": "Flop", "turn": "Turn", "river": "River"}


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


def render(hand: dict, r: Replay) -> str:
    seats = {s["seat"]: s for s in hand["seats"]}
    name = {s: v["name"] for s, v in seats.items()}
    pos = {s: v["position"] for s, v in seats.items()}
    cfg = hand["config"]
    board = hand["board"]
    out = [
        f"PokerStars Hand #{stars_hand_number(hand)}:  Hold'em No Limit "
        f"({cfg['small_blind']}/{cfg['big_blind']}) - {_when(hand['started_at'])}",
        f"Table '{hand['table_id']}' 9-max (Play Money) Seat #{hand['button_seat'] + 1} is the button",
    ]
    for s in sorted(seats):
        out.append(f"Seat {s + 1}: {name[s]} ({seats[s]['stack_start']} in chips)")

    for b in sorted(hand["blinds"], key=lambda b: b["seat"] != r.small):
        kind = "small" if b["seat"] == r.small else "big"
        allin = " and is all-in" if b["amount"] == seats[b["seat"]]["stack_start"] else ""
        out.append(f"{name[b['seat']]}: posts {kind} blind {b['amount']}{allin}")

    out.append("*** HOLE CARDS ***")
    for s in sorted(seats):
        out.append(f"Dealt to {name[s]} {_cards(seats[s]['hole_cards'])}")

    played = list(zip(hand["actions"], r.rows, strict=True))
    by_street = {st: [(a, row) for a, row in played if a["street"] == st] for st in STREETS}
    folded_on = {a["seat"]: a["street"] for a, row in played if row["played_action"] == "fold"}
    showdown = hand["result"]["showdown"]
    rendered = 0
    for i, st in enumerate(STREETS):
        if i:
            shown = 2 + i
            if len(board) < shown:
                break
            if not by_street[st] and not showdown:
                break
            prev = f"{_cards(board[:shown - 1])} " if i > 1 else ""
            out.append(f"*** {st.upper()} *** {prev}{_cards(board[shown - 1:shown] if i > 1 else board[:3])}")
        for a, row in by_street[st]:
            rendered += 1
            out.append(f"{name[a['seat']]}: {_action_words(a, row)}")
            if a.get("status", "ok") != "ok":
                out.append(f'{name[a["seat"]]} said, "engine fallback: {a["status"]}"')
        if not r.anomaly:
            out += [f"Uncalled bet ({chips}) returned to {name[s]}" for street, s, chips in r.returns if street == st]
    if rendered != len(played):
        raise ValueError(f"{hand['hand_id']}: {len(played) - rendered} action(s) run past the board")

    net = {int(k): v for k, v in hand["result"]["net"].items()}
    collected = {s: net.get(s, 0) + r.contributed[s] for s in seats if net.get(s, 0) + r.contributed[s] > 0}
    if showdown:
        out.append("*** SHOW DOWN ***")
        for sd in showdown:
            out.append(f"{name[sd['seat']]}: shows {_cards(sd['hole_cards'])}")
    for s in sorted(collected, key=lambda s: -collected[s]):
        out.append(f"{name[s]} collected {collected[s]} from pot")
    if not showdown:
        for s in collected:
            out.append(f"{name[s]}: doesn't show hand")

    out.append("*** SUMMARY ***")
    out.append(f"Total pot {sum(r.contributed.values())} | Rake 0")
    if board:
        out.append(f"Board {_cards(board)}")
    shown = {sd["seat"] for sd in showdown}
    for s in sorted(seats):
        tag = " (button)" if s == hand["button_seat"] else ""
        if s == r.small:
            tag += " (small blind)"
        elif pos[s] == "BB":
            tag += " (big blind)"
        line = f"Seat {s + 1}: {name[s]}{tag} "
        if s in folded_on:
            st = folded_on[s]
            line += "folded before Flop" if st == "preflop" else f"folded on the {STREET_TITLE[st]}"
            if r.contributed[s] == 0:
                line += " (didn't bet)"
        elif s in shown:
            hole = _cards(seats[s]["hole_cards"])
            line += f"showed {hole} and won ({collected[s]})" if s in collected else f"showed {hole} and lost"
        elif s in collected:
            line += f"collected ({collected[s]})"
        else:
            line += "mucked"
        out.append(line)
    note = payout_note(r)
    if note:
        out.append(f"#note {hand['hand_id']}: {note}")
    return "\n".join(out)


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


def payout_note(r: Replay) -> str | None:
    if not r.anomaly:
        return None
    return (f"engine payout: uncalled chips ({sum(chips for _, _, chips in r.returns)}) were not returned; "
            f"collected amounts follow the engine")


def hands_to_text(hands: list) -> str:
    texts, noted = [], 0
    for h in sorted(hands, key=start_order):
        r = replay(h)
        noted += r.anomaly
        texts.append(render(h, r))
    if noted:
        print(f"pokerstars: {noted} hand(s) carry a #note (engine payout differs from poker rules)", file=sys.stderr)
    return "\n\n\n".join(texts) + "\n\n\n" if texts else ""


def start_order(hand: dict):
    return datetime.fromisoformat(hand["started_at"]), hand["table_id"], hand["hand_number"]
