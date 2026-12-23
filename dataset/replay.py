from dataclasses import dataclass

STREET_CARDS = {"preflop": 0, "flop": 3, "turn": 4, "river": 5}


def kind(action):
    if not action:
        return ""
    return action.upper().replace("-", "_")


def played(applied, amount, street_in, top):
    if applied in ("FOLD", "CHECK"):
        return 0, applied.lower()
    if applied == "CALL":
        return amount, "call"
    if applied in ("BET", "RAISE", "ALL_IN"):
        added = amount - street_in
        if applied != "ALL_IN":
            return added, applied.lower()
        if amount <= top:
            return added, "call"
        return added, "bet" if top == 0 else "raise"
    return 0, None


@dataclass
class Seat:
    position: str
    stack: int
    blind: int = 0
    street_in: int = 0
    put_in: int = 0
    folded: bool = False


class Replay:
    def __init__(self, hand):
        self.hand_id = hand["hand_id"]
        self.big_blind = hand["config"]["big_blind"]
        self.seats = {s["seat"]: Seat(s["position"], s["stack_start"]) for s in sorted(hand["seats"], key=lambda s: s["seat"])}
        self.small = next((s for p in ("SB", "BTN") for s, seat in self.seats.items() if seat.position == p), None)
        self.street = "preflop"
        self.history, self.rows, self.problems, self.returns = [], [], [], []

    @property
    def pot(self):
        return sum(seat.put_in for seat in self.seats.values())

    def put(self, seat, chips):
        seat.stack -= chips
        seat.street_in += chips
        seat.put_in += chips

    def remember(self, s, action, all_in):
        seat = self.seats[s]
        self.history.append({"street": self.street, "seat": s, "position": seat.position, "action": action,
                             "street_total": seat.street_in, "is_all_in": all_in})

    def post(self, blind):
        s, chips = blind["seat"], blind["amount"]
        seat = self.seats.get(s)
        if seat is None or chips < 0 or chips > seat.stack:
            self.problems.append(f"{self.hand_id}: blind of {chips} from seat {s} does not fit the seat")
            return
        self.put(seat, chips)
        seat.blind += chips
        self.remember(s, "small_blind" if s == self.small else "big_blind", seat.stack == 0)

    def close_street(self):
        ranked = sorted(self.seats.items(), key=lambda item: -item[1].street_in)
        if len(ranked) > 1:
            (s, top), (_, second) = ranked[:2]
            uncalled = top.street_in - second.street_in
            if uncalled:
                self.put(top, -uncalled)
                self.returns.append((self.street, s, uncalled))
        for seat in self.seats.values():
            seat.street_in = 0

    def seen_by(self, seat):
        others = [x.stack for x in self.seats.values() if x is not seat and not x.folded]
        return {
            "stacks_behind": [{"seat": s, "position": x.position, "stack": x.stack, "in_hand": not x.folded}
                              for s, x in self.seats.items()],
            "players_in_hand": sum(not x.folded for x in self.seats.values()),
            "effective_stack": min(seat.stack, max(others)) if others else None,
            "bets_this_street": sum(e["street"] == self.street and e["action"] in ("bet", "raise") for e in self.history),
            "actions_before": list(self.history),
            "street_in_before": seat.street_in,
        }

    def compare(self, a, seat, top):
        pid, to_call = a["prompt_id"], top - seat.street_in
        if seat.folded or seat.stack == 0:
            self.problems.append(f"{pid}: seat {a['seat']} acts after folding or going all-in")
        if seat.stack != a["stack_before"]:
            self.problems.append(f"{pid}: the replay has stack {seat.stack}, the record stack_before {a['stack_before']}")
        if to_call != a["to_call"]:
            self.problems.append(f"{pid}: the replay has {to_call} to call, the record {a['to_call']}")
        if self.pot != a["pot_before"]:
            self.problems.append(f"{pid}: the replay has pot {self.pot}, the record pot_before {a['pot_before']}")

    def play(self, a):
        s, pid = a["seat"], a["prompt_id"]
        seat = self.seats.get(s)
        if seat is None:
            self.problems.append(f"{pid}: seat {s} was not dealt in")
            return
        if a["street"] != self.street:
            if STREET_CARDS.get(a["street"], -1) <= STREET_CARDS[self.street]:
                self.problems.append(f"{pid}: street {a['street']} after {self.street}")
            self.close_street()
            self.street = a["street"]
        top = max(x.street_in for x in self.seats.values())
        if self.street == "preflop":
            top = max(top, self.big_blind)
        self.compare(a, seat, top)
        seen = self.seen_by(seat)
        applied, amount = kind(a["applied"]["type"]), a["applied"].get("amount") or 0
        added, action = played(applied, amount, seat.street_in, top)
        if action is None:
            self.problems.append(f"{pid}: unknown applied action {a['applied']['type']!r}")
        if added < 0 or added > seat.stack:
            self.problems.append(f"{pid}: {applied} {amount} adds {added} chips to a stack of {seat.stack}")
            added = 0
        self.put(seat, added)
        seat.folded = seat.folded or applied == "FOLD"
        all_in = applied != "FOLD" and seat.stack == 0
        if applied == "ALL_IN" and not all_in:
            self.problems.append(f"{pid}: ALL_IN leaves {seat.stack} chips behind")
        self.remember(s, action, all_in)
        self.rows.append({**seen, "played_action": action, "chips_added": added, "street_total": seat.street_in,
                          "is_all_in": all_in})


def replay(h):
    r = Replay(h)
    for blind in sorted(h["blinds"], key=lambda b: b["seat"] != r.small):
        r.post(blind)
    for a in h["actions"]:
        r.play(a)
    r.close_street()
    return r
