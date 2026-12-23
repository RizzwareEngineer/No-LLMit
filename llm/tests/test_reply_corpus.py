import decide
from conftest import short_raise_request, short_stack_request, turn_check_request, turn_request, with_
from reply_corpus.second_round import CORPUS
from reply_corpus.third_round import CORPUS3
from reply_corpus.well_formed import CORPUS4

SETS = {
    "facing a bet": turn_request(),
    "nothing to call": turn_check_request(),
    "covered": short_stack_request(),
    "no raise": with_(turn_request(), legal_actions=[{"type": "FOLD"}, {"type": "CALL", "amount": 100}]),
    "only the all-in raise": short_raise_request(),
}
ALL_IN = {"facing a bet": 1130, "nothing to call": 1930, "covered": 65, "only the all-in raise": 150}
LEGAL = {"facing a bet": "FCRA", "nothing to call": "FXRA", "covered": "FCA", "no raise": "FC", "only the all-in raise": "FCA"}
SIZES = {"facing a bet": (200, 1130), "nothing to call": (10, 1930)}
SAYS_RAISE_1130 = {"ACTION: raise\nAMOUNT: 1,130\nREASON: Shove.", "ACTION: raise\nAMOUNT: 1130 (all-in)\nREASON: Shove.",
                   "ACTION: raise\nAMOUNT: 1,130 (all-in)\nREASON: Shove."}


def meant(intent, name):
    if intent == "N":
        return None
    if not isinstance(intent, str):
        n = intent[1]
        if name in SIZES and SIZES[name][0] <= n <= SIZES[name][1]:
            return ("ALL_IN",) if n == ALL_IN[name] else ("RAISE", n)
        return ("ALL_IN",) if name == "only the all-in raise" and n == 150 else None
    if intent == "A":
        return ("ALL_IN",) if "A" in LEGAL[name] else None
    if intent == "C":
        return ("ALL_IN",) if name == "covered" else ("CALL",) if "C" in LEGAL[name] else None
    if intent == "X":
        return ("CHECK",) if "X" in LEGAL[name] else None
    return ("FOLD",)


def play(request, reply, name):
    calls = []

    def complete(r, messages, timeout):
        calls.append(1)
        return {"raw": reply if len(calls) == 1 else "(no answer)", "model": "m", "usage": {}, "finish_reason": "stop"}

    out = decide.decide(request, complete)
    if out["status"] != "ok" or out["retried"]:
        return None
    if out["action"] == "RAISE":
        return ("ALL_IN",) if out["amount"] == ALL_IN.get(name) else ("RAISE", out["amount"])
    return ("ALL_IN",) if out["action"] == "CALL" and name == "covered" else (out["action"],)


def test_no_reply_is_played_as_another_move():
    wrong = []
    for _, reply, intent in CORPUS + CORPUS3 + CORPUS4:
        for name, request in SETS.items():
            got = play(request, reply, name)
            if got is not None and got != meant(intent, name) and not (reply in SAYS_RAISE_1130 and name == "nothing to call"):
                wrong.append((reply, name, got))
    assert not wrong, f"{len(wrong)} played as another move, e.g. {wrong[:3]}"


def unread(corpus, wanted_style):
    return [(reply, name) for style, reply, intent in corpus if style == wanted_style for name, request in SETS.items()
            if meant(intent, name) is not None and play(request, reply, name) != meant(intent, name)]


def test_a_well_formed_reply_is_always_read():
    missed = unread(CORPUS4, "ord")
    assert not missed, f"{len(missed)} well-formed replies not read, e.g. {missed[:3]}"


def test_a_markdown_reply_is_always_read_unless_it_is_a_table():
    refused_on_purpose = "| ACTION | call |\n|---|---|\n| AMOUNT | 0 |\n| REASON | odds |"
    assert unread(CORPUS, "markdown") == [(refused_on_purpose, name) for name in SETS if meant("C", name)]
