import json
import os
import subprocess
from pathlib import Path

import pytest

import export
from rows import ENGINE

HERE = Path(__file__).parent
FIX = HERE / "fixtures"
GENERATED = FIX / "generated"
SCHEMA2 = FIX / "schema2"
REPRO = FIX / "repro_hands.jsonl"
OLD_VERSIONS = ("d7fd8ae", "f605559", "v1")


def jsonl(path):
    return [json.loads(line) for line in Path(path).read_text().splitlines() if line.strip()]


def write_jsonl(path, rows):
    Path(path).write_text("".join(json.dumps(r) + "\n" for r in rows))
    return path


@pytest.fixture(scope="session", autouse=True)
def handev(tmp_path_factory):
    if os.environ.get("HANDEV"):
        yield os.environ["HANDEV"]
        return
    binary = tmp_path_factory.mktemp("bin") / "handev"
    subprocess.run(["go", "build", "-o", str(binary), "./cmd/handev"], cwd=ENGINE, check=True)
    os.environ["HANDEV"] = str(binary)
    yield str(binary)
    os.environ.pop("HANDEV", None)


def example():
    doc = json.loads((FIX / "hand-record-example.json").read_text())
    return [doc["hand"]], doc["prompts"]


def repro():
    hands = jsonl(REPRO)
    prompts = [{"prompt_id": a["prompt_id"], "n": a["n"], "prompt": "P", "raw_reply": "R"}
               for h in hands for a in h["actions"]]
    prompts[0]["retry_prompt"] = "F"
    return hands, prompts


def schema1():
    hands, prompts = [], []
    for hs, ps in (example(), (jsonl(GENERATED / "hands.jsonl"), jsonl(GENERATED / "prompts.jsonl")), repro()):
        hands += hs
        prompts += ps
    return hands, prompts


def schema2():
    hands = jsonl(SCHEMA2 / "hands.jsonl") + jsonl(SCHEMA2 / "allin_hands.jsonl")
    prompts = jsonl(SCHEMA2 / "prompts.jsonl") + jsonl(SCHEMA2 / "allin_prompts.jsonl")
    return hands, prompts, jsonl(SCHEMA2 / "system_prompts.jsonl")


def systems():
    return schema2()[2] + [{"prompt_version": v, "system_prompt": f"System prompt {v}", "settings": None}
                           for v in OLD_VERSIONS]


def all_sources():
    h1, p1 = schema1()
    h2, p2, _ = schema2()
    return h1 + h2, p1 + p2, systems()


def run_export(tmp_path, hands, prompts, systems_rows, *flags, out=None):
    out = out or tmp_path / "out"
    files = [write_jsonl(tmp_path / "in_hands.jsonl", hands), write_jsonl(tmp_path / "in_prompts.jsonl", prompts)]
    if systems_rows is not None:
        files.append(write_jsonl(tmp_path / "in_systems.jsonl", systems_rows))
    export.main(["--out", str(out), "--from-jsonl", *map(str, files), *flags])
    return out


def read(out, name):
    import pyarrow.parquet as pq
    rows = []
    for f in sorted(Path(out).glob(f"day=*/{name}.parquet")):
        rows += pq.read_table(f).to_pylist()
    return rows


@pytest.fixture(scope="session")
def exported(tmp_path_factory):
    tmp = tmp_path_factory.mktemp("export")
    hands, prompts, systems_rows = all_sources()
    out = run_export(tmp, hands, prompts, systems_rows)
    return out, hands, prompts
