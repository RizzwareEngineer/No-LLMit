import json
import os
import shutil
import subprocess
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import pytest

import export
from rows import ENGINE

HERE = Path(__file__).parent
FIX = HERE / "fixtures"
MOCK = FIX / "mock"
RECORDS = ENGINE / "api" / "testdata" / "records"
LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1"}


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


def is_local(url):
    parts = urlsplit(url)
    return (parts.hostname in LOCAL_HOSTS and "," not in parts.netloc.rpartition("@")[2]
            and not {"host", "hostaddr"} & parse_qs(parts.query, keep_blank_values=True).keys())


@pytest.fixture
def database(request):
    url = os.environ.get("PG_TEST_URL")
    if url and not is_local(url):
        pytest.fail("PG_TEST_URL must have localhost, 127.0.0.1 or ::1 as its only host: "
                    "the database tests drop the public schema of the database it names", pytrace=False)
    missing = []
    if not url:
        missing.append("PG_TEST_URL is not set")
    if not shutil.which("psql"):
        missing.append("psql is not on the PATH")
    if missing:
        reason = f"{request.node.name} needs a database: {' and '.join(missing)}"
        if os.environ.get("CI"):
            pytest.fail(f"{reason}. CI is set, so this is a failure, not a skip", pytrace=False)
        pytest.skip(reason)


def saved_record(name):
    return json.loads((RECORDS / f"{name}.json").read_text())


def scripted():
    saved = sorted((json.loads(f.read_text()) for f in RECORDS.glob("*.json")), key=lambda r: r["p_hand"]["hand_id"])
    systems_rows = {r["p_hand"]["config"]["prompt_version"]: {
        "prompt_version": r["p_hand"]["config"]["prompt_version"], "system_prompt": r["p_system_prompt"],
        "settings": r["p_settings"]} for r in saved}
    return [r["p_hand"] for r in saved], [p for r in saved for p in r["p_prompts"]], list(systems_rows.values())


def mock():
    return jsonl(MOCK / "hands.jsonl"), jsonl(MOCK / "prompts.jsonl")


def systems():
    versions = sorted({h["config"]["prompt_version"] for h in mock()[0]} | {"v1"})
    return scripted()[2] + [{"prompt_version": v, "system_prompt": f"System prompt {v}", "settings": None} for v in versions]


def all_sources():
    h1, p1 = mock()
    h2, p2, _ = scripted()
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
