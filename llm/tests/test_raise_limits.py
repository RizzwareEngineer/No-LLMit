import pytest
from fastapi.testclient import TestClient

import app
import decide
from conftest import preflop_request, short_raise_request, turn_check_request, turn_request
from fakes import ScriptedProvider

FACING = turn_request()
OPEN = turn_check_request()

LIMITS = [
    pytest.param(FACING, "raise", 199, None, "raise to 199 is below the minimum 200", id="raise one below the minimum"),
    pytest.param(FACING, "raise", 200, ("RAISE", 200), "", id="raise exactly the minimum"),
    pytest.param(FACING, "raise", 1130, ("RAISE", 1130), "", id="raise exactly the maximum"),
    pytest.param(FACING, "raise", 1131, None, "raise to 1,131 is above the maximum 1,130", id="raise one above the maximum"),
    pytest.param(FACING, "raise", 50000, None, "raise to 50,000 is above the maximum 1,130", id="raise far above the maximum"),
    pytest.param(OPEN, "bet", 9, None, "bet 9 is below the minimum 10", id="bet one below the minimum"),
    pytest.param(OPEN, "bet", 10, ("RAISE", 10), "", id="bet exactly the minimum"),
    pytest.param(OPEN, "bet", 1930, ("RAISE", 1930), "", id="bet exactly the maximum"),
    pytest.param(OPEN, "bet", 1931, None, "bet 1,931 is above the maximum 1,930", id="bet one above the maximum"),
    pytest.param(short_raise_request(), "raise", 150, ("ALL_IN", 150), "", id="raise to the all-in when only the all-in raise is legal"),
    pytest.param(short_raise_request(), "raise", 151, None, "the only bet or raise here is all-in 150", id="raise above the all-in when only the all-in raise is legal"),
]


def sized(word, amount):
    return f"ACTION: {word}\nAMOUNT: {amount}\nREASON: Sizing."


@pytest.mark.parametrize("request_,word,amount,played,refusal", LIMITS)
def test_the_legality_check_refuses_a_size_outside_the_range_and_accepts_its_ends(request_, word, amount, played, refusal):
    assert decide.check_legal({"status": "ok", "action": "RAISE", "amount": amount}, request_) == refusal


@pytest.mark.parametrize("request_,word,amount,played,refusal", LIMITS)
def test_a_size_outside_the_range_is_refused_by_the_service_and_asked_again_once(request_, word, amount, played, refusal):
    provider = ScriptedProvider(sized(word, amount), sized(word, amount))
    out = decide.decide(request_, provider)
    if played:
        assert ((out["action"], out["amount"]), out["status"], out["retried"], provider.count) == (played, "ok", False, 1)
    else:
        assert (out["status"], out["retried"], provider.count) == ("illegal", True, 2)
        assert refusal in out["retry_prompt"]


@pytest.mark.parametrize("request_,word,amount,played,refusal", [p for p in LIMITS if p.values[3] is None])
def test_a_size_outside_the_range_then_a_size_inside_plays_the_size_inside(request_, word, amount, played, refusal):
    low = next(a for a in request_.legal_actions if a.type in ("BET", "RAISE", "ALL-IN"))
    inside = low.min or low.amount
    provider = ScriptedProvider(sized(word, amount), sized(word, inside))
    out = decide.decide(request_, provider)
    assert (out["status"], out["retried"], provider.count) == ("ok", True, 2)
    assert out["amount"] == inside


def test_the_decide_route_answers_a_raise_above_the_maximum_twice_as_illegal(monkeypatch):
    provider = ScriptedProvider(sized("raise", 2058), sized("raise", 9000))
    monkeypatch.setattr(app, "complete", provider)
    body = TestClient(app.app).post("/decide", json=preflop_request().model_dump()).json()
    assert (body["status"], body["retried"], provider.count) == ("illegal", True, 2)
    assert "raise to 2,058 is above the maximum 2,057" in body["retry_prompt"]


def test_the_decide_route_plays_a_raise_of_exactly_the_maximum(monkeypatch):
    provider = ScriptedProvider(sized("raise", 2057))
    monkeypatch.setattr(app, "complete", provider)
    body = TestClient(app.app).post("/decide", json=preflop_request().model_dump()).json()
    assert (body["action"], body["amount"], body["status"], provider.count) == ("RAISE", 2057, "ok", 1)
