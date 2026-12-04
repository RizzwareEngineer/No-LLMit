import pytest

import decide
from conftest import short_raise_request, short_stack_request, turn_check_request, turn_request, with_

FACING = turn_request()
OPEN = turn_check_request()


def move(action, amount=0, **kw):
    return {"status": "ok", "action": action, "amount": amount, **kw}


LEGALITY = [
    pytest.param(FACING, move("RAISE", 199), decide.PROBLEM_BELOW_MIN, "raise to 199 is below the minimum 200", id="raise one below the minimum"),
    pytest.param(FACING, move("RAISE", 0), decide.PROBLEM_BELOW_MIN, "raise to 0 is below the minimum 200", id="raise to zero"),
    pytest.param(FACING, move("RAISE", 200), None, "", id="raise exactly the minimum"),
    pytest.param(FACING, move("RAISE", 1130), None, "", id="raise exactly the maximum"),
    pytest.param(FACING, move("RAISE", 1131), decide.PROBLEM_ABOVE_MAX, "raise to 1,131 is above the maximum 1,130", id="raise one above the maximum"),
    pytest.param(FACING, move("RAISE", 50000), decide.PROBLEM_ABOVE_MAX, "raise to 50,000 is above the maximum 1,130", id="raise far above the maximum"),
    pytest.param(OPEN, move("RAISE", 9), decide.PROBLEM_BELOW_MIN, "bet 9 is below the minimum 10", id="bet one below the minimum"),
    pytest.param(OPEN, move("RAISE", 10), None, "", id="bet exactly the minimum"),
    pytest.param(OPEN, move("RAISE", 1930), None, "", id="bet exactly the maximum"),
    pytest.param(OPEN, move("RAISE", 1931), decide.PROBLEM_ABOVE_MAX, "bet 1,931 is above the maximum 1,930", id="bet one above the maximum"),
    pytest.param(OPEN, move("CHECK"), None, "", id="check with nothing to call"),
    pytest.param(OPEN, move("CALL"), decide.PROBLEM_NOTHING_TO_CALL, "there is nothing to call", id="call with nothing to call"),
    pytest.param(short_raise_request(), move("RAISE", 150), None, "", id="raise to the all-in when only the all-in raise is legal"),
    pytest.param(short_raise_request(), move("RAISE", 151), decide.PROBLEM_ONLY_ALL_IN, "the only bet or raise here is all-in 150", id="raise above the all-in when only the all-in raise is legal"),
    pytest.param(short_raise_request(), move("RAISE", 140), decide.PROBLEM_ONLY_ALL_IN, "the only bet or raise here is all-in 150", id="raise below the all-in when only the all-in raise is legal"),
    pytest.param(short_stack_request(), move("RAISE", 140), decide.PROBLEM_NO_RAISE, "no bet or raise is legal here", id="raise when no raise is legal"),
    pytest.param(short_stack_request(), move("CHECK"), decide.PROBLEM_CHECK_FACING_BET, "there is 60 to call, so check is not legal", id="check facing a bet that covers the stack"),
    pytest.param(with_(OPEN, legal_actions=OPEN.legal_actions[:3]), move("ALL_IN"), decide.PROBLEM_NOT_LEGAL, "all-in is not legal here", id="all-in when no all-in is legal"),
    pytest.param(OPEN, move("FOLD", status="unparseable", problem="something new"), decide.PROBLEM_UNREADABLE, "something new", id="a parse problem with no code"),
]


@pytest.mark.parametrize("request_,parsed,code,refusal", LEGALITY)
def test_the_legality_check_refuses_a_move_the_engine_did_not_list_and_accepts_the_ends_of_each_range(request_, parsed, code, refusal):
    assert decide.legality(parsed, request_) == (code, refusal)
