import hashlib
import importlib.util
import re
from pathlib import Path

import pytest

from conftest import preflop_request, short_stack_request, turn_request, with_
from prompts import prompt_version, render_legal_actions, render_user_prompt, system_prompt
from registry import MODELS

LLM = Path(__file__).resolve().parents[1]
VERSIONED_FILES = ("prompts.py", "parsing.py", "decide.py", "providers/openrouter.py", "sampling.py")

WEB_PROMPTS = Path(__file__).resolve().parents[2] / "web/src/components/about/systemPrompt.ts"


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


def copies_of_the_files_in(folder, changed=None):
    for name in (*VERSIONED_FILES, "registry.py"):
        copy = folder / name
        copy.parent.mkdir(parents=True, exist_ok=True)
        copy.write_bytes((LLM / name).read_bytes() + (b"#" if name == changed else b""))
    return folder


def version_loaded_from(folder):
    spec = importlib.util.spec_from_file_location("prompts_in_a_copied_folder", folder / "prompts.py")
    assert spec is not None and spec.loader is not None
    loaded = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(loaded)
    return loaded.prompt_version


def test_the_prompt_version_is_the_first_7_hex_of_the_sha256_of_the_bytes_of_its_files(tmp_path):
    folder = copies_of_the_files_in(tmp_path)
    digest = hashlib.sha256(b"".join((folder / f).read_bytes() for f in VERSIONED_FILES)).hexdigest()
    version = version_loaded_from(folder)
    assert re.fullmatch(r"[0-9a-f]{7}", version)
    assert version == digest[:7]


@pytest.mark.parametrize("changed", VERSIONED_FILES)
def test_one_more_byte_in_any_one_of_the_files_changes_the_prompt_version(tmp_path, changed):
    unchanged = version_loaded_from(copies_of_the_files_in(tmp_path / "unchanged"))
    assert version_loaded_from(copies_of_the_files_in(tmp_path / "other_file", changed="registry.py")) == unchanged
    assert version_loaded_from(copies_of_the_files_in(tmp_path / "changed", changed=changed)) != unchanged
