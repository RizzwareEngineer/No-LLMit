#!/usr/bin/env bash
set -eu
TREE=$1; OUT=$2; SECONDS_LONG=$3; GAP=$4
WORK=$(mktemp -d)
cd "$TREE/web"
node --experimental-strip-types --no-warnings tests/fixture/prepare.ts . "$WORK/engine" "$WORK/live" "$WORK/stats" "$WORK/crowd"
LINEUP=$(node --experimental-strip-types --no-warnings --input-type=module -e 'const { ALL_LLMS } = await import(process.argv[1]); console.log(ALL_LLMS.slice(7, 16).join(","))' "$PWD/src/lib/families.ts")
(cd ../llm && LLM_PROVIDER=mock MOCK_SEED=7 LINEUP="$LINEUP" exec uv run --quiet --python 3.11 --no-project --with-requirements requirements.txt python -m uvicorn app:app --host 127.0.0.1 --port 5295 --log-level warning) &
curl -fsS --retry 60 --retry-delay 1 --retry-connrefused -o /dev/null http://127.0.0.1:5295/health
PORT=8190 HAND_LOG_DIR="$WORK/crowd" LLM_SERVICE_URL=http://127.0.0.1:5295 FIXTURE_SEED=7 TABLES='5/10:200, 10/20:200' DAILY_CALL_CAP=1000000 "$WORK/engine" > "$WORK/engine.log" 2>&1 &
node "$TREE/motion/record.mjs" http://127.0.0.1:8190 "$OUT" "$SECONDS_LONG" "$GAP"
tail -5 "$WORK/engine.log"
kill %1 %2 || true
