#!/usr/bin/env bash
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
GOTOOLCHAIN=$(awk '$1 == "toolchain" { print $2 }' "$ROOT/engine/go.mod")
[ -n "$GOTOOLCHAIN" ] || { echo "GATE: FAIL: engine/go.mod has no toolchain line, which names the Go version the gate runs" >&2; exit 1; }
export GOTOOLCHAIN
LOGS="$(mktemp -d)"
START=$(date +%s)
NAMES=()
PIDS=()

lane() {
  local name=$1; shift
  ( local t0=$(date +%s); "$@" > "$LOGS/$name.log" 2>&1; local code=$?; echo "$name $code $(( $(date +%s) - t0 ))" > "$LOGS/$name.status"; exit $code ) &
  NAMES+=("$name")
  PIDS+=($!)
}

engine_lane() { cd "$ROOT/engine" && go vet ./... && go test -count=1 -race ./api/... && go test -count=1 $(go list ./... | grep -v /api); }
checks_lane() { cd "$ROOT/checks" && go vet ./... && go test -count=1 ./...; }
staticcheck_lane() {
  local folder
  for folder in engine checks; do
    (cd "$ROOT/$folder" && GOTOOLCHAIN=go1.25.14 go run honnef.co/go/tools/cmd/staticcheck@v0.7.0 ./...) || return 1
  done
}
python_lane() {
  cd "$ROOT/llm" && uv run --quiet --python 3.11 --no-project --with-requirements requirements-dev.txt pytest -q -p no:cacheprovider -rfEs -m "not network" &&
  cd "$ROOT/dataset" && uv run --quiet --python 3.11 --no-project --with-requirements requirements-dev.txt pytest -q -p no:cacheprovider -rfEs
}
python_lint_lane() {
  cd "$ROOT" &&
  uv run --quiet --python 3.11 --no-project --with-requirements llm/requirements-dev.txt ruff check llm dataset &&
  uv run --quiet --python 3.11 --no-project --with-requirements llm/requirements-dev.txt pyright llm &&
  uv run --quiet --python 3.11 --no-project --with-requirements dataset/requirements-dev.txt pyright dataset
}
web_build_and_types_lane() {
  cd "$ROOT/web" &&
  NEXT_DIST_DIR=.next-e2e NEXT_PUBLIC_API_URL=http://localhost:8190 NEXT_TELEMETRY_DISABLED=1 npx next build &&
  git -C "$ROOT" diff --exit-code -- web/tsconfig.json &&
  npx tsc --noEmit -p .
}
web_lint_and_unit_lane() { cd "$ROOT/web" && npx eslint src tests playwright.config.ts vitest.config.ts && npx vitest run; }
comments_lane() { cd "$ROOT" && node --test scripts/*.test.mjs && node scripts/no-new-comments.mjs; }

lane engine engine_lane
lane checks checks_lane
lane staticcheck staticcheck_lane
lane python python_lane
lane python-lint python_lint_lane
lane web-build-types web_build_and_types_lane
lane web-lint-unit web_lint_and_unit_lane
lane no-comments comments_lane

failed=0
for i in "${!NAMES[@]}"; do
  name=${NAMES[$i]}
  wait "${PIDS[$i]}" || failed=1
  read -r _ code secs < "$LOGS/$name.status"
  if [ "$code" = 0 ]; then echo "PASS  $name (${secs}s)"; grep '^SKIPPED' "$LOGS/$name.log"; else echo "FAIL  $name (${secs}s)"; tail -40 "$LOGS/$name.log"; fi
done

if [ "$failed" = 0 ]; then
  t0=$(date +%s)
  if (cd "$ROOT/web" && npx playwright test > "$LOGS/playwright.log" 2>&1); then echo "PASS  playwright ($(( $(date +%s) - t0 ))s)"
  else failed=1; echo "FAIL  playwright ($(( $(date +%s) - t0 ))s)"; tail -80 "$LOGS/playwright.log"; fi
else
  echo "SKIP  playwright (an earlier lane failed)"
fi

echo "gate took $(( $(date +%s) - START ))s, logs in $LOGS"
[ "$failed" = 0 ] && echo "GATE: PASS" || echo "GATE: FAIL"
exit "$failed"
