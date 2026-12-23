import json
from pathlib import Path

import pyarrow as pa
import pyarrow.parquet as pq

from schema import PROMPT_VERSIONS

CARD = "README.md"
PROMPT_VERSIONS_FILE = "prompt_versions.parquet"
VOIDED_FILE = "voided_per_day.jsonl"
RECORDS = "hands.jsonl"
HISTORIES = "pokerstars.txt"
EXPORTED = ".exported-days"
WINDOW = ".export-window"
TAGS = ".hf-tags"


def day_folder(day):
    return f"day={day}"


def table_file(name):
    return f"{name}.parquet"


def every_day(name):
    return f"{day_folder('*')}/{table_file(name)}"


def read_jsonl(path):
    with open(path) as f:
        return [json.loads(line) for line in f if line.strip()]


def read_table(out, name, columns):
    files = sorted(Path(out).glob(every_day(name)))
    return pa.concat_tables([pq.read_table(f, columns=columns) for f in files]).to_pylist() if files else []


def read_prompt_versions(out):
    path = Path(out, PROMPT_VERSIONS_FILE)
    return pq.read_table(path).to_pylist() if path.exists() else []


def write_prompt_versions(out, rows):
    pq.write_table(pa.Table.from_pylist(rows, schema=PROMPT_VERSIONS), Path(out, PROMPT_VERSIONS_FILE))


def read_voided(out):
    path = Path(out, VOIDED_FILE)
    return read_jsonl(path) if path.exists() else []


def write_voided(out, rows):
    Path(out, VOIDED_FILE).write_text("".join(json.dumps(r) + "\n" for r in rows))


def read_words(out, name):
    path = Path(out, name)
    return path.read_text().split() if path.exists() else []


def write_days(out, name, days):
    Path(out, name).write_text("\n".join(days) + "\n")


def write_tags(out, tags):
    Path(out, TAGS).write_text("".join(t + "\n" for t in tags))


def read_card(path):
    return Path(path).read_text()


def write_card(out, text):
    Path(out, CARD).write_text(text)
