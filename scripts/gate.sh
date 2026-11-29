#!/usr/bin/env bash
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
LOGS="$(mktemp -d)"
BASE_REF="${BASE_REF:-origin/main}"
START=$(date +%s)
declare -A LANES

lane() {
  local name=$1; shift
  ( local t0=$(date +%s); "$@" > "$LOGS/$name.log" 2>&1; local code=$?; echo "$name $code $(( $(date +%s) - t0 ))" > "$LOGS/$name.status"; exit $code ) &
  LANES[$name]=$!
}

engine_lane() { cd "$ROOT/engine" && go vet ./... && go test -count=1 ./...; }
python_lane() {
  cd "$ROOT/llm" && PYTHONPATH=. uv run --quiet --python 3.11 --no-project --with-requirements requirements-dev.txt pytest -q -p no:cacheprovider &&
  cd "$ROOT/dataset" && uv run --quiet --python 3.11 --no-project --with-requirements requirements.txt pytest -q -p no:cacheprovider
}
web_build_and_types_lane() {
  cd "$ROOT/web" &&
  NEXT_DIST_DIR=.next-e2e NEXT_PUBLIC_API_URL=http://localhost:8190 NEXT_TELEMETRY_DISABLED=1 npx next build &&
  git -C "$ROOT" diff --exit-code -- web/tsconfig.json &&
  npx tsc --noEmit -p .
}
web_lint_and_unit_lane() { cd "$ROOT/web" && npx eslint --max-warnings 0 src tests playwright.config.ts vitest.config.ts && npx vitest run; }
comments_lane() { cd "$ROOT" && BASE_REF="$BASE_REF" node scripts/no-new-comments.mjs; }

lane engine engine_lane
lane python python_lane
lane web-build-types web_build_and_types_lane
lane web-lint-unit web_lint_and_unit_lane
lane no-comments comments_lane

failed=0
for name in engine python web-build-types web-lint-unit no-comments; do
  wait "${LANES[$name]}" || failed=1
  read -r _ code secs < "$LOGS/$name.status"
  if [ "$code" = 0 ]; then echo "PASS  $name (${secs}s)"; else echo "FAIL  $name (${secs}s)"; tail -40 "$LOGS/$name.log"; fi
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
