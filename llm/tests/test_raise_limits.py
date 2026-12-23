import pytest

import decide
from conftest import short_raise_request, short_stack_request, turn_check_request, turn_request, with_
from parsing import NOT_CHIPS, TWO_SIZES, Problem, Reply

FACING = turn_request()
OPEN = turn_check_request()


def move(action, amount=0):
    return Reply(action, amount)


LEGALITY = [
    pytest.param(FACING, move("RAISE", 199), Problem("below_min", "raise to 199 is below the minimum 200"), id="raise one below the minimum"),
    pytest.param(FACING, move("RAISE", 0), Problem("below_min", "raise to 0 is below the minimum 200"), id="raise to zero"),
    pytest.param(FACING, move("RAISE", 200), "RAISE", id="raise exactly the minimum"),
    pytest.param(FACING, move("RAISE", 1130), "RAISE", id="raise exactly the maximum"),
    pytest.param(FACING, move("RAISE", 1131), Problem("above_max", "raise to 1,131 is above the maximum 1,130"), id="raise one above the maximum"),
    pytest.param(FACING, move("RAISE", 50000), Problem("above_max", "raise to 50,000 is above the maximum 1,130"), id="raise far above the maximum"),
    pytest.param(OPEN, move("RAISE", 9), Problem("below_min", "bet 9 is below the minimum 10"), id="bet one below the minimum"),
    pytest.param(OPEN, move("RAISE", 10), "RAISE", id="bet exactly the minimum"),
    pytest.param(OPEN, move("RAISE", 1930), "RAISE", id="bet exactly the maximum"),
    pytest.param(OPEN, move("RAISE", 1931), Problem("above_max", "bet 1,931 is above the maximum 1,930"), id="bet one above the maximum"),
    pytest.param(OPEN, move("CHECK"), "CHECK", id="check with nothing to call"),
    pytest.param(OPEN, move("CALL"), Problem("nothing_to_call", "there is nothing to call"), id="call with nothing to call"),
    pytest.param(short_raise_request(), move("RAISE", 150), "ALL_IN", id="raise to the all-in when only the all-in raise is legal"),
    pytest.param(short_raise_request(), move("RAISE", 151), Problem("only_all_in", "the only bet or raise here is all-in 150"), id="raise above the all-in when only the all-in raise is legal"),
    pytest.param(short_raise_request(), move("RAISE", 140), Problem("only_all_in", "the only bet or raise here is all-in 150"), id="raise below the all-in when only the all-in raise is legal"),
    pytest.param(short_stack_request(), move("RAISE", 140), Problem("no_raise", "no bet or raise is legal here"), id="raise when no raise is legal"),
    pytest.param(with_(short_stack_request(), to_call=60), move("RAISE", 140), Problem("no_raise", "no bet or raise is legal here"), id="raise when the call is exactly the stack"),
    pytest.param(short_stack_request(), move("CHECK"), Problem("check_facing_bet", "there is 60 to call, so check is not legal"), id="check facing a bet that covers the stack"),
    pytest.param(with_(OPEN, legal_actions=[{"type": "RAISE", "min": 200, "max": 1130}, {"type": "BET", "min": 10, "max": 1930}]), move("RAISE", 9),
                 Problem("below_min", "bet 9 is below the minimum 10"), id="the bet's limits hold when a bet and a raise are both listed"),
    pytest.param(with_(OPEN, legal_actions=OPEN.legal_actions[:3]), move("ALL_IN"), Problem("not_legal", "all-in is not legal here"), id="all-in when no all-in is legal"),
    pytest.param(FACING, Reply("RAISE", problem=NOT_CHIPS), NOT_CHIPS, id="a size that is not chips"),
    pytest.param(short_raise_request(), Reply("RAISE", problem=NOT_CHIPS), Problem("only_all_in", "the only bet or raise here is all-in 150"), id="a size that is not chips when only the all-in raise is legal"),
    pytest.param(FACING, Reply(problem=TWO_SIZES), TWO_SIZES, id="a reply that could not be read"),
]


@pytest.mark.parametrize("request_,reply,judged", LEGALITY)
def test_the_legality_check_refuses_a_move_the_engine_did_not_list_and_accepts_the_ends_of_each_range(request_, reply, judged):
    assert decide.action_to_play(reply, request_) == judged
