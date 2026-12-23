from dataclasses import dataclass

RECORD_SCHEMA = 4
NO_ANSWER = ("timeout", "api_error")
STREET_CARDS = {"preflop": 0, "flop": 3, "turn": 4, "river": 5}


def kind(action):
    if not action:
        return ""
    k = action.upper().replace("-", "_").replace(" ", "_")
    return "ALL_IN" if k in ("ALL_IN", "ALLIN") else k



@dataclass(frozen=True)
class Replay:
    rows: list
    contributed: dict
    blind: dict
    folded: set
    problems: list
    small: int | None
    returns: list[tuple[str, int, int]]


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


def replay(h):
    seats = {s["seat"]: s for s in h["seats"]}
    order = sorted(seats)
    pos = {s: seats[s]["position"] for s in order}
    stack = {s: seats[s]["stack_start"] for s in order}
    street_in = {s: 0 for s in order}
    total_in = {s: 0 for s in order}
    blind = {s: 0 for s in order}
    folded, history, rows, problems = set(), [], [], []
    returns: list[tuple[str, int, int]] = []
    hid = h["hand_id"]

    def put(s, chips):
        stack[s] -= chips
        street_in[s] += chips
        total_in[s] += chips

    def close_street():
        if len(street_in) < 2:
            return
        top, second = sorted(street_in.values(), reverse=True)[:2]
        if top > second:
            s = next(s for s in order if street_in[s] == top)
            put(s, second - top)
            returns.append((street, s, top - second))

    small = next((s for s in order if pos[s] == "SB"), None)
    if small is None:
        small = next((s for s in order if pos[s] == "BTN"), None)
    blinds = sorted(h["blinds"], key=lambda b: b["seat"] != small)
    for b in blinds:
        s = b["seat"]
        if s not in seats or b["amount"] < 0 or b["amount"] > stack[s]:
            problems.append(f"{hid}: blind of {b['amount']} from seat {s} does not fit the seat")
            continue
        put(s, b["amount"])
        blind[s] += b["amount"]
        history.append({"street": "preflop", "seat": s, "position": pos[s],
                        "action": "small_blind" if s == small else "big_blind",
                        "street_total": street_in[s], "is_all_in": stack[s] == 0})

    street = "preflop"
    for a in h["actions"]:
        s, pid = a["seat"], a["prompt_id"]
        if s not in seats:
            problems.append(f"{pid}: seat {s} was not dealt in")
            continue
        if a["street"] != street:
            if STREET_CARDS.get(a["street"], -1) <= STREET_CARDS[street]:
                problems.append(f"{pid}: street {a['street']} after {street}")
            close_street()
            street_in = {x: 0 for x in order}
            street = a["street"]
        top = max(street_in.values())
        if street == "preflop":
            top = max(top, h["config"]["big_blind"])
        if s in folded or stack[s] == 0:
            problems.append(f"{pid}: seat {s} acts after folding or going all-in")
        if stack[s] != a["stack_before"]:
            problems.append(f"{pid}: the replay has stack {stack[s]}, the record stack_before {a['stack_before']}")
        if top - street_in[s] != a["to_call"]:
            problems.append(f"{pid}: the replay has {top - street_in[s]} to call, the record {a['to_call']}")
        if sum(total_in.values()) != a["pot_before"]:
            problems.append(f"{pid}: the replay has pot {sum(total_in.values())}, the record pot_before {a['pot_before']}")
        others = [stack[x] for x in order if x != s and x not in folded]
        state = {
            "stacks_behind": [{"seat": x, "position": pos[x], "stack": stack[x], "in_hand": x not in folded} for x in order],
            "players_in_hand": sum(1 for x in order if x not in folded),
            "effective_stack": min(stack[s], max(others)) if others else None,
            "bets_this_street": sum(1 for e in history if e["street"] == street and e["action"] in ("bet", "raise")),
            "actions_before": [dict(e) for e in history],
            "street_in_before": street_in[s],
        }
        applied = kind(a["applied"]["type"])
        amount = a["applied"].get("amount") or 0
        added, action = played(applied, amount, street_in[s], top)
        if action is None:
            problems.append(f"{pid}: unknown applied action {a['applied']['type']!r}")
        if added < 0 or added > stack[s]:
            problems.append(f"{pid}: {applied} {amount} adds {added} chips to a stack of {stack[s]}")
            added = 0
        put(s, added)
        if applied == "FOLD":
            folded.add(s)
        all_in = applied != "FOLD" and stack[s] == 0
        if applied == "ALL_IN" and not all_in:
            problems.append(f"{pid}: ALL_IN leaves {stack[s]} chips behind")
        history.append({"street": street, "seat": s, "position": pos[s], "action": action,
                        "street_total": street_in[s], "is_all_in": all_in})
        rows.append({**state, "played_action": action, "chips_added": added, "street_total": street_in[s],
                     "is_all_in": all_in})
    close_street()
    for k in h["result"]["net"]:
        if int(k) not in seats:
            problems.append(f"{hid}: result.net names seat {k}, which was not dealt in")
    return Replay(rows=rows, contributed=total_in, blind=blind, folded=folded, problems=problems, small=small,
                  returns=returns)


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
    for row in seat_rows:
        s = row["seat"]
        if row["net"] != net[s] or row["won"] - row["contributed"] != row["net"]:
            problems.append(f"{h['hand_id']}: seat {s} net {row['net']} differs from result.net {net[s]}")
        if row["won"] < 0:
            problems.append(f"{h['hand_id']}: seat {s} lost {-row['net']}, more than the {row['contributed']} it put in")
        most = sum(min(chips, row["contributed"]) for chips in r.contributed.values())
        if row["won"] > most:
            problems.append(f"{h['hand_id']}: seat {s} won {row['won']}, more than the {most} its {row['contributed']} chips could win")
        if s in r.folded and row["won"] != 0:
            problems.append(f"{h['hand_id']}: seat {s} folded but result.net gives it {row['net']} for {row['contributed']} put in")
    return problems
