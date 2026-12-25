# LLM service

A FastAPI service. The engine calls it for every move. It builds the prompt, asks the seat's model and returns a legal action.

## How it works

- `POST /decide` (`app.py`) takes the game state for one seat. `decide.py` renders the prompts and calls the provider.
- The reply is parsed (`parsing.py`) and checked against the legal actions. If it is illegal or unreadable, the model gets one retry with a corrective prompt.
- Provider failures (network, 429, 5xx) are retried while the turn budget lasts. The budget is `TURN_BUDGET`, 45 seconds.
- If no valid move comes back, the response carries a non-`ok` status and the engine plays its own fallback.
- The response also carries the reason, the latency and every attempt: its raw text, problem, model, tokens and cost, and on the second attempt the question that asked for it. The provider, the system prompt, its version and the settings stand beside them, for the engine to save with the hand.
- Providers (`providers/`): `openrouter` calls the model behind the seat's name; `mock` picks a random legal action and calls nothing.
- Every model gets 1,536 tokens for one reply and may think with 1,024 of them. Most hosts count the thinking in the total, so 512 stay free for the three lines; Anthropic asks for at least 1,024 thinking tokens and a total above that. The temperature is sent too, so every host samples the same way instead of using its own default.
- `registry.py` maps display names to OpenRouter model IDs and holds the default nine-seat lineup.

## Routes

- `POST /decide`: one move.
- `POST /prompt`: the user prompt for one game state, and its version.
- `GET /models`: the seated names, the turn budget and the most requests one turn can send to the provider (`requests_per_turn`): both attempts, each with all its retries. The engine reads it at boot.
- `GET /usage`: the provider and what it has spent.
- `GET /health`: liveness; 503 when the provider is `openrouter` and no key is set.

With `LLM_SERVICE_TOKEN` set, every route except `/health` needs `Authorization: Bearer <token>`.

## Environment

See `.env.example`. The service reads the process environment, not that file.

- `LLM_PROVIDER`: `mock` or `openrouter`. Unset picks `openrouter` when a key is set, else `mock`.
- `OPENROUTER_API_KEY`: needed for `openrouter`.
- `LLM_SERVICE_TOKEN`: shared secret; the engine sends the same value.
- `LINEUP`: nine display names from `registry.py`, comma-separated. Unset means the default nine.
- `PORT`: read by the Dockerfile only. Locally, pass `--port` to uvicorn.

## Run and test

```sh
uv venv -p 3.11 && uv pip install -r requirements-dev.txt
LLM_PROVIDER=mock .venv/bin/python -m uvicorn app:app --port 5001
.venv/bin/python -m pytest -q
```
