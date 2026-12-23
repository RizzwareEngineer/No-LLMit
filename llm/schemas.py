from typing import Annotated

from pydantic import BaseModel, BeforeValidator, ConfigDict


def refuse_text(value: object) -> object:
    if isinstance(value, str):
        raise ValueError("a count or a cost is a number, not text")
    return value


Count = Annotated[int, BeforeValidator(refuse_text)]
Cost = Annotated[float, BeforeValidator(refuse_text)]


class Seat(BaseModel):
    seat: int
    position: str
    stack: int


class StreetAction(BaseModel):
    seat: int
    action: str
    amount: int = 0


class Street(BaseModel):
    street: str
    board: list[str] = []
    pot: int = 0
    actions: list[StreetAction] = []


class LegalAction(BaseModel):
    type: str
    amount: int = 0
    min: int = 0
    max: int = 0


class DecisionRequest(BaseModel):

    player_name: str
    small_blind: int
    big_blind: int
    seats: list[Seat]
    streets: list[Street]
    seat: int
    position: str
    hole_cards: list[str]
    pot: int
    to_call: int
    stack: int
    legal_actions: list[LegalAction]


class ParsedMove(BaseModel):
    action: str
    amount: int | None = None
    reason: str = ""


class Attempt(BaseModel):
    attempt: int
    retry_prompt: str | None = None
    raw: str | None = None
    reasoning: str | None = None
    parsed: ParsedMove | None = None
    stated_action: str | None = None
    problem_code: str | None = None
    problem: str | None = None
    finish_reason: str | None = None
    model: str | None = None
    upstream_provider: str | None = None
    generation_id: str | None = None
    tokens_in: Count | None = None
    tokens_out: Count | None = None
    reasoning_tokens: Count | None = None
    cached_tokens: int | None = None
    cost_usd: Cost | None = None
    latency_ms: int | None = None
    provider_retries: int = 0
    timed_out: bool = False
    error: str | None = None


class DecisionResponse(BaseModel):
    model_config = ConfigDict(validate_assignment=True)

    action: str | None
    amount: int | None
    reason: str
    status: str
    error: str | None
    latency_ms: int = 0
    prompt: str
    prompt_version: str
    provider: str = ""
    model_requested: str | None = None
    attempts: list[Attempt]
