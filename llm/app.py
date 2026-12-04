import hmac
import os
import time
import logging
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse

from schemas import DecisionRequest, DecisionResponse
from prompts import render_user_prompt, system_prompt, prompt_version
import decide
import registry

PROVIDER = os.getenv("LLM_PROVIDER", "auto")
if PROVIDER == "auto":
    PROVIDER = "openrouter" if os.getenv("OPENROUTER_API_KEY") else "mock"
if PROVIDER == "openrouter":
    from providers.openrouter import complete, get_spend
elif PROVIDER == "mock":
    from providers.mock import complete, get_spend
else:
    raise RuntimeError(f"Unknown LLM_PROVIDER: {PROVIDER}")

logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(name)s - %(levelname)s - %(message)s'
)
logger = logging.getLogger(__name__)

app = FastAPI(title="No-LLMit LLM Service", docs_url=None, redoc_url=None, openapi_url=None)

SERVICE_TOKEN = os.getenv("LLM_SERVICE_TOKEN", "")


@app.middleware("http")
async def require_token(request: Request, call_next):
    if SERVICE_TOKEN and request.url.path != "/health":
        sent = request.headers.get("authorization", "")
        if not hmac.compare_digest(sent.encode(), f"Bearer {SERVICE_TOKEN}".encode()):
            return JSONResponse({"detail": "unauthorized"}, status_code=401)
    return await call_next(request)


@app.get("/health")
def health():
    if PROVIDER == "openrouter" and not os.getenv("OPENROUTER_API_KEY"):
        raise HTTPException(status_code=503, detail="OPENROUTER_API_KEY not configured")
    return {"status": "ok", "provider": PROVIDER}


@app.get("/usage")
def get_usage():
    return {"provider": PROVIDER, "spend": get_spend()}


@app.get("/prompt")
def get_prompt():
    return {"prompt_version": prompt_version, "system_prompt": system_prompt, "provider": PROVIDER, "settings": decide.settings()}


@app.post("/prompt")
def render_prompt(request: DecisionRequest):
    return {"prompt_version": prompt_version, "prompt": render_user_prompt(request)}


@app.get("/models")
def get_models(session: int = 0):
    seated = registry.rotated_lineup(session) if PROVIDER == "mock" else registry.LINEUP
    return {"provider": PROVIDER, "seated": seated, "turn_budget_s": decide.TURN_BUDGET}


def requested_model(player_name: str) -> str | None:
    if PROVIDER == "mock":
        return "mock"
    return registry.MODELS.get(player_name)


@app.post("/decide", response_model=DecisionResponse)
def decide_turn(request: DecisionRequest):
    logger.info("")
    logger.info("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━")
    logger.info(f"🎯 {request.player_name} (Player {request.seat + 1}, {request.position})")

    start = time.time()
    result = decide.decide(request, complete)
    latency_ms = int((time.time() - start) * 1000)
    usage = result.pop("usage")
    response = DecisionResponse(
        **result,
        latency_ms=latency_ms,
        provider=PROVIDER,
        tokens_in=usage.get("prompt_tokens"),
        tokens_out=usage.get("completion_tokens"),
        cost_usd=usage.get("cost"),
        reasoning_tokens=usage.get("reasoning_tokens"),
        prompt_version=prompt_version,
        model_requested=requested_model(request.player_name),
    )

    if response.status != "ok":
        logger.warning(f"⚠️ {response.status}: {response.error or f'no playable move after {len(response.attempts)} attempts'}")
    emoji = {"FOLD": "🃏", "CHECK": "✋", "CALL": "📞", "RAISE": "⬆️", "ALL_IN": "🔥"}.get(response.action, "❓")
    logger.info(f"{emoji} {response.action}" + (f" ¤{response.amount}" if response.amount else ""))
    logger.info(f"   {response.reason}")
    logger.info(f"   ⏱️ {latency_ms}ms | 📊 {(usage.get('prompt_tokens') or 0) + (usage.get('completion_tokens') or 0)} tok")
    logger.info("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━")
    return response

