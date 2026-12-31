Agents on David's Mac: read `~/dcstack/rules/everyone.md` and your role's file beside it (`manager.md`, `worker.md` or `reviewer.md`) before you write or review code. In the cloud, your brief carries those rules.

## Project
A real-time poker benchmark for LLMs: Go engine (`engine/`), Python model service (`llm/`), Next.js site (`web/`), dataset exporter (`dataset/`).
The model service stays a separate Python service.
Live: https://no-llmit.com and the engine https://no-llmit-engine-production.up.railway.app, whose `/api/usage` shows the provider, hours and tables on.

## Commands
- All checks: `make verify` (runs `scripts/gate.sh`).
- Screen proof: `make proof OUT=dir`, then `make proof-compare BASE=dir HEAD=dir`.
- Run on mock models: `scripts/dev.sh [--seed N]`. Stop: `scripts/stop-server.sh PORT`.
- Deal the test hands again (web and dataset, about 8 minutes): `node --experimental-strip-types web/tests/fixture/gen-snapshot.ts`.
- Check the live app: `scripts/smoke.sh ENGINE_URL SITE_URL`.

## CI
`.github/workflows/ci.yml`, on pull requests and main. Jobs: `gate` (pull requests only, on the merge with main), `scope`, `proof` (screens at base and head), `tier`.
`tier` prints the tier in the job summary, from `web/src/lib/tier.ts`: groundbreaking when a path in its lists changes; routine when no screen can change or the proof is identical; else visible.
`new-tests` fails when a test that the pull request adds also passes without the rest of the pull request; for a test of something that already worked, put `Passes on the old code: <test name>: <reason>` on a line of its own in the pull request text.
Also: `guard` (protected files and removed tests), `roster` (models on OpenRouter), `dataset` (nightly export), `health` (engine answers).

## Test the real app
No verification skill. Run `scripts/dev.sh`. Playwright tests in `web/tests` start their own engine and mock model.

## Deploy
A merge to main deploys the site on Vercel when something in `web/` changed. Railway deploys the engine or model service only when `engine/` or `llm/` changes. An engine deploy drops the hand in progress. After a change of `ATTEMPTS` or `TURN_BUDGET` in `llm/decide.py`, restart the engine, because it reads both once, at its start.
Cloud environment for cloud jobs: the one named in Facts about this Mac; its id stays out of this public repo.
Never without David's yes: production settings of the engine and model service (`TABLES`, `DAILY_CALL_CAP`, `TABLE_OPEN_HOUR`, `TABLE_CLOSE_HOUR`, `LLM_PROVIDER`, `LINEUP`), `supabase/migrations/`, frozen values.

## Frozen values
A pull request fails when it touches a file listed in `.github/locked-values.json` (`settings` holds the frozen values, `checks` the files that judge pull requests) or removes a test. The label `locks-changed` lets it through, but only when the owner adds it.

## Review by hand
What no check can decide. A reviewer looks at each point that the change touches.
- Tests: one that was emptied, expects less than before, is skipped from the inside or from around it, or moved to a folder where nothing runs it. A weak new test in a file or Go folder that doesn't build or load on the old code, because that counts as failing there. The reason in each `Passes on the old code:` line is true.
- The label `locks-changed`: it also covers commits pushed after it was added, so look at what changed since.
- Frozen values: one written straight into another file, past the files listed under `settings`.
- Deploy files (`Dockerfile`, `railway.json`, `web/vercel.json`): nothing builds or runs them before the merge.
- Saved hands and the dataset: old records can still be read.
- Screens: the proof pictures, phone and desktop: layout, wording, and nothing cut off.
- Text of the pull request: true, and in plain words what happens today, why that is a problem and what changes.

## Big changes
The groundbreaking list in `tier.ts`, the saved hand record or dataset format, the model roster in `llm/registry.py`.

## Private plans
They live in `notes/` and are never committed.
