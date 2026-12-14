# f1 fail-then-pass: understanding

Base: `harness` at 6e5dace. No file of the repo was changed and no code was pushed. Only measurements were run, in a scratch worktree.

## 1. Task

Add a pull request check that proves the tests a pull request brings could fail:
- find the merge base of the PR's head and its target branch, and list the test files the PR added or changed, per runner (go, pytest for llm and dataset, vitest, playwright, node --test);
- for each runner, check out the merge base, lay the PR's versions of those files over it, run only those files, and require each one to fail there (a compile error counts); name every file that passes;
- the head run is the gate's result, not a second run (see 4.4);
- a PR that changes code but no test fails, unless its text holds a "No new test: reason" line or a "No behaviour change" line (the second also skips the base run); the text reaches the script only through an env variable;
- the job summary lists each file with FAILS ON BASE / PASSES ON BASE, the base sha and the head sha;
- measure the wall time the check adds, using PR 131 as the largest input.

I will not: touch `supabase/migrations/`, any value in `.github/locked-values.json`, `llm/prompts.py`, `llm/parsing.py`, `llm/decide.py`, `llm/providers/openrouter.py`, production settings, or the assertions of any existing test; switch off, narrow or make optional any lane of `scripts/gate.sh` or any job; merge, mark ready, or push to main. The scratch-branch trials are never merged and get deleted after.

## 2. Files

Changed (or, with my pick in 4.9, the same job in a new `.github/workflows/fail-then-pass.yml`, and ci.yml untouched):
- `.github/workflows/ci.yml`: a new job `fail-then-pass` beside `gate` (line 16), `if: pull_request`, checkout with `fetch-depth: 0`, setup-go/uv/node like `gate` (lines 20-35), one step with `BASE_SHA`, `HEAD_SHA` and `PR_BODY` as `env:` only. It does not need `gate`, so the two run in parallel. Callers: GitHub Actions; AGENTS.md line 14 names the jobs; `web/src/lib/tier.ts` line 5 makes any change under `.github/workflows/` groundbreaking, so this PR is groundbreaking by design (tested at `web/src/lib/tier.test.ts:16`).
- `AGENTS.md` line 14: add the job to the list, otherwise the facts file is wrong. Callers: agents only.

New:
- `scripts/fail-then-pass.mjs`: pure functions (selection of test files per runner, code-without-test rule, the two text lines, summary rendering) plus a main block that builds the base worktree, runs each runner and writes `$GITHUB_STEP_SUMMARY`. It must be new: no existing script runs tests at another commit. `scripts/locked-values.mjs` (merge base at line 217, env-only inputs, exported pure functions under a main guard) is the pattern I copy. Called by the new ci.yml step only.
- `scripts/fail-then-pass.test.mjs`: its unit tests. Picked up by the glob `node --test scripts/*.test.mjs` in `scripts/gate.sh:35`, so no gate change is needed. Its comments are checked by `scripts/no-new-comments.mjs`, so neither file may hold a comment.

Not touched: `scripts/gate.sh`, `Makefile`, the configs `web/vitest.config.ts`, `web/playwright.config.ts`, `llm/pytest.ini`, `dataset/pytest.ini` (read only, they decide how one file is run; see 4.3 on `.test.tsx`), `.github/pull_request_template.md` (see 4.9).

How each runner runs one file at the base (worktree under `$RUNNER_TEMP`, like the `proof, base` step at ci.yml line 112):
- go: per file, overlay only that file (other PR test files left at base), run `go test -count=1 ./<pkg> -run '^(<Test/Fuzz/Example names parsed from the file>)$'`. One file at a time because Go compiles a package as a whole: overlaid together, one file's compile error marks every file of the package as failing (measured on PR 131, see 4.5).
- pytest: `uv run ... pytest -q -p no:cacheprovider <file>` from `llm/` (with `-m "not network"`, as at `gate.sh:19`) or `dataset/`.
- vitest: `npx vitest run <file>` in `web/` of the base worktree, after `npm ci` there (or reuse of the head's `node_modules` when `web/package-lock.json` is equal at both commits).
- playwright: base `next build` plus `npx playwright test <file>`, as the proof job does for its base.
- node --test: `node --test <file>` at the base.

## 3. Tests

Existing tests that cover the touched files: none cover `ci.yml` except `tier.test.ts:16` (path is groundbreaking); `scripts/no-new-comments.test.mjs` covers the no-comment rule the new script must obey; the gate itself. No test covers AGENTS.md.

Written first in `scripts/fail-then-pass.test.mjs`, each failing first with `SyntaxError: The requested module './fail-then-pass.mjs' does not provide an export named ...` (module absent), then with a wrong value once a stub exists:
1. selection: changed paths in, files per runner out. `engine/api/x_test.go` to go; `engine/api/x.go` to none; `llm/tests/test_a.py` and `dataset/tests/test_b.py` to pytest with the right cwd; `llm/tests/conftest.py` and `llm/tests/fakes.py` to none; `web/src/lib/a.test.ts` and `.test.tsx` to vitest; `web/tests/a.spec.ts` to playwright; `web/tests/fixture/table.ts` to none; `scripts/a.test.mjs` to node. Expected first failure: missing export, then a wrong map.
2. selection takes only added and modified files from `git diff --name-status`; deleted files never appear; a pure rename (R100) does not count as added (see 4.8).
3. code-without-test: `engine/game/pot.go` alone fails; with `engine/game/pot_test.go` passes; `web/public/why/x.json` alone or a `.md` alone needs nothing.
4. text rule: an exact line `No new test: reason` passes; `No new test:` with nothing after, or only spaces, fails; the phrase inside a sentence, a bullet or a code block does not count; `No behaviour change` exact line passes and returns skip-base; `No behavior change` (US spelling) does not count; CRLF bodies count.
5. go name parsing: `func TestA(t *testing.T)`, `func FuzzB`, `func ExampleC` found; a helper `func testHelper` and a method are not; a file with no test function is reported as having none (not as a pass, not as a fail).
6. verdict per file from exit codes: go build failure counts as fail; pytest exit 5 (nothing collected) and vitest "No test files found" are not a fail but an error of the check, named in the summary.
7. summary: given verdicts, base sha and head sha, the markdown lists each file with FAILS ON BASE or PASSES ON BASE (and "does not compile" separately), plus the two shas.

Trials on scratch branches, never merged (outcomes 2-6): go, pytest, vitest each with (a) a test that fails on base: green; (b) the same change with a test that passes on base: red, naming the file; (c) a test that fails on head: red through `gate`; (d) code, no test, no line: red; (e) "No behaviour change": green, base run skipped; (f) "No new test: reason": green. Plus a run with PR 131's files for cost. Each records the job's wall time.

## 4. Objections

4.1 Compile errors make the check easy to pass. On PR 131 (base aa3187e, head cd999a3) six of the nine engine test files fail at the base only because they do not compile (`undefined: history.UncalledRecord`, `SplitPots returns 1 value`), not because an assertion caught the old behaviour. Any test that calls a new function, with any assertion, even `true == true`, is "FAILS ON BASE". The same holds for a pytest or vitest file importing a new name. My pick: count it as a fail (that is the brief), but print it as "FAILS ON BASE (does not compile)" so the reviewer sees the weak ones. A stronger form (compile against stubs) is out of reach. `make mutation` is the existing tool that actually proves assertions can fail.

4.2 The rule blocks honest work, measured. On PR 131, isolated per file, `engine/api/handsource_test.go` and `engine/api/why_test.go` pass at the base: their edits only move a fixture from schema 3 to 4 so they keep meaning the same thing. `history_test.go` fails on a real assertion. So the largest open PR would be red, with no way out: it does change behaviour, so "No behaviour change" would be a lie. Owner choice: (a) keep the rule per file and accept red; (b) a third PR-text line naming a file that may pass on base with a reason; (c) require only that each added file, and at least one changed file per runner, fail. My pick: (b), it keeps the per-file rule and leaves a written reason a reviewer can reject.

4.3 `.test.tsx` cannot work today. `web/vitest.config.ts:7` includes only `src/**/*.test.ts`. I ran `npx vitest run src/lib/doesnotexist.test.tsx`: "No test files found", exit 1. So a `.test.tsx` file would read FAILS ON BASE without running, and the gate never runs it on the head either. There is no `.test.tsx` in `web/src` today. My pick: treat "no test files found" as an error of the check; widening the include is a separate PR, owner's call.

4.4 Head run: I read the gate's result and do not run the files again. The gate already runs every test, `gate` is a required check on main (branch protection: `gate`, `locked-values`), so trial (c) is red there. Caveat: the gate runs on the merge commit with the target, not on the head commit itself; for this purpose that is the stricter one.

4.5 Go attribution. Overlaying all of a package's PR test files at once makes one compile error fail every file in the package (measured: 8 of 9 PR 131 files "failed", all from two errors). One overlay per file fixes attribution but then a file that needs a helper added in another new `_test.go` of the PR fails to compile for that reason (fooled again, toward pass). My pick: per file, and overlay the PR's `_test.go` files that hold no test function (pure helpers) every time.

4.6 Test support files. `llm/tests/conftest.py`, `fakes.py`, `reply_corpus/`, `dataset/tests/fixtures/`, `web/tests/fixture/`, Go `testdata/` are not tests by the brief's patterns. If not overlaid, a test that relies on a changed fixture fails at the base for the wrong reason (fooled toward pass). If overlaid, a changed conftest can change base behaviour. My pick: overlay them; the code-without-test rule treats them as test files too, not as code.

4.7 Flaky tests fool it toward pass: a flaky test failing at the base by chance reads as proof. Playwright is the likeliest. Not measured.

4.8 Renames: `git diff` with rename detection reports a moved test as R; a pure move would pass at the base and block. My pick: R100 is ignored, R with edits counts as changed.

4.9 PR text: on `pull_request` with the default types (ci.yml line 4), editing the body does not re-run CI, so adding the line needs a push. Choices: add `edited` to ci.yml (re-runs gate and proof on every text edit), or put the job in its own workflow with `types: [opened, synchronize, reopened, edited]` like `.github/workflows/locked-values.yml`. My pick: own workflow file, then the job lives in `.github/workflows/fail-then-pass.yml` instead of ci.yml. The text is free; anyone who can edit the PR can write "No new test: x", and the check cannot judge the reason. The PR template has no slot for these lines; I leave it alone unless the owner wants one.

4.10 Code definition: "not a test under engine/, llm/, dataset/, web/src/, scripts/" makes a README edit under `engine/` or a CSS change under `web/src/` need a line. My pick: exclude `.md`; CSS and components still need a line ("No new test: the proof covers the screen").

4.11 Required or not: only `gate` and `locked-values` are required on main. Unless the owner adds `fail-then-pass` to branch protection, a red result does not block merge. The owner's call; I cannot change it.

4.12 Cost, measured here (4 CPUs) and in CI history:
- go, PR 131 nine files at the base: about 10 s cold (vet build), 3 s warm for all nine runs;
- pytest, one llm file with uv cache warm: 4 s;
- vitest, `npm ci` 12 s here with npm cache, one file 1 s;
- CI history: gate job 296-526 s, its install step 53-187 s; proof job 177 s, its base step (npm ci + build + proof at base) 51 s.
- Estimate in CI (not measured there): 1-2 min for go, pytest and vitest; 3-4 min when a playwright spec changes (browser install plus base build). Run in parallel with gate, which takes 5-9 min, wall time rises little; runner minutes rise by that much per PR. Inside the gate job it would add the same amount to wall time, so I put it outside.
- No limit is set until the trials and PR 131 are measured in CI.

4.13 Not found out: CI times for the new job (no run yet); whether `harness` has protection (only main was read); how playwright behaves at a base where the PR adds a fixture server.

4.14 Self-test: this PR's own `scripts/fail-then-pass.test.mjs` imports a module absent at the base, so it fails there by import error: exactly the weak pass of 4.1.

Hosts that did not answer: none needed.
