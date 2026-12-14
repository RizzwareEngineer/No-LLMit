# f1 fail-then-pass: build report

Branch `job/f1-fail-then-pass`, head commit `33d7c9b9bfb026a0f52e9791f6ebcbb49e85964d`, based on `harness` at `f7e920a`. No pull request opened, nothing merged, nothing marked ready. All trial branches were local only and are deleted.

## 1. The task, in my words

A new check, in its own workflow, that on each pull request lists the test files the pull request adds or changes, lays them over the merge base and runs each one there. Each must fail on the old code; one that passes fails the check by name, unless the pull request text allows that file with a reason. The head run is the gate's. A pull request that changes code with no test file fails unless its text says why ("No new test: <reason>") or says "No behaviour change", which also skips the base run. The summary lists every file with its result and both commits.

## 2. Files touched

- `scripts/fail-then-pass.mjs` (new, 219 lines). Pure functions: `selectTests` (line 20), `readPrText` (38), `decide` (46), `goTestNames` (58), `verdictOf` (66), `judge` (88), `summary` (104). `baseRun` (140) builds a `git worktree` at the merge base, lays files over it and runs each runner. Main block (203) reads `BASE_SHA`, `HEAD_SHA`, `PR_BODY` from the environment only, writes `$GITHUB_STEP_SUMMARY`, exits 1 on any problem.
- `scripts/fail-then-pass.test.mjs` (new, 13 tests). Picked up by `node --test scripts/*.test.mjs` in `scripts/gate.sh:35`; no gate change.
- `.github/workflows/fail-then-pass.yml` (new). `pull_request` types opened, synchronize, reopened, edited; `permissions: contents: read`; no secrets; checkout of the head sha with `fetch-depth: 0`; setup-go/uv/node pinned to the same shas as `ci.yml`; one step with the PR text in `env: PR_BODY` (line 36), the run line is only `node scripts/fail-then-pass.mjs` (line 37).
- `AGENTS.md` line 16: one clause for `fail-then-pass` in the CI list.

Not touched: `.github/workflows/ci.yml`, `scripts/gate.sh`, `Makefile`, any config, any existing test, `supabase/`, the locked files and values. `git diff origin/harness job/f1-fail-then-pass -- scripts/gate.sh .github/workflows/ci.yml` is empty.

How each runner runs at the base:
- go: per file, `go test -count=1 -run '^(<Test|Fuzz|Example names>)$' ./<pkg>` in `engine/`; the PR's `_test.go` files with no test function are laid over every time; each judged file is restored after its run.
- pytest: per file, `uv run ... pytest -q -p no:cacheprovider [-m "not network" for llm] tests/<file>` in `llm/` or `dataset/`, as in `gate.sh`.
- vitest: `npm ci` once in the base `web/`, then `npx vitest run <file>` per file.
- playwright: `npm ci`, `npx playwright install --with-deps chromium`, `next build` with the gate's env, then `npx playwright test <file>` per file. A failed setup step marks those files ERROR OF THE CHECK.
- node: `node --test <file>` at the base root.
- Support files (anything else under `llm/tests/`, `dataset/tests/`, `web/tests/`, and `engine/**/testdata/`) are laid over first; for the no-test rule they count as tests.

Verdicts: go `[build failed]`/`[setup failed]`, pytest exit 2 with "error(s) during collection", vitest "Tests  no tests", node/playwright SyntaxError / missing export / module not found give FAILS ON BASE (does not compile). pytest exit 3-5, vitest "No test files found", playwright "No tests found" or a webServer that did not start, go "no tests to run" give ERROR OF THE CHECK, which never passes.

## 3. Tests added (`scripts/fail-then-pass.test.mjs`)

1. `each test file goes to its runner; code and support files are kept apart` (line 7)
2. `a test file outside its runner folder or with the wrong name is not a test` (46)
3. `a Markdown file is never code` (53)
4. `deleted files and pure renames are not brought; a rename with edits and a copy are` (57)
5. `the PR text lines count only as exact lines` (70)
6. `a file may pass on the old code only by an exact line with a reason` (88)
7. `code with no test fails unless the text says why` (100)
8. `"No behaviour change" skips the base run even when tests changed` (112)
9. `a file allowed to pass on the old code must be a test file the PR changed` (116)
10. `Go test names: tests, fuzz targets and examples, not helpers, methods, benchmarks or TestMain` (127)
11. `verdicts: exit codes and output decide fails, fails as not compiling, passes or a check error` (148)
12. `judging: a file passing on the old code fails the check unless the text allows it; a check error never passes` (174)
13. `the summary lists each file with its result, the base commit and the head commit` (185)

Failing output before the code existed. With no module: `not ok 1 - scripts/fail-then-pass.test.mjs`, `code: 'ERR_MODULE_NOT_FOUND'`. With a stub exporting the seven names returning empty values: tests 1, 2, 4-13 `not ok`, test 3 `ok`. Test 3 could not fail, so I tightened it (a `.go` file beside the `.md` files must come back as code); then `# pass 0 / # fail 13`. The webServer assertion in test 11 was added later and seen failing (`not ok 11`, `actual: 'fails'`) with that branch of `verdictOf` removed, then restored. After the code: `# pass 13 / # fail 0`.

## 4. Objections

1. Compile failures are the common case. On PR 131, 6 of 9 files are FAILS ON BASE (does not compile) (`undefined: history.SchemaV3`, `undefined: Uncalled`); this pull request's own test file is too. The label shows them, nothing stronger is checked. `make mutation` is the tool that proves assertions.
2. Go helper files: a PR `_test.go` with no test function is laid over for every Go file. If that helper does not compile at the base, every Go file of its package reads "does not compile". Not seen in the trials.
3. vitest: Vite turns a missing named import into `undefined` rather than a load error, so a vitest file calling a new function may read FAILS ON BASE (a TypeError) rather than "does not compile". Not checked.
4. Playwright cost: one spec took 60 s (npm ci 14 s, browser 9 s, next build 17 s, the spec 15 s). Every spec restarts the fixture servers, so ten changed specs would take several minutes. `--with-deps` uses sudo apt on the runner; it worked here as root, not yet on GitHub.
5. `edited` also fires on a title edit, and every run repeats the whole base run.
6. A line inside a fenced code block of the text counts; only indented, bulleted or in-sentence forms are refused.
7. The node selection takes `scripts/**/*.test.mjs`, the gate runs only `scripts/*.test.mjs`. No nested test exists today.
8. Head run (decision 4.4): the gate runs on the merge commit with the target, not on the head commit alone.
9. Required or not is the owner's choice; no repository setting touched.

## 5. Outcomes

1. Selection: **done**. Tests 1-4 (failing output in section 3). Merge base: main block runs `git merge-base "$BASE_SHA" <head>`; workflow checks out with `fetch-depth: 0`.
2. Base run: **done**. Trials (a)/(b) for Go, pytest, vitest, plus playwright and node:
   - command form for every trial: `BASE_SHA=job/f1-fail-then-pass HEAD_SHA=<trial branch> PR_BODY=trial GITHUB_STEP_SUMMARY=<file> node scripts/fail-then-pass.mjs`
   - Go (a), change `CardStrings` to return nil for no cards, test wants nil: exit 0, wall 14 s, `| engine/game/trial_test.go | FAILS ON BASE | 14s |` with `--- FAIL: TestCardStringsOfNoCardsIsNil` / `trial_test.go:7: want nil`; `Result: PASS`.
   - Go (b), same change, test wants length 0: exit 1, 1 s, `| engine/game/trial_test.go | PASSES ON BASE |`, `- engine/game/trial_test.go passes on the old code`, `Result: FAIL`.
   - pytest (a), `window_days` refuses a negative `back`: exit 0, 5 s, `FAILED tests/test_trial.py::test_negative_back_is_refused - Failed: DID NOT R...`, `| dataset/tests/test_trial.py | FAILS ON BASE |`.
   - pytest (b), same change, test of `back=0`: exit 1, 1 s, `- dataset/tests/test_trial.py passes on the old code`.
   - vitest (a), `nameForms` trims: exit 0, 16 s (npm ci 13 s), `AssertionError: expected '  Claude  ' to be 'Claude'`, `| web/src/lib/trial.test.ts | FAILS ON BASE | 1s |`.
   - vitest (b), same change, one-word name: exit 1, 15 s, `- web/src/lib/trial.test.ts passes on the old code`.
   - playwright + node, a blank line added to `web/tests/about.spec.ts` and a new `scripts/trial.test.mjs` importing a new module: exit 1, 60 s, `| web/tests/about.spec.ts | PASSES ON BASE | 15s |`, `| scripts/trial.test.mjs | FAILS ON BASE (does not compile) | 0s |`.
   - `.test.tsx` (decision 3): exit 1, 15 s, `No test files found, exiting with code 1`, `| web/src/lib/trial.test.tsx | ERROR OF THE CHECK |`.
3. Head run: **done**; the check reads nothing and runs nothing on the head, the gate is the head run. Trial (c), a new Go test that fails on both: check exit 0 (`FAILS ON BASE`, `Result: PASS`); `make verify` on that branch: `--- FAIL: TestTrialFailsOnTheHead`, `FAIL  engine (143s)`, `SKIP  playwright`, `GATE: FAIL`, exit 2. A first version of (c) also carried the `CardStrings` change, which breaks saved snapshots in `engine/api` (`record_snapshot_test.go:94`) and so hid the game failure; I rebuilt (c) as the test alone.
4. No test, no pass: **done**. Tests 5-9. Trials on a branch changing `engine/game/card.go` only:
   - (d) text without a line: exit 1, `- this pull request changes code (engine/game/card.go) and adds or changes no test file: ...`, `Result: FAIL`.
   - (e) text with `No behaviour change`: exit 0, `Base run skipped: the text holds the line "No behaviour change"`, `Result: PASS`.
   - (f) text with `No new test: trial of the text rule`: exit 0, `Result: PASS`. `No new test:` with no reason: exit 1.
   - Env only: workflow lines 36-37.
5. Summary: **done**. Test 13; the trial summaries (example from PR 131 below) hold the base commit, the head commit and one row per file.
6. Cost: **done** for these inputs, measured on 4 CPUs here (not on GitHub): Go 1-14 s, pytest 1-5 s, vitest 15-16 s, playwright one spec 60 s, text-only runs 0-1 s. PR 131 (merge base `aa3187e`, head `cd999a3`, 17 files, 9 engine test files): 12 s with a warm Go build cache, 20 s with an empty `GOCACHE`; exit 1:
   - FAILS ON BASE (does not compile): `engine/api/hand_end_test.go`, `engine/api/record_pots_test.go`, `engine/api/record_v2_test.go`, `engine/api/stats_test.go`, `engine/game/invariants_test.go`, `engine/game/rules_pots_test.go`
   - FAILS ON BASE: `engine/history/history_test.go` (`--- FAIL: TestReadHandsSkipsASchemaItDoesNotKnow`)
   - PASSES ON BASE: `engine/api/handsource_test.go`, `engine/api/why_test.go`
   - With two `Passes on the old code: <file>: fixture moved from schema 3 to 4` lines: exit 0, 5 s, both rows `PASSES ON BASE (allowed: ...)`.
   No limit set; the job's `timeout-minutes: 30` matches the proof job.
7. Nothing weakened: **done**. Diff touches no lane, job or config (section 2). `make verify` on `33d7c9b`: all lanes PASS (engine 196 s, staticcheck 75 s, python 38 s, python-lint 18 s, web-build-types 67 s, web-lint-unit 75 s, no-comments 7 s, playwright 80 s), `gate took 276s`, `GATE: PASS`; the no-comments lane log shows `# tests 36 / # pass 36`, including the 13 new tests.

Self-run (what CI will compute for this pull request): `BASE_SHA=origin/harness HEAD_SHA=job/f1-fail-then-pass PR_BODY=""`: exit 0, `| scripts/fail-then-pass.test.mjs | FAILS ON BASE (does not compile) |`, `Result: PASS`.

## 6. Not run

- The workflow on GitHub. Its first run, on the pull request the manager opens into `harness`, must show: a job `fail-then-pass` in workflow "Fail then pass", green; a summary with `Base commit (merge base)` = the merge base with `harness` (`f7e920a…` if harness has not moved), `Head commit` = the pushed head, one row `scripts/fail-then-pass.test.mjs | FAILS ON BASE (does not compile)`, `Result: PASS`; and an edit of the pull request text starting a new run of this job only.
- Wall time on a GitHub runner, and `playwright install --with-deps` there.
- No workflow linter (actionlint) run; the YAML was only parsed.
- Hosts that did not answer: none needed.

## 7. Proposed pull request text

### What Changed
- New check `fail-then-pass` (`.github/workflows/fail-then-pass.yml`, `scripts/fail-then-pass.mjs`): lists the test files the pull request adds or changes (Go, pytest, vitest, Playwright, node --test), lays them and test support files over the merge base, runs each there and fails if one passes on the old code. Compile and import failures count as failing and are labelled "does not compile".
- The pull request text: `No new test: <reason>` or `No behaviour change` lets code without a test through (the second skips the base run); `Passes on the old code: <file>: <reason>` lets one changed test file pass on the old code. The text reaches the script only through an environment variable.
- `AGENTS.md`: the check named in the CI list.

### Verification
- `scripts/fail-then-pass.test.mjs`: 13 tests, seen failing on a stub before the code, now passing; run by the gate's node lane.
- `make verify`: GATE: PASS (276 s).
- Local trials for Go, pytest, vitest, Playwright and node: a test that fails on the old code passes the check; one that passes on the old code fails it by name; a test failing on the head turns the gate red; code without a test fails unless the text says why.
- PR 131 as input: 12-20 s; 7 files fail on the old code (6 by not compiling), 2 pass and are named.

### Risk and Rollback
- Groundbreaking tier (a new file under `.github/workflows/`). ci.yml and the gate are unchanged.
- The new job is not required by branch protection; a red result does not block a merge unless the owner makes it required.
- Pull requests that only move fixtures (as PR 131 does for two files) need a `Passes on the old code` line.
- Rollback: delete the workflow file and the two scripts, revert the AGENTS.md line.

### Deploy Notes
- No deploy: nothing under `engine/` or `llm/` changes, the site is unchanged. No production setting touched.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_01MAUGaV6UyZCW9Vf4jHxar9
