from dataclasses import dataclass

RECORD_SCHEMA = 4
NO_ANSWER = ("timeout", "api_error")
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
    for k in h["result"]["net"]:
        if int(k) not in r.seats:
            r.problems.append(f"{h['hand_id']}: result.net names seat {k}, which was not dealt in")
    return r


def agrees(parsed, applied):
    if not parsed:
        return False
    p, t, amount = kind(parsed["action"]), kind(applied["type"]), applied.get("amount", 0)
    if p == "RAISE":
        return t in ("RAISE", "BET", "ALL_IN") and amount == parsed["amount"]
    if p == "CALL":
        return t in ("CALL", "ALL_IN")
    if p in ("FOLD", "CHECK", "ALL_IN"):
        return t == p
    return False


def system_text(systems, version):
    row = systems.get(version)
    return (row or {}).get("system_prompt") or ""


def same_move(a, b):
    if a is None or b is None:
        return a is None and b is None
    return (a["action"], a["amount"] or 0, a["reason"]) == (b["action"], b["amount"] or 0, b["reason"])


def check(hands, prompts_by_id, systems, seen, allow_empty_system_prompt=False):
    problems, empty = [], {}
    for h in hands:
        hid = h["hand_id"]
        if hid in seen:
            problems.append(f"{hid}: hand id appears twice")
        seen.add(hid)
        schema = h.get("schema")
        if schema != RECORD_SCHEMA or not isinstance(schema, int):
            problems.append(f"{hid}: record schema {schema!r}, only {RECORD_SCHEMA} is read")
            continue
        net = h["result"]["net"]
        if sum(net.values()) != 0:
            problems.append(f"{hid}: nets sum to {sum(net.values())}, not zero")
        aiev, names = h.get("aiev") or {}, set()
        for s in h["seats"]:
            if net.get(str(s["seat"])) is None:
                problems.append(f"{hid}: no net for seat {s['seat']}")
            if aiev.get(str(s["seat"])) is None:
                problems.append(f"{hid}: no all-in EV for seat {s['seat']}")
            if s["name"] in names:
                problems.append(f"{hid}: two seats are named {s['name']!r}")
            names.add(s["name"])
        for s in h["result"]["showdown"]:
            if not s.get("hand"):
                problems.append(f"{hid}: seat {s['seat']} shows a hand without a name")
        for a in h["actions"]:
            if a["prompt_id"] not in prompts_by_id:
                problems.append(f"{hid}: no prompt row for decision {a['prompt_id']}")
            if a["status"] == "ok" and not agrees(a["parsed"], a["applied"]):
                problems.append(f"{a['prompt_id']}: status ok but parsed {a['parsed']} and applied {a['applied']} disagree")
            answers = [None] + [at["parsed"] for at in a["attempts"] if at["problem_code"] not in NO_ANSWER]
            if a["attempts"] and not same_move(a["parsed"], answers[-1]):
                problems.append(f"{a['prompt_id']}: parsed {a['parsed']} is not the last answer's parsed {answers[-1]}")
            version = a.get("prompt_version") or h["config"]["prompt_version"]
            if not allow_empty_system_prompt and not system_text(systems, version):
                empty.setdefault(version, a["prompt_id"])
    for version, first in empty.items():
        problems.append(f"prompt_version {version} has an empty system prompt (first used by {first}); "
                        f"--allow-empty-system-prompt exports it anyway")
    return list(dict.fromkeys(problems))


def check_seats(h, r, seat_rows):
    problems = []
    net = {int(k): v for k, v in h["result"]["net"].items()}
    put_in = [seat.put_in for seat in r.seats.values()]
    for row in seat_rows:
        s = row["seat"]
        if row["net"] != net[s] or row["won"] - row["contributed"] != row["net"]:
            problems.append(f"{h['hand_id']}: seat {s} net {row['net']} differs from result.net {net[s]}")
        if row["won"] < 0:
            problems.append(f"{h['hand_id']}: seat {s} lost {-row['net']}, more than the {row['contributed']} it put in")
        most = sum(min(chips, row["contributed"]) for chips in put_in)
        if row["won"] > most:
            problems.append(f"{h['hand_id']}: seat {s} won {row['won']}, more than the {most} its {row['contributed']} chips could win")
        if r.seats[s].folded and row["won"] != 0:
            problems.append(f"{h['hand_id']}: seat {s} folded but result.net gives it {row['net']} for {row['contributed']} put in")
    return problems
