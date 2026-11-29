.PHONY: verify mutation mutation-go mutation-web contract

verify:
	bash scripts/gate.sh

contract:
	cd engine && go generate ./api

mutation: mutation-go mutation-web

mutation-go:
	cd engine && gremlins unleash --workers 2 --timeout-coefficient 10 ./game
	cd engine && gremlins unleash --workers 2 --timeout-coefficient 10 ./stats

mutation-web:
	cd web && npx stryker run
