import re
from pathlib import Path
from string import Template

import pyarrow as pa
import pytest

import card
import folder
from card_text import CARD_TEXT
from conftest import run_export, scripted, systems
from schema import DECISIONS, HANDS, SEATS, TABLES, fingerprint

REPO = Path(__file__).resolve().parents[2]
LLM = REPO / "llm"


def text(exported):
    return (exported[0] / "README.md").read_text()


def test_every_column_of_every_table_is_documented():
    assert card.undocumented() == []


def test_a_new_column_without_a_note_fails(monkeypatch):
    monkeypatch.setitem(TABLES, "seats", SEATS.append(pa.field("new_column", pa.int8())))
    assert card.undocumented() == ["seats.new_column"]


def test_the_fingerprint_changes_when_a_column_is_added_or_retyped():
    base = fingerprint()
    assert base == fingerprint() and re.fullmatch(r"[0-9a-f]{16}", base)
    added = {**TABLES, "decisions": DECISIONS.append(pa.field("extra", pa.string()))}
    retyped = {**TABLES, "hands": HANDS.set(3, pa.field("hand_number", pa.int64()))}
    renamed = {**TABLES, "seats": SEATS.set(5, pa.field("name", pa.string()))}
    assert len({base, fingerprint(added), fingerprint(retyped), fingerprint(renamed)}) == 4
    assert base == "41c939325b01b28e"


def test_the_card_carries_the_fingerprint_and_it_can_be_read_back(exported):
    t = text(exported)
    assert card.published_fingerprint(t) == fingerprint()
    assert card.published_fingerprint("no card") == ""


def test_a_card_has_no_place_left_to_fill_in(tmp_path, exported):
    empty = run_export(tmp_path, [], [], None)
    for t in ((empty / "README.md").read_text(), text(exported)):
        assert "## Licence" in t and "$" not in t
    assert "holds 0 hands over 0 days (no days yet)" in (empty / "README.md").read_text()


def test_a_place_without_a_value_is_an_error(tmp_path, monkeypatch):
    monkeypatch.setattr(card, "CARD_TEXT", Template(CARD_TEXT.template + "$forgotten"))
    with pytest.raises(KeyError, match="forgotten"):
        card.write_card(str(tmp_path), repo=None)


def test_the_card_header_names_every_config_load_dataset_reads(exported):
    head = text(exported).split("\n---\n", 1)[0]
    assert "config_name: decisions\n  default: true" in head and "license: cc-by-4.0" in head
    for name in ("hands", "seats", "attempts", "prompt_versions"):
        assert f"config_name: {name}" in head


def test_statuses_and_every_problem_code_of_the_model_service_are_explained():
    source = (LLM / "parsing.py").read_text() + (LLM / "decide.py").read_text()
    codes = re.findall(r'\bProblem\("(\w+)", ', source)
    assert len(codes) == len(re.findall(r"\bProblem\(", source)) and len(set(codes)) >= 19
    assert set(card.PROBLEM_NOTES) == set(codes)
    history = (REPO / "engine" / "history" / "history.go").read_text()
    statuses = re.findall(r'^\s+Status\w+\s*=\s*"(\w+)"', history, re.M)
    assert len(statuses) >= 7
    assert set(card.STATUS_NOTES) == set(statuses)
    max_reply = int(re.search(r"^MAX_REPLY = ([\d_]+)$", (LLM / "parsing.py").read_text(), re.M)[1])
    assert f"{max_reply:,} characters" in card.PROBLEM_NOTES["too_long"]


def test_the_line_up_and_the_prompt_versions_are_whole_tables(tmp_path):
    hands, prompts, _ = scripted()
    t = (run_export(tmp_path, hands, prompts, systems()) / "README.md").read_text()
    assert t.split("\n## Lineup\n\n", 1)[1].split("\n\n## Schema fingerprint", 1)[0] == """\
| player | model served | first day | last day |
|---|---|---|---|
| A | `model-A` | 2026-12-01 | 2026-12-03 |
| B | `model-B` | 2026-12-02 | 2026-12-03 |
| C | `model-C` | 2026-12-02 | 2026-12-03 |
| D | `model-D` | 2026-12-01 | 2026-12-03 |
| E | `model-E` | 2026-12-03 | 2026-12-03 |
| F | `model-F` | 2026-12-03 | 2026-12-03 |
| G | `model-G` | 2026-12-03 | 2026-12-03 |

## Prompt versions

| prompt_version | first day | last day | hands | temperature | max_tokens | retry_limit |
|---|---|---|---|---|---|---|
| `c8afdf7` | 2026-12-01 | 2026-12-03 | 5 | 0.7 | 1536 | 1 |
| `cfd9410` | - | - | 0 | - | - | - |
| `v1` | - | - | 0 | - | - | - |"""


def test_tags_and_voided_hands_are_listed(tmp_path, exported):
    import shutil
    out = tmp_path / "out"
    shutil.copytree(exported[0], out)
    (out / folder.TAGS).write_text("v2026.11\nv2026.12\n")
    (out / "voided_per_day.jsonl").write_text('{"day": "2026-11-02", "voided_hands": 3}\n{"day": "2026-11-03", "voided_hands": 0}\n')
    t = card.write_card(str(out), repo="someone/hands")
    assert "- `v2026.11`: https://huggingface.co/datasets/someone/hands/tree/v2026.11" in t and "`v2026.12`" in t
    voided = t.split("- **Voided hands.**", 1)[1].split("\n- **", 1)[0]
    assert "| 2026-11-02 | 3 |" in voided and "2026-11-03" not in voided and "counted on 2 day(s)" in voided
    assert 'load_dataset("someone/hands"' in t
