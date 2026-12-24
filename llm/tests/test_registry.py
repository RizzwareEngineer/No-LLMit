import os
import re
import runpy
from pathlib import Path

os.environ["LLM_PROVIDER"] = "mock"

import httpx
import pytest
from fastapi.testclient import TestClient

import app
import decide
import registry


def openrouter_models():
    resp = httpx.get("https://openrouter.ai/api/v1/models", timeout=15)
    resp.raise_for_status()
    return resp.json()["data"]


@pytest.mark.network
def test_every_roster_slug_is_on_openrouter():
    try:
        models = openrouter_models()
    except httpx.HTTPError:
        models = openrouter_models()
    live = {m["id"] for m in models}
    missing = {name: slug for name, slug in registry.MODELS.items() if slug not in live}
    assert not missing


def test_web_roster_matches():
    ts = (Path(__file__).parents[2] / "web/src/lib/families.ts").read_text()
    block = ts.split("MODELS: Record<string, ModelFacts> = {", 1)[1].split("\n};", 1)[0]
    rows = re.findall(r"^  '([^']+)': \{(.*)\},$", block, re.M)
    assert [name for name, facts in rows if "retired: true" not in facts] == list(registry.MODELS)


@pytest.mark.parametrize("value, want", [
    (None, registry.DEFAULT_LINEUP),
    ("  ", registry.DEFAULT_LINEUP),
    (" , ".join(list(registry.MODELS)[-registry.SEATS:]), list(registry.MODELS)[-registry.SEATS:]),
    ("Not A Model," + ",".join(list(registry.MODELS)[:8]), "entry 1 'Not A Model' is not in the roster"),
    (",".join(list(registry.MODELS)[:8]), "has 8 names"),
    (",".join(list(registry.MODELS)[:8] + ["Phi-4"]), "entry 9 'Phi-4' is listed twice"),
])
def test_parse_lineup_reads_a_full_lineup_and_rejects_naming_the_entry(value, want):
    if isinstance(want, str):
        with pytest.raises(ValueError, match=re.escape(want)):
            registry.parse_lineup(value)
    else:
        assert registry.parse_lineup(value) == want


def test_the_lineup_comes_from_the_environment_and_a_wrong_one_stops_the_start(monkeypatch):
    names = list(registry.MODELS)[-registry.SEATS:]
    monkeypatch.setenv("LINEUP", ",".join(names))
    assert runpy.run_path(str(registry.__file__))["LINEUP"] == names
    monkeypatch.setenv("LINEUP", ",".join(names[1:]))
    with pytest.raises(ValueError, match="has 8 names"):
        runpy.run_path(str(registry.__file__))


def test_the_engines_usage_and_models_routes_in_mock():
    client = TestClient(app.app)
    assert client.get("/usage").json() == {"provider": "mock", "spend": None}
    body = client.get("/models").json()
    assert body == {"provider": "mock", "seated": registry.LINEUP, "turn_budget_s": decide.TURN_BUDGET, "calls_per_turn": decide.ATTEMPTS}
