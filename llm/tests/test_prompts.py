import re
from pathlib import Path

from conftest import preflop_request, short_stack_request, turn_request, with_
from prompts import render_legal_actions, render_user_prompt, system_prompt
from registry import MODELS

WEB_PROMPTS = Path(__file__).resolve().parents[2] / "web" / "src" / "lib" / "systemPrompt.ts"


def test_covered_call_is_one_move():
    r = short_stack_request()
    assert render_legal_actions(r) == "fold, call all-in 60"
    assert render_legal_actions(with_(r, legal_actions=[{"type": "FOLD"}, {"type": "ALL-IN", "amount": 65}])) == "fold, call all-in 60"
    assert "You are Player 8 (SB), 60 (6 BB), holding Qh Qs." in render_user_prompt(r)


def test_no_model_name_or_hand_number_anywhere():
    for text in (system_prompt, render_user_prompt(preflop_request()), render_user_prompt(turn_request())):
        assert "Hand #" not in text and "Still in the hand" not in text
        for name, slug in MODELS.items():
            assert name not in text and slug not in text
        for word in ("GPT", "Claude", "Gemma", "Llama", "Mistral", "DeepSeek", "Phi", "Qwen", "Cohere"):
            assert word not in text


def _web_export(name: str) -> str:
    src = WEB_PROMPTS.read_text()
    match = re.search(rf"export const {name} = `(.*?)`;", src, re.S)
    assert match, f"{name} not found in {WEB_PROMPTS}"
    return match.group(1)


def test_web_copies_match():
    assert _web_export("SYSTEM_PROMPT") == system_prompt
    assert _web_export("EXAMPLE_USER_PROMPT") == render_user_prompt(turn_request())
    assert re.fullmatch(r"ACTION: [a-z-]+\nAMOUNT: [\d,]+\nREASON: .+", _web_export("EXAMPLE_REPLY"))
