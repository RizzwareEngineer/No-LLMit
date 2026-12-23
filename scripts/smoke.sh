#!/usr/bin/env bash
set -u
[ $# -eq 2 ] || { echo "usage: scripts/smoke.sh ENGINE_URL SITE_URL"; exit 2; }
ENGINE="${1%/}"; SITE="${2%/}"
FAILS=0
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT

pass() { echo "PASS  $1: $2"; }
fail() { echo "FAIL  $1: $2"; FAILS=$((FAILS + 1)); }
code() { local u="$1"; shift; curl -s -m 10 -o "$TMP/body" -D "$TMP/head" -w '%{http_code}' "$@" "$u" || true; }
header() { grep -i "^$1:" "$TMP/head" | head -1 | cut -d: -f2- | tr -d '\r' | sed 's/^ *//'; }

c=$(code "$ENGINE/health")
[ "$c" = 200 ] && pass "engine /health" "200" || fail "engine /health" "status $c"

c=$(code "$ENGINE/api/usage")
body=$(head -c 400 "$TMP/body")
if [ "$c" != 200 ]; then fail "engine /api/usage" "status $c"
elif grep -q '"open":true' "$TMP/body"; then pass "engine /api/usage" "200, table open: $body"
elif grep -q '"open":false' "$TMP/body"; then pass "engine /api/usage" "200, table CLOSED (outside its hours): $body"
else fail "engine /api/usage" "200 but no open state: $body"
fi

curl -sN -m 5 -o "$TMP/live" -D "$TMP/head" "$ENGINE/live" || true
ct=$(header Content-Type)
if [[ "$ct" != text/event-stream* ]]; then fail "engine /live" "Content-Type '$ct'"
elif grep -q '"all":true,"tables":{"' "$TMP/live"; then pass "engine /live" "$ct, every table within 5 s"
else fail "engine /live" "$ct but no tables within 5 s: $(head -c 200 "$TMP/live")"
fi

c=$(code "$ENGINE/dev/pace")
[ "$c" = 404 ] && pass "engine /dev/pace" "404, dev controls off" || fail "engine /dev/pace" "status $c (DEV_CONTROLS is set)"

c=$(code "$ENGINE/api/waitlist" -X POST -H 'Origin: https://smoke-test.invalid' -H 'Content-Type: application/json' --data '{}')
[ "$c" = 403 ] && pass "waitlist foreign Origin" "403" || fail "waitlist foreign Origin" "status $c, want 403"

c=$(code "$SITE/")
missing=""
[ "$(header X-Content-Type-Options)" = nosniff ] || missing+=" X-Content-Type-Options"
[ "$(header X-Frame-Options)" = DENY ] || missing+=" X-Frame-Options"
[ "$(header Referrer-Policy)" = strict-origin-when-cross-origin ] || missing+=" Referrer-Policy"
if [ "$c" != 200 ]; then fail "site /" "status $c"
elif [ -n "$missing" ]; then fail "site /" "200, missing or wrong:$missing"
else pass "site /" "200 with the security headers"
fi

c=$(code "$SITE/about")
to=$(header Location)
if [ "$c" = 307 ] && { [ "$to" = / ] || [ "$to" = "$SITE/" ]; }; then pass "site /about" "307 to /"
else fail "site /about" "status $c, Location '$to', want 307 to /"
fi

[ "$FAILS" -eq 0 ] && echo "ALL PASS" || echo "$FAILS FAILED"
exit $((FAILS > 0))
