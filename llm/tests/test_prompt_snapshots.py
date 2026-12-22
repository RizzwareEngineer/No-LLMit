from pathlib import Path

import pytest

from prompts import render_user_prompt
from schemas import DecisionRequest

ENGINE_REQUESTS = Path(__file__).resolve().parents[2] / "engine" / "api" / "testdata" / "requests"
SAVED_PROMPTS = Path(__file__).resolve().parent / "saved_prompts"
REQUEST_NAMES = sorted(p.stem for p in ENGINE_REQUESTS.glob("*.json"))
REGENERATE = "run pytest tests/test_prompt_snapshots.py --update-saved-prompts from llm/ if the change is meant, and commit the files it rewrites"


@pytest.fixture
def updating(pytestconfig) -> bool:
    return bool(pytestconfig.getoption("update_saved_prompts"))


def test_every_request_the_engine_saved_has_a_saved_prompt_and_every_saved_prompt_a_request(updating):
    assert len(REQUEST_NAMES) >= 8, f"the engine's saved requests are missing from {ENGINE_REQUESTS}"
    if updating:
        for stale in SAVED_PROMPTS.glob("*.txt"):
            if stale.stem not in REQUEST_NAMES:
                stale.unlink()
        return
    assert sorted(p.stem for p in SAVED_PROMPTS.glob("*.txt")) == REQUEST_NAMES, REGENERATE


@pytest.mark.parametrize("name", REQUEST_NAMES)
def test_the_prompt_rendered_from_each_request_the_engine_saved_is_the_saved_text(name, updating):
    request = DecisionRequest.model_validate_json((ENGINE_REQUESTS / f"{name}.json").read_text())
    rendered = render_user_prompt(request) + "\n"
    saved = SAVED_PROMPTS / f"{name}.txt"
    if updating:
        SAVED_PROMPTS.mkdir(exist_ok=True)
        saved.write_text(rendered)
        return
    assert saved.exists(), f"{saved} is missing: {REGENERATE}"
    assert rendered == saved.read_text(), f"{saved} differs from the prompt rendered now: {REGENERATE}"
