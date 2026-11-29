#!/usr/bin/env bash
# The gate a change must pass, in one command (from web/):
#   npm run gate            the fast set, a few minutes: every locked rule, the engine's money and rules, the prompts,
#                           types, lint and unit tests, and the UI checks listed in checks.mjs's FAST
#   npm run gate:nightly    the same with every UI check (about 35 min)
# The UI checks run on a fresh fixture (scripts/fixture/serve.sh: the real engine on the seeded snapshot, the mock
# model, the site built against it, every request through the endpoint guard). Exits non-zero on any failure.
# Ports are serve.sh's (mock 5190, engine 8090, site 3301, guard 8899): the gate refuses to start while one is taken.
set -u
WEB="$(cd "$(dirname "$0")/.." && pwd)"; ROOT="$(cd "$WEB/.." && pwd)"
UI_ARGS=(--fast); [ "${1-}" = "--nightly" ] && UI_ARGS=()
CHROME="${CHROME_PATH:-/usr/bin/google-chrome}"
fail=0; t0=$(date +%s)
step() { printf '\n== %s (at %ss)\n' "$1" $(( $(date +%s) - t0 )); }
LOG=$(mktemp -d)

step "engine: go vet, go test"
(cd "$ROOT/engine" && go vet ./... && go test -count=1 ./... > "$LOG/go.txt" 2>&1; s=$?; grep -v '^ok' "$LOG/go.txt" | tail -20; exit $s) || fail=1

step "llm, dataset: pytest; web: unit tests, tsc, eslint"
(cd "$ROOT/llm" && PYTHONPATH=. uv run --quiet --python 3.11 --no-project --with-requirements requirements-dev.txt pytest -q -p no:cacheprovider > "$LOG/llm.txt" 2>&1) & a=$!
(cd "$ROOT/dataset" && uv run --quiet --no-project --with-requirements requirements.txt pytest -q -p no:cacheprovider > "$LOG/dataset.txt" 2>&1) & b=$!
(cd "$WEB" && node --experimental-strip-types --test src/lib/*.test.mjs > "$LOG/unit.txt" 2>&1 && node --test scripts/*.test.mjs >> "$LOG/unit.txt" 2>&1) & c=$!
(cd "$WEB" && npx tsc --noEmit -p . > "$LOG/tsc.txt" 2>&1 && npx eslint src --quiet >> "$LOG/tsc.txt" 2>&1) & d=$!
for j in "$a:llm" "$b:dataset" "$c:unit" "$d:tsc"; do
  wait "${j%%:*}" || { fail=1; echo "FAIL ${j#*:}:"; tail -20 "$LOG/${j#*:}.txt"; }
done

step "ui: fixture build"
for port in 5190 8090 3301 8899; do
  if (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null; then echo "port $port is taken: stop the fixture or server on it first"; exit 2; fi
done
(cd "$ROOT/engine" && go build -o /tmp/engine-bin .) || { echo "engine build failed"; exit 1; }
# The build is reused while web/ (the check scripts aside) is unchanged since the last gate's.
key=$(cd "$ROOT" && { git rev-parse HEAD:web; git diff HEAD -- web ':!web/scripts'; git ls-files -z --others --exclude-standard -- web ':!web/scripts' | xargs -0 cat 2>/dev/null; } | shasum | cut -c1-40)
if [ "$(cat "$WEB/.next-fx/GATE_KEY" 2>/dev/null)" = "$key" ]; then echo "unchanged since the last build: reused"
elif cp "$WEB/tsconfig.json" "$LOG/tsconfig.json" && (cd "$WEB" && NEXT_DIST_DIR=.next-fx NEXT_PUBLIC_API_URL=http://localhost:8090 NEXT_TELEMETRY_DISABLED=1 npx next build > "$LOG/build.txt" 2>&1); then echo "$key" > "$WEB/.next-fx/GATE_KEY"
else tail -30 "$LOG/build.txt"; cp "$LOG/tsconfig.json" "$WEB/tsconfig.json"; echo "GATE: FAIL (build)"; exit 1; fi
[ -f "$LOG/tsconfig.json" ] && cp "$LOG/tsconfig.json" "$WEB/tsconfig.json" # next build adds its build folder's types there

step "ui: fixture up"
FX="$LOG/fx"; mkdir -p "$FX"
FIXTURE_DIR="$FX" "$WEB/scripts/fixture/serve.sh" > "$LOG/serve.txt" 2>&1 & SERVE=$!
trap 'kill $SERVE 2>/dev/null; wait $SERVE 2>/dev/null' EXIT
for _ in $(seq 240); do grep -q "fixture up" "$LOG/serve.txt" && break; kill -0 $SERVE 2>/dev/null || break; sleep 0.5; done
grep -q "fixture up" "$LOG/serve.txt" || { cat "$LOG/serve.txt"; echo "GATE: FAIL (the fixture did not start)"; exit 1; }

step "ui: checks ${UI_ARGS[*]:-(all)}"
(cd "$WEB" && FIXTURE_REAL_CHROME="$CHROME" FIXTURE_GUARD_PORT=8899 scripts/fixture/run.sh "$FX/violations.jsonl" -- node scripts/checks.mjs --base http://localhost:3301 "${UI_ARGS[@]}") || fail=1

echo; echo "gate took $(( $(date +%s) - t0 ))s"
[ "$fail" = 0 ] && echo "GATE: PASS" || echo "GATE: FAIL"
exit $fail
