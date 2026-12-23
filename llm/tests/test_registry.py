import os
import re
from pathlib import Path

os.environ["LLM_PROVIDER"] = "mock"

import pytest
import requests
from fastapi.testclient import TestClient

import app
import decide
import registry


def openrouter_models():
    resp = requests.get("https://openrouter.ai/api/v1/models", timeout=15)
    resp.raise_for_status()
    return resp.json()["data"]


@pytest.mark.network
def test_every_roster_slug_is_on_openrouter():
    try:
        models = openrouter_models()
    except requests.RequestException:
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


def test_rotation_seats_nine_distinct_and_covers_roster():
    roster = list(registry.MODELS)
    sessions = -(-len(roster) // registry.SEATS)
    seen = set()
    for s in range(sessions):
        lineup = registry.rotated_lineup(s)
        assert len(lineup) == len(set(lineup)) == registry.SEATS
        assert set(lineup) <= set(roster)
        seen |= set(lineup)
    assert seen == set(roster)
    assert registry.rotated_lineup(0) == registry.DEFAULT_LINEUP
    assert registry.rotated_lineup(5) == registry.rotated_lineup(5)
    assert registry.rotated_lineup(0) != registry.rotated_lineup(1)


def test_the_engines_usage_and_models_routes_in_mock():
    client = TestClient(app.app)
    assert client.get("/usage").json() == {"provider": "mock", "spend": None}
    body = client.get("/models?session=1").json()
    assert body == {"provider": "mock", "seated": registry.rotated_lineup(1), "turn_budget_s": decide.TURN_BUDGET}
