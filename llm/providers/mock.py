import os
import random

from schemas import DecisionRequest

REASON = "Mock provider: random legal action, no model was called."

_rng = random.Random(int(os.environ["MOCK_SEED"])) if os.getenv("MOCK_SEED") else random


def complete(request: DecisionRequest, messages: list[dict], timeout: float) -> dict:
    by_type = {a.type.replace("-", "_"): a for a in request.legal_actions}
    sizing = by_type.get("BET") or by_type.get("RAISE")

    options = [("CHECK", 70), ("BET", 30)] if "CHECK" in by_type else [("FOLD", 53), ("CALL", 32), ("RAISE", 12), ("ALL_IN", 3)]
    legal = [(a, w) for a, w in options if (sizing if a in ("BET", "RAISE") else a in by_type)]
    action = _rng.choices(*zip(*legal, strict=False))[0] if legal else "FOLD"

    amount = 0
    if sizing is not None and action in ("BET", "RAISE"):
        low, high = sizing.min, sizing.max
        amount = _rng.randint(low, min(high, low * 3))

    return {"raw": f"ACTION: {action}\nAMOUNT: {amount}\nREASON: {REASON}", "model": "mock", "usage": {}}


def get_spend() -> dict | None:
    return None
