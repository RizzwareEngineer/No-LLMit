import asyncio
import json

import httpx

NO_ANSWER = object()


class FakeClock:
    def __init__(self, start: float = 1000.0):
        self.now = start
        self.slept: list[float] = []

    def monotonic(self) -> float:
        return self.now

    def sleep(self, seconds: float) -> None:
        self.slept.append(seconds)
        self.now += seconds

    def advance(self, seconds: float) -> None:
        self.now += seconds


class ScriptedProvider:
    def __init__(self, *outcomes, clock: FakeClock | None = None, seconds_per_call: float = 0.0):
        self.outcomes = list(outcomes)
        self.clock = clock
        self.seconds_per_call = seconds_per_call
        self.calls: list[dict] = []

    def __call__(self, request, messages, timeout):
        self.calls.append({"messages": list(messages), "timeout": timeout})
        if len(self.calls) > len(self.outcomes):
            raise AssertionError(f"the provider was asked {len(self.calls)} times but only {len(self.outcomes)} outcomes were scripted")
        if self.clock is not None:
            self.clock.advance(self.seconds_per_call)
        outcome = self.outcomes[len(self.calls) - 1]
        if isinstance(outcome, BaseException):
            raise outcome
        if isinstance(outcome, dict):
            return outcome
        return {"raw": outcome, "model": "fake", "usage": {}, "finish_reason": "stop"}

    @property
    def count(self) -> int:
        return len(self.calls)


class FakeTransport:
    def __init__(self, *outcomes):
        self.outcomes = list(outcomes)
        self.requests: list[httpx.Request] = []

    def install(self, monkeypatch):
        async def handle(_, request):
            return await self.answer(request)

        monkeypatch.setattr(httpx.AsyncHTTPTransport, "handle_async_request", handle)
        return self

    async def answer(self, request):
        self.requests.append(request)
        if len(self.requests) > len(self.outcomes):
            raise AssertionError("the transport was used more often than scripted")
        outcome = self.outcomes[len(self.requests) - 1]
        if outcome is NO_ANSWER:
            await asyncio.Event().wait()
        if isinstance(outcome, BaseException):
            raise outcome
        return outcome

    @property
    def count(self) -> int:
        return len(self.requests)

    def sent_json(self) -> dict:
        return json.loads(self.requests[-1].content)
