.PHONY: verify mutation mutation-game mutation-stats proof proof-compare

OUT ?= web/proof-out
DIFF ?= web/proof-out/proof-diff.json

verify:
	bash scripts/gate.sh

proof:
	cd web && NEXT_DIST_DIR=.next-e2e NEXT_PUBLIC_API_URL=http://localhost:8190 NEXT_TELEMETRY_DISABLED=1 npx next build && PROOF_OUT=$(abspath $(OUT)) npx playwright test -c tests/proof/config.ts

proof-compare:
	node --experimental-strip-types --no-warnings web/tests/proof/compare.ts $(BASE) $(HEAD) $(DIFF)

mutation: mutation-game mutation-stats

mutation-game:
	cd engine && go run github.com/go-gremlins/gremlins/cmd/gremlins@v0.6.0 unleash --workers 2 --timeout-coefficient 10 ./game

mutation-stats:
	cd engine && GOMAXPROCS=2 go run github.com/go-gremlins/gremlins/cmd/gremlins@v0.6.0 unleash --workers 2 --timeout-coefficient 10 --invert-logical --invert-loopctrl --remove-self-assignments ./stats
