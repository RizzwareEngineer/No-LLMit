import re
from pathlib import Path

import decide
from conftest import preflop_request
from fakes import FakeClock, ScriptedProvider
from providers.openrouter import ProviderConnectTimeout, ProviderError

HISTORY_GO = Path(__file__).resolve().parents[2] / "engine" / "history" / "history.go"
ENGINE_ONLY_STATUS = "engine_rejected"
GOOD = "ACTION: call\nAMOUNT: 0\nREASON: Odds."
ILLEGAL = "ACTION: check\nAMOUNT: 0\nREASON: Free."
UNREADABLE = "I am not sure what to do."


def engine_statuses() -> set[str]:
    return set(re.findall(r'^\tStatus\w+\s*=\s*"(\w+)"$', HISTORY_GO.read_text(), re.M))


def status_after(provider, monkeypatch) -> str:
    monkeypatch.setattr(decide, "time", FakeClock())
    return decide.decide(preflop_request(), provider)["status"]


SCENARIOS = {
    "ok": lambda: ScriptedProvider(GOOD),
    "illegal": lambda: ScriptedProvider(ILLEGAL, ILLEGAL),
    "unparseable": lambda: ScriptedProvider(UNREADABLE, UNREADABLE),
    "timeout": lambda: ScriptedProvider(*[ProviderConnectTimeout("t")] * 3),
    "api_error": lambda: ScriptedProvider(*[ProviderError("502")] * 3),
}


def test_every_status_the_service_returns_is_one_the_engine_handles_and_the_engine_expects_no_other(monkeypatch):
    produced = {status_after(make(), monkeypatch) for make in SCENARIOS.values()}
    monkeypatch.setattr(decide, "parse_response", lambda text: 1 / 0)
    produced.add(status_after(ScriptedProvider(GOOD), monkeypatch))
    engine = engine_statuses()
    assert len(engine) == 7 and ENGINE_ONLY_STATUS in engine
    assert produced == engine - {ENGINE_ONLY_STATUS}
