import asyncio
import os

import httpx
from pydantic import TypeAdapter

from registry import MODELS
from schemas import DecisionRequest, Reported

API_URL = "https://openrouter.ai/api/v1/chat/completions"
TEMPERATURE = 0.7
MAX_TOKENS = 1536
REASONING_TOKENS = 1024
CONNECT_TIMEOUT = 10.0
STORABLE = {0: None, **dict.fromkeys(range(0xD800, 0xE000), "\ufffd")}
reported_text = TypeAdapter(Reported[str]).validate_python


class ProviderError(Exception):
    pass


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


def _storable(fields: dict) -> dict:
    return {key: value.translate(STORABLE) if isinstance(value, str) else value for key, value in fields.items()}


def _integer(digits: str) -> int | float:
    try:
        return int(digits)
    except ValueError:
        return float(digits)


def _object(value: object) -> dict:
    return value if isinstance(value, dict) else {}


def complete(request: DecisionRequest, messages: list[dict], timeout: float) -> dict:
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
        body = response.json(object_hook=_storable, parse_int=_integer)
        if "error" in body:
            raise ProviderError(f"{model_id}: {body['error'].get('message', body['error'])}")

        choice = body["choices"][0]
        message = choice["message"]
        finish_reason = choice.get("finish_reason")
        raw = message.get("content") or ""
        if not isinstance(raw, str):
            raise ProviderError(f"{model_id}: malformed reply: content is a {type(raw).__name__}")

        usage = _object(body.get("usage"))
        reasoning = message.get("reasoning")
        return {
            "raw": raw,
            "reasoning": reasoning if isinstance(reasoning, str) and reasoning else None,
            "finish_reason": finish_reason,
            "model": reported_text(body.get("model")) or model_id,
            "upstream_provider": body.get("provider"),
            "generation_id": body.get("id"),
            "tokens_in": usage.get("prompt_tokens"),
            "tokens_out": usage.get("completion_tokens"),
            "reasoning_tokens": _object(usage.get("completion_tokens_details")).get("reasoning_tokens"),
            "cached_tokens": _object(usage.get("prompt_tokens_details")).get("cached_tokens"),
            "cost_usd": usage.get("cost"),
        }
    except TimeoutError as e:
        raise TimeoutError(f"{model_id}: no complete reply within {timeout:.1f} seconds") from e
    except httpx.ConnectTimeout as e:
        raise ProviderConnectTimeout(f"{model_id}: no connection in time") from e
    except httpx.HTTPError as e:
        raise ProviderError(f"{model_id}: {type(e).__name__}") from e
    except (ValueError, AttributeError, TypeError, LookupError) as e:
        raise ProviderError(f"{model_id}: malformed reply: {e}") from e

KEY_URL = "https://openrouter.ai/api/v1/key"


def get_spend() -> dict | None:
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
