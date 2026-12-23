import random
import time

import pytest
from fastapi.testclient import TestClient

import app
import decide
import parsing
from conftest import short_raise_request, short_stack_request, turn_check_request, turn_request, with_
from fakes import FakeClock, ScriptedProvider
from providers import mock
from providers.openrouter import ProviderConnectTimeout, ProviderError

CALL = "ACTION: call\nAMOUNT: 0\nREASON: Odds."
CHECK = "ACTION: check\nAMOUNT: 0\nREASON: Free card."
FACING = turn_request()
OPEN = turn_check_request()
COVERED = short_stack_request()


def said(*replies, finish_reason="stop"):
    calls = []

    def complete(request, messages, timeout):
        calls.append(list(messages))
        return {"raw": replies[len(calls) - 1], "model": "m", "finish_reason": finish_reason}

    complete.calls = calls
    return complete


def play(request, reply, **kw):
    out = decide.decide(request, said(reply, **kw))
    assert (out.status, len(out.attempts)) == ("ok", 1), f"{reply!r}: {out.status}, {out.attempts[0].problem}"
    return out.action, out.amount


def missed(request, reply, why, **kw):
    out = decide.decide(request, said(reply, CHECK if request is OPEN else CALL, **kw))
    assert len(out.attempts) == 2, f"{reply!r} was played as {out.action} {out.amount}"
    question = out.attempts[1].retry_prompt
    assert question is not None and why in question, question
    assert (out.action, out.status) == ("CHECK" if request is OPEN else "CALL", "ok")


@pytest.mark.parametrize("reply", [
    "ACTION: raise\nAMOUNT: 300\nREASON: Value.",
    "action: raise\namount: 300\nreason: value",
    "**ACTION:** raise\n**AMOUNT:** 300\n**REASON:** Value.",
    "```\nACTION: `RAISE`\n- AMOUNT: 300\n* REASON: _Value_ bet.\n```",
    "1. ACTION: raise\n2. AMOUNT: 300\n3. REASON: value",
    "> ACTION: raise\n> AMOUNT: 300",
    "ACTION : raise\r\nAMOUNT : 300\r\nREASON : value\r\n",
    "ACTION: raise | AMOUNT: 300 | REASON: Value.",
    "ACTION: raise, AMOUNT: 300, REASON: value",
    "{ACTION: raise, AMOUNT: 300, REASON: value}",
    "ACTION: raise<br>AMOUNT: 300<br>REASON: Value.",
    "ACTION: raise,\nAMOUNT: 300,\nREASON: value",
    "ACTION:\nraise\nAMOUNT:\n300\nREASON:\nValue.",
    "ACTION: \"raise\"\nAMOUNT: \"300\"",
    "Let me think. He bets small, so a raise for value is right.\n\nACTION: raise\nAMOUNT: 300\nREASON: Value.\n\nGood luck!",
    "ACTION: raise\nAMOUNT: 300 | REASON: Value.",
    "REASON: Value.\nAMOUNT: 300\nACTION: raise",
    "AMOUNT: 300\nACTION: raise\nREASON: value",
    "ACTION: raise \u2014 AMOUNT: 300 \u2014 REASON: fold equity",
    "\U0001f525 ACTION: raise \U0001f525\nAMOUNT: 300 \U0001f4b0\nREASON: Value.",
    "ACTION:\u00a0raise\u200b\nAMOUNT:\u00a0300\x00\nREASON:\u00a0Odds.",
    "\ufeffACTION: raise\u3002\nAMOUNT: 300\u3002",
    "AC\u200bTION: raise\nAMOUNT: 300\nREASON: Value.",
    "ACTION: raise to\u00a0300\nREASON: Value.",
])
def test_the_three_fields_in_any_dress(reply):
    assert play(FACING, reply) == ("RAISE", 300)


def test_the_reason_is_kept_whole():
    out = decide.decide(FACING, said("ACTION: call\nAMOUNT: 0\nREASON: His likely reaction: fold to more pressure,\nso I keep the pot small.\n\nThanks."))
    assert out.reason == "His likely reaction: fold to more pressure,\nso I keep the pot small."
    assert decide.decide(FACING, said("ACTION: fold | AMOUNT: 0 | REASON: Not calling a raise with K4.")).reason == "Not calling a raise with K4."
    assert decide.decide(FACING, said("ACTION: call")).reason == ""
    assert decide.decide(FACING, said("ACTION: raise to 300\nAMOUNT:\nREASON: Value,\nand he folds often.")).reason == "Value,\nand he folds often."


@pytest.mark.parametrize("reply", [
    "**ACTION:** call\n**AMOUNT:** 0\n**REASON:** Pot odds.",
    "**ACTION: call**\n**AMOUNT: 0**\n**REASON: Pot odds.**",
    "```\nACTION: call\nAMOUNT: 0\nREASON: Pot odds.\n```",
    "ACTION: `call`\nAMOUNT: `0`\nREASON: `Pot odds.`",
    "ACTION: call\nAMOUNT: 0\nREASON:\n- Pot odds.",
])
def test_the_reason_comes_out_without_its_marks(reply):
    out = decide.decide(FACING, said(reply))
    assert (out.action, len(out.attempts), out.reason) == ("CALL", 1, "Pot odds.")


@pytest.mark.parametrize("line,want", [
    ("call", ("CALL", 0)), ("Call.", ("CALL", 0)), ("CALL!", ("CALL", 0)), ("call 100", ("CALL", 0)), ("call the all-in", ("CALL", 0)),
    ("call all-in", ("CALL", 0)), ("fold", ("FOLD", 0)), ("Fold.", ("FOLD", 0)),
    ("raise to 300", ("RAISE", 300)), ("raise 300", ("RAISE", 300)), ("RAISE: 300", ("RAISE", 300)), ("raise to $300", ("RAISE", 300)),
    ("raise to 300 chips", ("RAISE", 300)), ("raise to 300 (3x)", ("RAISE", 300)), ("bet 300", ("RAISE", 300)),
    ("all-in", ("ALL_IN", 0)), ("all in", ("ALL_IN", 0)), ("ALL_IN", ("ALL_IN", 0)), ("allin", ("ALL_IN", 0)), ("ALLIN!!", ("ALL_IN", 0)),
    ("all‑in", ("ALL_IN", 0)), ("all–in", ("ALL_IN", 0)), ("all in", ("ALL_IN", 0)),
    ("raise all-in", ("ALL_IN", 0)), ("bet all in 1,130", ("ALL_IN", 0)), ("go all-in", ("ALL_IN", 0)), ("going all in", ("ALL_IN", 0)),
    ("raise to all-in", ("ALL_IN", 0)), ("raise (all-in)", ("ALL_IN", 0)), ("all-in for 1,130 chips", ("ALL_IN", 0)), ("all in (1,130)", ("ALL_IN", 0)),
])
def test_a_move_and_its_wordings(line, want):
    assert play(FACING, f"ACTION: {line}\nREASON: x") == want


@pytest.mark.parametrize("line", [
    "calling", "Calling 100", "calls", "shove", "jam", "re-raise to 300", "I call", "check/fold",
    "call in position", "call instantly", "call the raise", "fold to his bet", "Fold, calling is too loose here",
    "call (not all-in)", "fold (not calling an all-in with this)", "all-in for value", "all-in, he is capped",
    "call would be too loose here, so I fold.", "all in all, calling is fine", "all-in call", "Fold? No. Call.",
    "fold, check, call, bet, raise or all-in", "check or bet small", "raise to 300 is tempting, but I will just call.",
    "call - actually all-in", "call, or rather shove", "call, no wait, folding", "call? no.", "call (no)",
    "Call it a bluff catch; I'm folding", "fold... actually calling", "Fold equity makes this a shove",
    "raise 200 more", "raise +200", "raise -300", "raise 300k", "bet 50 percent of the pot", "bet 12 times the big blind",
    "raise to 200–1,130", "raise (min 200) to 300",
    "call because " + "the pot odds are 3.5 to 1 and his range is polar, " * 7 + "so in the end I fold.",
])
def test_anything_else_on_the_action_line_is_a_miss(line):
    missed(FACING, f"ACTION: {line}\nAMOUNT: 300\nREASON: x", "the ACTION line must be only the move")


def test_call_the_all_in_is_a_call_so_it_never_shoves_over_a_smaller_bet():
    assert play(COVERED, "ACTION: call all-in\nAMOUNT: 60") in (("CALL", 0), ("ALL_IN", 0))
    assert play(FACING, "ACTION: call the all-in\nAMOUNT: 100") == ("CALL", 0)
    no_raise = with_(FACING, legal_actions=[{"type": "FOLD"}, {"type": "CALL", "amount": 100}])
    assert play(no_raise, "ACTION: call all-in")[0] == "CALL"


@pytest.mark.parametrize("request_,reply,want", [
    (FACING, "ACTION: fold\nAMOUNT: 0\nREASON: Facing this action: raise to 300 from a tight player, my hand is too weak.", ("FOLD", 0)),
    (FACING, "ACTION: call\nAMOUNT: 0\nREASON: Odds.\nALTERNATIVE ACTION: raise to 300", ("CALL", 0)),
    (FACING, "ACTION: fold\nAMOUNT: 0\nREASON: Weak.\n\nPlayer 1 (SB): ACTION: raise to 400", ("FOLD", 0)),
    (OPEN, "ACTION: check\nAMOUNT: 0\nREASON: Pot control after the flop action: bet 40, call.", ("CHECK", 0)),
    (FACING, "ACTION: fold\nAMOUNT: 0\nREASON: Q-high cannot continue.\n\nSummary:\n- Villain action: all-in\n- My equity: about 20%", ("FOLD", 0)),
    (COVERED, "ACTION: fold\nAMOUNT: 0\nREASON: Q-high cannot continue.\n\nSummary:\n- Villain action: all-in", ("FOLD", 0)),
    (FACING, "ACTION: raise\nAMOUNT: 300\nREASON: Value. If he shoves, next action: fold.", ("RAISE", 300)),
    (FACING, "ACTION: raise to 300\nREASON: The call amount: 250 is poor value, so I raise instead.", ("RAISE", 300)),
    (FACING, "Thinking: ACTION: CALL would be fine but I prefer pressure.\n\nACTION: RAISE\nAMOUNT: 300\nREASON: Take it down now.", ("RAISE", 300)),
    (FACING, "ACTION: call\nAMOUNT: 0\nREASON: Odds.\n\nSo, to repeat:\nACTION: call", ("CALL", 0)),
])
def test_a_label_counts_only_at_the_start_of_a_line(request_, reply, want):
    assert play(request_, reply) == want


@pytest.mark.parametrize("request_,reply", [
    (FACING, "ACTION: raise\nAMOUNT: 600\nREASON: Big.\n\nOn reflection that is too much.\nACTION: raise to 250"),
    (FACING, "ACTION: fold\nAMOUNT: 0\nREASON: Considered alternatives.\n- Action: call (too loose)"),
    (FACING, "ACTION: fold\nAMOUNT: 0\nREASON: Weak.\n> ACTION: call\n> (what a looser player would do)"),
    (OPEN, "ACTION: check\nAMOUNT: 0\nREASON: Pot control.\n\nIf he bets 100:\nACTION: call\nAMOUNT: 0"),
    (FACING, "ACTION: raise\nAMOUNT: 300\nREASON: Value.\n\nIf he shoves:\nACTION: fold"),
    (FACING, "ACTION: call\nAMOUNT: 0\nREASON: Odds.\n\nPlayer 1 (SB) checks the river.\nACTION: bet\nAMOUNT: 200"),
    (FACING, "ACTION: call\nAMOUNT: 0\nREASON: Odds.\n\nExample of a bad reply:\nACTION: raise to 300"),
    (FACING, "ACTION: call\nAMOUNT: 0\n\nPrevious streets:\n- ACTION: raise 30 (me, preflop)\n- ACTION: call 40 (me, flop)"),
])
def test_two_action_lines_that_differ_are_a_miss_because_a_draft_and_an_answer_look_the_same(request_, reply):
    missed(request_, reply, "the reply must hold one ACTION line")


@pytest.mark.parametrize("amount,chips", [
    ("300", 300), ("$1,130", 1130), ("raise to 300", 300), ("300 chips", 300), ("300 total", 300), ("300.", 300),
    ("300.00", 300), ("300 (3x)", 300), ("300 (30 BB)", 300), ("300,", 300), ("(300)", 300), ("~300", 300), ("300 \U0001f4b0", 300),
])
def test_a_plain_size_is_read(amount, chips):
    assert play(FACING, f"ACTION: raise\nAMOUNT: {amount}\nREASON: Value.") == ("RAISE", chips)


@pytest.mark.parametrize("amount", [
    "30 BB", "30bb", "30 big blinds", "12.5 BB", "22.5BB", "12 BBs", "12bbs", "15 big-blinds", "30 blinds", "3x", "12×BB = 120",
    "75% pot, 130", "2.5x = 250", "2*60 = 120", "2*60", "170 * 0.7 = 119", "pot is 170, so 113 (two thirds)", "half pot (85)",
    "112,5", "1 200", pytest.param("20.000", id="20.000 may be twenty or twenty thousand"), "200 more, 300 total", "200 more", "+200", "-300", "\u2212300", "300k", "300 USD", "about 300", "300 (3x the bet)",
    "120 " * 80,
])
def test_a_size_that_is_not_one_number_of_chips_is_a_miss(amount):
    missed(OPEN, f"ACTION: bet\nAMOUNT: {amount}\nREASON: Value.", "AMOUNT must be")


def test_two_sizes_must_agree():
    assert play(FACING, "ACTION: raise to 300\nAMOUNT: 300") == ("RAISE", 300)
    missed(FACING, "ACTION: raise to 300\nAMOUNT: 200\nREASON: That is 200 more than his bet.", "two different sizes")
    missed(FACING, "ACTION: raise\nAMOUNT: 300\nAMOUNT: 400", "two different sizes")
    missed(FACING, "ACTION: raise to 300\nAMOUNT: all-in", "two different sizes")


def test_a_bet_needs_a_size():
    missed(FACING, "ACTION: raise\nREASON: The amount: 300 gives him 2 to 1.", "needs its size on the AMOUNT line")
    assert play(FACING, "ACTION: raise\nAMOUNT: all-in\nREASON: Max pressure.")[0] == "ALL_IN"
    assert play(FACING, "ACTION: raise\nAMOUNT: all-in (1,130)")[0] == "ALL_IN"


@pytest.mark.parametrize("amount", ["n/a, just calling", "none, I am calling", "-, not a raise", "zero, nothing to add", "10 BB", ""])
def test_a_call_has_no_size_to_get_wrong(amount):
    assert play(FACING, f"ACTION: call\nAMOUNT: {amount}\nREASON: Odds.")[0] == "CALL"


def test_a_move_without_a_size_carries_no_amount():
    assert play(FACING, "ACTION: fold\nAMOUNT: 500") == ("FOLD", 0)
    assert play(FACING, "ACTION: call\nAMOUNT: 5000") == ("CALL", 0)
    assert play(FACING, "ACTION: call\nAMOUNT: 99999999999999999999999") == ("CALL", 0)


def test_an_absurd_number_fits_the_engine():
    for amount in ("9999999999", "999999999999999", "99999999999999999999999"):
        missed(FACING, f"ACTION: raise\nAMOUNT: {amount}", "raise to 2,000,000,000 is above the maximum 1,130")


def test_of_two_unusable_sizes_the_amount_line_is_the_one_the_model_is_told_about():
    missed(FACING, "ACTION: raise 3x\nAMOUNT: about 4\nREASON: Value.", "AMOUNT must be one whole number of chips")


def test_a_bare_move_is_an_answer_only_alone():
    assert play(FACING, "Call") == ("CALL", 0)
    assert play(FACING, "- call") == ("CALL", 0)
    assert play(FACING, "RAISE: 300") == ("RAISE", 300)
    assert play(FACING, "```text\nCall\n```") == ("CALL", 0)
    assert play(FACING, "all in\n") == ("ALL_IN", 0)
    assert play(FACING, "Call 100\nREASON: Odds.") == ("CALL", 0)
    for reply in ["Call. The pot odds are good.", "Fold - too weak to continue.", "Call.\n\nActually no, fold.", "Fold?\nNo - call.",
                  "RAISE: 300\nValue.", "Call\n\nFolding would be a mistake at these odds.", "Folding is too weak here, so I call.",
                  "Options:\n- Fold: too tight\n- Call: good odds\n\nI call.", "All-in would be reckless here.\nI fold.",
                  "Checking the pot odds first.\nI bet 120.", "Call me crazy but I am folding.", "", "   \n\n", "?!"]:
        missed(FACING, reply, "no ACTION line was found")


def test_a_cut_off_reply_must_end_with_its_reason():
    for reply in ["Let me think it through. ACTION: fold would be too weak with top pair, so the better line is to raise to",
                  "ACTION: bet\nAMOUNT: 12", "REASON: Value bet.\nACTION: bet\nAMOUNT: 12", "ACTION: bet\nREASON: Value against worse.\nAMOUNT: 12",
                  "ACTION: bet | REASON: Value.\nAMOUNT: 12"]:
        missed(OPEN, reply, "the reply was cut off before it finished", finish_reason="length")
    whole = "ACTION: bet\nAMOUNT: 120\nREASON: Value, and the rest of this sentence was cu"
    assert play(OPEN, whole, finish_reason="length") == ("RAISE", 120)
    assert play(OPEN, "ACTION: bet | AMOUNT: 120 | REASON: Value, and the rest was cu", finish_reason="length") == ("RAISE", 120)
    assert play(OPEN, "REASON: Value bet.\nACTION: bet\nAMOUNT: 12") == ("RAISE", 12)


def test_a_reply_too_long_to_be_three_lines_is_a_miss():
    filler = "The pot odds matter here. " * 800
    missed(OPEN, filler + "\nACTION: bet\nAMOUNT: 120\nREASON: Two thirds of the pot.", "the reply must be three short lines")


def test_the_service_never_answers_500_for_a_reply_and_a_parser_failure_is_never_the_models_miss(monkeypatch):
    client = TestClient(app.app, raise_server_exceptions=False)
    monkeypatch.setattr(decide, "time", FakeClock())
    monkeypatch.setattr(app, "complete", said("Call, the price is right.", CALL))
    res = client.post("/decide", json=FACING.model_dump())
    assert (res.status_code, res.json()["status"], len(res.json()["attempts"])) == (200, "ok", 2)
    for failure, status in ((ProviderError("429 Too Many Requests"), "api_error"), (ProviderConnectTimeout("connect"), "timeout")):
        monkeypatch.setattr(app, "complete", ScriptedProvider(failure, failure, failure))
        res = client.post("/decide", json=FACING.model_dump())
        assert (res.status_code, res.json()["status"], res.json()["error"]) == (200, status, str(failure))
    monkeypatch.setattr(app, "complete", said(CALL))
    monkeypatch.setattr(decide, "parse_response", lambda text: 1 / 0)
    res = client.post("/decide", json=FACING.model_dump())
    assert (res.status_code, res.json()["status"], len(res.json()["attempts"])) == (200, "service_error", 1)
    attempt = res.json()["attempts"][0]
    assert (attempt["problem_code"], attempt["problem"], attempt["raw"]) == ("parser_error", "parser: division by zero", CALL)
    parses = []
    monkeypatch.setattr(app, "complete", said(CHECK, CALL))
    monkeypatch.setattr(decide, "parse_response", lambda text: parsing.parse_response(text) if not parses.append(text) and len(parses) == 1 else 1 / 0)
    res = client.post("/decide", json=FACING.model_dump())
    assert (res.json()["status"], len(res.json()["attempts"]), res.json()["action"]) == ("service_error", 2, None)


def test_no_reply_makes_the_parser_slow():
    replies = ["ACTION: call" + " " * 19_000, "ACTION: call" + "\t" * 19_000 + "x", "\n" * 19_000, "call" + " " * 19_000 + "x",
               "ACTION: raise\nAMOUNT: " + "9" * 19_000, "ACTION: " + "(" * 19_000, "- " * 9_000, "ACTION: call " + "!- " * 6_000,
               "ACTION:" * 2_800, "REASON:" * 2_800, "*" * 19_000, "\r\n" * 9_000, "ACTION: raise to " + "1," * 140,
               "ACTION: all in" + " for" * 70, "AMOUNT: " + "(1,130) " * 30 + "\nACTION: raise", "x" * 100_000]
    for reply in replies:
        start = time.process_time()
        parsing.parse_response(reply)
        assert time.process_time() - start < 0.1, reply[:30]


@pytest.mark.parametrize("request_", [FACING, OPEN, COVERED, short_raise_request(),
                                      with_(FACING, legal_actions=[{"type": "FOLD"}, {"type": "CALL", "amount": 100}]),
                                      with_(FACING, stack=450, legal_actions=[
                                          {"type": "FOLD"}, {"type": "CALL", "amount": 100},
                                          {"type": "RAISE", "min": 200, "max": 450}, {"type": "ALL-IN", "amount": 450}]),
                                      pytest.param(with_(FACING, legal_actions=[
                                          {"type": "FOLD"}, {"type": "CALL", "amount": 100}, {"type": "RAISE", "min": 200, "max": 200}]),
                                          id="a raise whose maximum equals its minimum")])
def test_mock_only_picks_legal_actions(request_):
    random.seed(1)
    outs = [decide.decide(request_, mock.complete) for _ in range(400)]
    assert not [o for o in outs if len(o.attempts) > 1 or o.status != "ok"]
