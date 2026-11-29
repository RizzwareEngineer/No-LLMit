import re
from pathlib import Path

import pytest
import requests

import decide
from conftest import preflop_request
from fakes import FakeClock, ScriptedProvider
from providers.openrouter import ProviderError

ENGINE = Path(__file__).resolve().parents[2] / "engine"
ENGINE_FILES_THAT_READ_THE_STATUS = ["api/table.go", "api/record.go", "stats/stats.go"]
GOOD = "ACTION: call\nAMOUNT: 0\nREASON: Odds."
ILLEGAL = "ACTION: check\nAMOUNT: 0\nREASON: Free."
UNREADABLE = "I am not sure what to do."


def engine_status_literals() -> set[str]:
    found = set()
    for name in ENGINE_FILES_THAT_READ_THE_STATUS:
        src = (ENGINE / name).read_text()
        found |= set(re.findall(r'Status\s*[!=]=\s*"(\w*)"', src))
        found |= set(re.findall(r'Status:\s*"(\w*)"', src))
        if outage := re.search(r"func outage\(.*?\n}\n", src, re.S):
            for case in re.findall(r"case ([^:]+):", outage.group(0)):
                found |= set(re.findall(r'"(\w+)"', case))
    return found - {""}


def status_after(provider, monkeypatch) -> str:
    monkeypatch.setattr(decide, "time", FakeClock())
    return decide.decide(preflop_request(), provider)["status"]


SCENARIOS = {
    "ok": lambda: ScriptedProvider(GOOD),
    "illegal": lambda: ScriptedProvider(ILLEGAL, ILLEGAL),
    "unparseable": lambda: ScriptedProvider(UNREADABLE, UNREADABLE),
    "timeout": lambda: ScriptedProvider(*[requests.ConnectTimeout("t")] * 3),
    "api_error": lambda: ScriptedProvider(*[ProviderError("502")] * 3),
}


@pytest.mark.parametrize("status", list(SCENARIOS))
def test_each_turn_outcome_reports_its_documented_status(monkeypatch, status):
    assert status_after(SCENARIOS[status](), monkeypatch) == status


def test_a_parser_bug_reports_the_service_error_status(monkeypatch):
    monkeypatch.setattr(decide, "parse_response", lambda text: 1 / 0)
    assert status_after(ScriptedProvider(GOOD), monkeypatch) == "service_error"


def test_every_status_the_service_returns_is_one_the_engine_handles_and_the_engine_expects_no_other(monkeypatch):
    produced = {status_after(make(), monkeypatch) for make in SCENARIOS.values()}
    monkeypatch.setattr(decide, "parse_response", lambda text: 1 / 0)
    produced.add(status_after(ScriptedProvider(GOOD), monkeypatch))
    assert produced == engine_status_literals()
