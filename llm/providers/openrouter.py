"""OpenRouter chat completions client. One key, every model in registry.py."""

import asyncio
import os

import httpx

from registry import MODELS
from schemas import DecisionRequest

API_URL = "https://openrouter.ai/api/v1/chat/completions"
# Sent explicitly so every host samples the same way instead of using its own default.
TEMPERATURE = 0.7
# One budget for every model. Reasoning tokens count against max_tokens on most providers,
# so the reply (three lines, ~60 tokens) keeps 512 tokens of room after a full think.
# Anthropic needs reasoning.max_tokens >= 1024 and max_tokens above it; effort-only models
# (OpenAI, xAI) get the effort OpenRouter derives from the budget (1024/1536 ~ medium-high);
# models without reasoning ignore the parameter. https://openrouter.ai/docs/use-cases/reasoning-tokens
MAX_TOKENS = 1536
REASONING_TOKENS = 1024
CONNECT_TIMEOUT = 10.0


class ProviderError(Exception):
    """The provider, not the model, failed: network, HTTP error, no reply in the body."""


class ProviderConnectTimeout(ProviderError, TimeoutError):
    pass


def _bearer() -> str:
    return f"Bearer {os.environ['OPENROUTER_API_KEY'].strip()}"


def _request(method: str, url: str, timeout: float, headers: dict, json: dict | None = None) -> httpx.Response:
    async def send() -> httpx.Response:
        steps = httpx.Timeout(None, connect=min(CONNECT_TIMEOUT, timeout))
        async with asyncio.timeout(timeout), httpx.AsyncClient(timeout=steps) as client:
            return await client.request(method, url, headers=headers, json=json)

    loop = asyncio.new_event_loop()
    try:
        return loop.run_until_complete(send())
    finally:
        loop.run_until_complete(loop.shutdown_asyncgens())
        loop.close()


def complete(request: DecisionRequest, messages: list[dict], timeout: float) -> dict:
    """One chat completion for the seat's model. A reply in the body is returned, empty or not,
    whatever its finish reason."""
    model_id = MODELS[request.player_name]
    try:
        response = _request(
            "POST",
            API_URL,
            timeout,
            headers={
                "Authorization": _bearer(),
                "HTTP-Referer": "https://no-llmit.com",
                "X-Title": "No-LLMit",
            },
            json={
                "model": model_id,
                "messages": messages,
                "temperature": TEMPERATURE,
                "max_tokens": MAX_TOKENS,
                "reasoning": {"max_tokens": REASONING_TOKENS},
                "usage": {"include": True},
            },
        )
        if not response.is_success:
            raise ProviderError(f"{model_id}: HTTP {response.status_code} {response.reason_phrase}")
        body = response.json()
        if "error" in body:
            raise ProviderError(f"{model_id}: {body['error'].get('message', body['error'])}")

        choice = body["choices"][0]
        message = choice["message"]
        finish_reason = choice.get("finish_reason")
        raw = message.get("content") or ""
        if not isinstance(raw, str):
            raise ProviderError(f"{model_id}: malformed reply: content is a {type(raw).__name__}")

        usage = body.get("usage") or {}
        reasoning = message.get("reasoning")
        return {
            "raw": raw,
            "model": body.get("model") or model_id,
            "usage": usage,
            "reasoning_tokens": (usage.get("completion_tokens_details") or {}).get("reasoning_tokens"),
            "finish_reason": finish_reason,
            "upstream_provider": body.get("provider"),
            "reasoning": reasoning if isinstance(reasoning, str) and reasoning else None,
            "generation_id": body.get("id"),
            "cached_tokens": (usage.get("prompt_tokens_details") or {}).get("cached_tokens"),
        }
    except TimeoutError as e:
        raise TimeoutError(f"{model_id}: no complete reply within {timeout:.1f} seconds") from e
    except httpx.ConnectTimeout as e:
        raise ProviderConnectTimeout(f"{model_id}: no connection in time") from e
    except httpx.HTTPError as e:
        raise ProviderError(f"{model_id}: {type(e).__name__}") from e
    except (ValueError, AttributeError, TypeError, LookupError) as e:  # not JSON, or not OpenRouter's documented shape
        raise ProviderError(f"{model_id}: malformed reply: {e}") from e

KEY_URL = "https://openrouter.ai/api/v1/key"


def get_spend() -> dict | None:
    """
    What this API key has spent against its credit limit, in USD.
    Returns None if OpenRouter cannot be reached.
    """
    try:
        response = _request("GET", KEY_URL, 5, headers={"Authorization": _bearer()})
        response.raise_for_status()
        data = response.json()["data"]
        limit = data.get("limit")
        remaining = data.get("limit_remaining")
        used = limit - remaining if limit is not None and remaining is not None else data.get("usage")
        return {"used_usd": used, "limit_usd": limit}
    except Exception:
        return None
