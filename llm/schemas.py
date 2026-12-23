from typing import Annotated, TypeVar

from pydantic import BaseModel, ConfigDict, Field, FiniteFloat, ValidationError, ValidatorFunctionWrapHandler, WrapValidator

T = TypeVar("T")


def none_when_odd(value: object, read: ValidatorFunctionWrapHandler) -> object:
    try:
        return read(value)
    except ValidationError:
        return None


Reported = Annotated[T | None, WrapValidator(none_when_odd)]
Tokens = Annotated[int, Field(ge=0, lt=2**63)]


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
    finish_reason: Reported[str] = None
    model: Reported[str] = None
    upstream_provider: Reported[str] = None
    generation_id: Reported[str] = None
    tokens_in: Reported[Tokens] = None
    tokens_out: Reported[Tokens] = None
    reasoning_tokens: Reported[Tokens] = None
    cached_tokens: Reported[Tokens] = None
    cost_usd: Reported[FiniteFloat] = None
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
    system_prompt: str = ""
    settings: dict = {}
    attempts: list[Attempt]
