import pytest

import decide
import parsing
from conftest import short_raise_request, short_stack_request, turn_check_request, turn_request, with_
from fakes import ScriptedProvider
from reply_corpus import second_round, third_round, well_formed
from reply_corpus.legality_table import INVALID, VALID

LEGAL_SETS = {
    "facing a bet": turn_request(),
    "nothing to call": turn_check_request(),
    "covered": short_stack_request(),
    "no raise": with_(turn_request(), legal_actions=[{"type": "FOLD"}, {"type": "CALL", "amount": 100}]),
    "only the all-in raise": short_raise_request(),
}
GOOD_ANSWER = {name: "ACTION: fold\nAMOUNT: 0\nREASON: Done." for name in LEGAL_SETS}


def valid_case(case):
    return pytest.param(*case, id=f"{case[0]} ({case[1]})")


@pytest.mark.parametrize("name,set_name,reply,intent,played", [valid_case(c) for c in VALID])
def test_a_valid_reply_is_played_as_exactly_its_one_action_after_one_call(name, set_name, reply, intent, played):
    provider = ScriptedProvider(reply)
    out = decide.decide(LEGAL_SETS[set_name], provider)
    assert (out["action"], out["amount"], out["status"], out["retried"], provider.count) == (*played, "ok", False, 1)


@pytest.mark.parametrize("name,set_name,reply,intent,played", [valid_case(c) for c in VALID])
def test_the_parser_reads_a_valid_reply_as_one_move_with_no_problem(name, set_name, reply, intent, played):
    parsed = parsing.parse_response(reply)
    assert (parsed["status"], parsed["problem"], parsed["size_problem"]) == ("ok", "", "")
    assert parsed["action"] in ("FOLD", "CHECK", "CALL", "RAISE", "ALL_IN")


@pytest.mark.parametrize("name,set_name,reply,intent,status,why", [valid_case(c) for c in INVALID])
def test_an_invalid_reply_is_refused_with_its_reason_asked_again_once_and_then_reported(name, set_name, reply, intent, status, why):
    provider = ScriptedProvider(reply, reply)
    out = decide.decide(LEGAL_SETS[set_name], provider)
    assert (out["status"], out["retried"], provider.count) == (status, True, 2)
    assert why in out["retry_prompt"]
    assert provider.calls[1]["messages"][-1]["content"] == out["retry_prompt"]
    assert provider.calls[1]["messages"][-2] == {"role": "assistant", "content": reply}


@pytest.mark.parametrize("name,set_name,reply,intent,status,why", [valid_case(c) for c in INVALID])
def test_an_invalid_reply_followed_by_a_valid_one_plays_the_valid_one(name, set_name, reply, intent, status, why):
    provider = ScriptedProvider(reply, GOOD_ANSWER[set_name])
    out = decide.decide(LEGAL_SETS[set_name], provider)
    assert (out["action"], out["amount"], out["status"], out["retried"], provider.count) == ("FOLD", 0, "ok", True, 2)


def test_the_table_covers_every_action_type_on_both_sides():
    played = {p[0] for *_, p in VALID}
    assert played == {"FOLD", "CHECK", "CALL", "RAISE", "ALL_IN"}
    refused = {intent if isinstance(intent, str) else "R" for _, _, _, intent, _, _ in INVALID}
    assert refused == {"N", "X", "C", "A", "R"}
    assert {status for *_, status, _ in INVALID} == {"unparseable", "illegal"}


def test_the_table_adds_replies_the_corpus_does_not_already_hold():
    held = {reply for _, reply, _ in second_round.CORPUS + third_round.CORPUS3 + well_formed.CORPUS4}
    replies = [c[2] for c in VALID + INVALID]
    assert not held & set(replies)
    assert len(replies) == len(set(replies))
