# Dataset exporter

Turns the hands the engine saved into an open dataset and publishes it to a Hugging Face dataset repo.

## How it works

- `export.py` reads hands, prompt rows, system prompts and voided-hand counts from Supabase (`SUPABASE_URL`, `SUPABASE_SERVICE_KEY`), or local files with `--from-jsonl HANDS PROMPTS [SYSTEM_PROMPTS]`.
- It replays every hand from its blinds and moves. The replay gives the table state at each decision (stacks behind, effective stack, the action so far, chips added, street totals, all-in) and checks the record: stack, to-call and pot at each decision must match it.
- It refuses to write anything, with the problems on stderr and exit code 2, when a rule in `check()`, `replay()` or `check_seats()` fails (`--allow-empty-system-prompt` lets hands without a system prompt through, such as the engine's local files).
- It writes one folder per day (the America/New_York date the hand started): `decisions.parquet`, `hands.parquet`, `seats.parquet`, `attempts.parquet`, `hands.jsonl` and `pokerstars.txt`. At the top: `prompt_versions.parquet`, `voided_per_day.jsonl` and the dataset card `README.md` (built by `card.py` from every day in the folder).
- The all-in adjusted net and the showdown hand name come from the Go command `engine/cmd/handev`, which runs engine/stats and the engine's hand evaluator on the same records. The export needs the Go toolchain (it runs `go run ./cmd/handev`) or a built binary named in `HANDEV`.
- `export.py --fingerprint` prints a hash of every Parquet schema; the card carries it too.
- `hh.py` renders PokerStars-format histories; a fallback move gets a line `NAME said, "engine fallback: STATUS"`.
- `upload.py` publishes the folder in one commit. It deletes a remote day folder only when that day was in the window just exported and now has no hands. `--tag-month` tags the current state `vYYYY.MM` when the month has no tag yet; `--pull` fetches the published hands and seats tables so a short export still gets a card for every day; `--published-fingerprint` prints the published card's fingerprint.
- `.github/workflows/dataset.yml` runs nightly: build `handev`, compare fingerprints (a difference means a full export of every day), tag the month, pull (only when not full), export yesterday and the three days before it, upload. It skips itself until the four secrets below are set.

## Environment

- `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`: read hands from Supabase.
- `HF_TOKEN`, `HF_REPO`: upload target and its write token.
- `HANDEV`: optional path to a built `engine/cmd/handev`.

## Run and test

Needs Python 3.11 and Go (the version in `engine/go.mod`).

```sh
uv venv .venv -p 3.11 && uv pip install -p .venv/bin/python -r requirements.txt
.venv/bin/python export.py --out out --from-jsonl ../engine/data/hands.jsonl ../engine/data/prompts.jsonl --allow-empty-system-prompt
.venv/bin/python export.py --out out --day yesterday --back 3   # from Supabase
.venv/bin/python upload.py --out out --dry-run
uv pip install -p .venv/bin/python -r requirements-dev.txt
.venv/bin/python -m pytest -q
PG_TEST_URL=postgresql://localhost/scratch .venv/bin/python -m pytest -q tests/test_schema.py   # the Supabase migrations on a scratch Postgres (its public schema is dropped)
```

The database tests need `psql` and `PG_TEST_URL`, `postgresql://[user@]host[:port]/name` with host `localhost`, `127.0.0.1` or `[::1]`, only letters, digits and `_` in the name and nothing after it; they fail for any other address. Without the address or `psql` they are skipped, or fail when `CI` is set. The `gate` job runs them against a throwaway Postgres 16.
