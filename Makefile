.PHONY: verify mutation mutation-game mutation-stats

verify:
	bash scripts/gate.sh

mutation: mutation-game mutation-stats

mutation-game:
	cd engine && go run github.com/go-gremlins/gremlins/cmd/gremlins@v0.6.0 unleash --workers 2 --timeout-coefficient 10 ./game

mutation-stats:
	cd engine && GOMAXPROCS=2 go run github.com/go-gremlins/gremlins/cmd/gremlins@v0.6.0 unleash --workers 2 --timeout-coefficient 10 --invert-logical --invert-loopctrl --remove-self-assignments ./stats
