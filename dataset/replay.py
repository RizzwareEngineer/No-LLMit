from dataclasses import dataclass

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
    anomaly: bool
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
    returned = {s: 0 for s in order}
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
            returned[s] += top - second
            returns.append((street, s, top - second))

    small = next((s for s in order if pos[s] == "SB"), None)
    if small is None:
        small = next((s for s in order if pos[s] == "BTN"), None)
    blinds = sorted(h.get("blinds") or [], key=lambda b: b["seat"] != small)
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
    live = [s for s in order if s not in folded]
    if len(live) == 1:
        covered = total_in[live[0]] + returned[live[0]]
        for s in order:
            extra = total_in[s] - covered
            if extra > 0:
                put(s, -extra)
                returned[s] += extra
                returns.append((street, s, extra))

    net = {int(k): v for k, v in h["result"]["net"].items()}
    for k in net:
        if k not in seats:
            problems.append(f"{hid}: result.net names seat {k}, which was not dealt in")
    contributed = dict(total_in)
    anomaly = any(net.get(s, 0) + contributed[s] < 0 for s in order)
    if anomaly:
        contributed = {s: total_in[s] + returned[s] for s in order}
    return Replay(rows=rows, contributed=contributed, blind=blind, folded=folded, anomaly=anomaly, problems=problems,
                  small=small, returns=returns)


def agrees(parsed, applied):
    if not parsed:
        return False
    p, t, amount = kind(parsed.get("action")), kind(applied["type"]), applied.get("amount") or 0
    if p == "RAISE":
        return t in ("RAISE", "BET", "ALL_IN") and amount == parsed.get("amount")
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
    return (a.get("action"), a.get("amount") or 0, a.get("reason") or "") == (b.get("action"), b.get("amount") or 0, b.get("reason") or "")


def check(hands, prompts_by_id, systems, seen, allow_empty_system_prompt=False):
    problems, empty = [], {}
    for h in hands:
        hid = h["hand_id"]
        if hid in seen:
            problems.append(f"{hid}: hand id appears twice")
        seen.add(hid)
        net = h["result"]["net"]
        if sum(net.values()) != 0:
            problems.append(f"{hid}: nets sum to {sum(net.values())}, not zero")
        for a in h["actions"]:
            if a["prompt_id"] not in prompts_by_id:
                problems.append(f"{hid}: no prompt row for decision {a['prompt_id']}")
            if h.get("schema", 1) >= 2 and a["status"] == "ok" and not agrees(a.get("parsed"), a["applied"]):
                problems.append(f"{a['prompt_id']}: status ok but parsed {a.get('parsed')} and applied {a['applied']} disagree")
            final = (a.get("attempts") or [None])[-1]
            if h.get("schema", 1) >= 2 and final is not None and not same_move(a.get("parsed"), final.get("parsed")):
                problems.append(f"{a['prompt_id']}: parsed {a.get('parsed')} is not the final attempt's parsed {final.get('parsed')}")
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
        if row["net"] != net.get(s, 0) or row["won"] - row["contributed"] != row["net"]:
            problems.append(f"{h['hand_id']}: seat {s} net {row['net']} differs from result.net {net.get(s, 0)}")
        if row["won"] < 0:
            problems.append(f"{h['hand_id']}: seat {s} lost {-row['net']}, more than the {row['contributed']} it put in")
        if s in r.folded and row["won"] != 0:
            problems.append(f"{h['hand_id']}: seat {s} folded but result.net gives it {row['net']} for {row['contributed']} put in")
    return problems
