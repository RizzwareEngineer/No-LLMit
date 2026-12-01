from pydantic import BaseModel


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


class DecisionResponse(BaseModel):
    action: str
    amount: int
    reason: str
    raw: str
    latency_ms: int
    status: str = "ok"
    retried: bool = False
    error: str | None = None
    prompt: str = ""
    retry_prompt: str | None = None
    provider: str = ""
    model: str | None = None
    tokens_in: int | None = None
    tokens_out: int | None = None
    cost_usd: float | None = None
    prompt_version: str = ""
    reasoning_tokens: int | None = None
    upstream_provider: str | None = None
