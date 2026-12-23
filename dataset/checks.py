from replay import kind

RECORD_SCHEMA = 4
NO_ANSWER = ("timeout", "api_error")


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


def check_net_seats(h, r):
    return [f"{h['hand_id']}: result.net names seat {k}, which was not dealt in" for k in h["result"]["net"] if int(k) not in r.seats]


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
