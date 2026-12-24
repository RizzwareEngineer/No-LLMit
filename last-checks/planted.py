import json
import shutil
import subprocess
import sys
from pathlib import Path

RULES = [
    ("the odd chip goes to the last winner", "game/pot.go", "if k < pot.Amount%len(seats) {", "if len(seats)-1-k < pot.Amount%len(seats) {"),
    ("chips of folded players above the last pot are lost", "game/pot.go", "pots[len(pots)-1].Amount += c - prev", "pots[len(pots)-1].Amount += 0 * (c - prev)"),
    ("a full raise by one chip less reopens the betting", "game/action.go", "total-p.CurrentBet < gs.MinRaise", "total-p.CurrentBet < gs.MinRaise-1"),
    ("the smallest raise forgets the last one", "game/action.go", "gs.MinRaise = max(gs.MinRaise, total-gs.CurrentBet)", "gs.MinRaise = max(gs.Stakes.BigBlind, total-gs.CurrentBet)"),
    ("three of a kind ignores the second kicker", "game/hand.go", "topRanks(all&^(1<<t), 2, &top)", "topRanks(all&^(1<<t), 1, &top)"),
    ("A2345 is no straight", "game/hand.go", "mask&wheel == wheel", "mask&wheel == 0"),
    ("the blinds of two players are swapped", "game/game.go", "if gs.nextSeat(small, Player.InHand) == gs.ButtonIdx {", "if gs.nextSeat(small, Player.InHand) == -5 {"),
    ("a small chance is shown as 2 instead of 1", "stats/chance.go", "out[i] = 1", "out[i] = 2"),
    ("a shared pot is not divided in the expected winnings", "stats/equity.go", "float64(p.Amount) / float64(len(s.best))", "float64(p.Amount) / float64(min(len(s.best), 1))"),
    ("the stack in the request is the stack before the street", "api/turn.go", "Stack:        you.Stack,", "Stack:        you.Stack + you.CurrentBet,"),
    ("a bet is told as a bet", "api/turn.go", 'action = "raise"', 'action = "bet"'),
    ("the pot after a street is told one move late", "api/turn.go", "pot = m.Pot\n\t\t\tnext++", "next++\n\t\t\tpot = gs.Moves[next-1].Pot - 1"),
]
MODEL = [
    ("a hyphen instead of a dash in the prompt", "prompts.py", "\u2013{_n(sizing.max)}", "-{_n(sizing.max)}"),
    ("two sizes, one of them all-in, are taken", "parsing.py", "elif shove or len(chips) > 1:", "elif len(chips) > 1:"),
    ("lines above the move always count", "parsing.py", "if len(actions) == 1:", "if len(actions) >= 1:"),
    ("a reply that was cut off is played", "decide.py", "and not reply.complete:", "and not reply.complete and False:"),
    ("the smallest raise is refused", "decide.py", "if amount < sizing.min:", "if amount <= sizing.min:"),
    ("a timeout after a bad reply hides the bad reply", "decide.py", "if turn is None or verdict.status not in NO_ANSWER:", "if True:"),
]


def plant(root, name, old, new):
    path = root / name
    text = path.read_text(encoding="utf-8")
    assert text.count(old) >= 1, (name, old)
    path.write_text(text.replace(old, new, 1), encoding="utf-8")
    return lambda: path.write_text(text, encoding="utf-8")


def rules(root):
    bad = 0
    for title, name, old, new in RULES:
        back = plant(root / "new", name, old, new)
        built = subprocess.run(["go", "build", "-o", "planted", "."], cwd=root, capture_output=True, text=True)
        if built.returncode:
            print("NOT BUILT", title, built.stderr[:400])
            bad += 1
        else:
            try:
                run = subprocess.run(["./planted"], cwd=root, capture_output=True, text=True, env={"QUICK": "1", "PATH": "/usr/bin"}, timeout=90)
            except subprocess.TimeoutExpired:
                print("HUNG    ", title)
                bad += 1
                back()
                continue
            lines = [l for l in run.stdout.splitlines() if l.startswith(("hands ", "DIFFERENCES"))]
            print("seen    " if run.returncode else "NOT SEEN", title, "|", " ".join(" ".join(l.split()) for l in lines))
            bad += run.returncode == 0
        back()
    return bad


def model(root, requests, few):
    bad = 0
    lines = Path(requests).read_text(encoding="utf-8").splitlines()[:few]
    Path("few.jsonl").write_text("\n".join(lines) + "\n", encoding="utf-8")
    here = Path(__file__).parent
    def run(llm, out):
        return subprocess.run([sys.executable, str(here / "twice_decisions.py"), str(llm), str(root / "llm/tests"), "few.jsonl", out, "7"], capture_output=True, text=True)
    run(Path("live/llm"), "few-live.jsonl").check_returncode()
    for title, name, old, new in [("nothing planted", "prompts.py", "STREET_TITLES", "STREET_TITLES")] + MODEL:
        back = plant(root / "llm", name, old, new)
        done = run(root / "llm", "few-new.jsonl")
        back()
        if done.returncode:
            print("NOT RUN", title, done.stderr[-400:])
            bad += 1
            continue
        compared = subprocess.run([sys.executable, str(here / "twice_compare.py"), "few-live.jsonl", "few-new.jsonl"], capture_output=True, text=True)
        line = next(l for l in compared.stdout.splitlines() if l.startswith("turns "))
        planted = title != "nothing planted"
        good = bool(compared.returncode) == planted
        print(("seen    " if planted else "same    ") if good else "NOT SEEN" if planted else "DIFFERENT", title, "|", line)
        bad += not good
    return bad


sys.exit(1 if (rules(Path(sys.argv[2])) if sys.argv[1] == "rules" else model(Path(sys.argv[2]), sys.argv[3], 20000)) else 0)
