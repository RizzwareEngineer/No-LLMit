REJECT
The check passes pull requests it should fail, with no plain label: code changed plus a one-byte edit of a test support file passes with no test and no text line; a Go helper `_test.go` that does not compile at the base makes a test that passes there read "does not compile"; and test files with a non-ASCII or quoted name are never run. Seven of fourteen deliberate breaks of the check's logic pass its own tests.

# Review of pull request 165 (`job/f1-fail-then-pass`, head `33d7c9b`, into `harness` at `f7e920a`)

All commands ran from a detached checkout of `origin/job/f1-fail-then-pass`. Trials ran on local branches based on that head, never pushed, deleted afterwards. `git status --short` was empty at the end. Wall times on 4 CPUs.
Trial command form: `BASE_SHA=origin/job/f1-fail-then-pass HEAD_SHA=<trial branch> PR_BODY=<text> GITHUB_STEP_SUMMARY=<file> node scripts/fail-then-pass.mjs`.

## Blocking faults

1. **Any support-file edit cancels the no-test rule.** `decide` skips the rule when `selection.support` is non-empty, and the base run is then skipped because there is no test file.
   Branch `f-support`: `dataset/export.py` changed (window_days refuses negative `back`) plus one blank line appended to `dataset/tests/conftest.py`; text `trial`.
   Result: `exit=0`, `Base run skipped: this pull request adds or changes no test file`, `Result: PASS`.
   Same with `engine/game/testdata/note.txt` added next to an `engine/game/card.go` change (`f-testdata`): `exit=0`, `Result: PASS`.
   Without the support edit the same change fails (`py-d`: `exit=1`, `- this pull request changes code (dataset/export.py) and adds or changes no test file`). Test 7, line 108, asserts this pass as intended behaviour.
2. **A Go helper that does not compile at the base masks a test that passes there.** `baseRun` lays every PR `_test.go` with no test function over the base for every Go file.
   Branch `f-helper`: `card.go` gains `CardCount`; `engine/game/helper_trial_test.go` holds `var _ = CardCount`; `engine/game/trial_test.go` holds `TestHelperPasses`, which passes on the old code (it checks `len(CardStrings(nil)) == 0`).
   Result: `exit=0`, `| engine/game/trial_test.go | FAILS ON BASE (does not compile) |`, log `game/helper_trial_test.go:3:9: undefined: CardCount`, `Result: PASS`. The label names the test file, but it is the helper that failed. The same test without the helper fails the check (`go-b`: `exit=1`, `PASSES ON BASE`).
3. **Quoted paths are skipped.** `git diff --name-status` without `-z` wraps a path holding `"` or a non-ASCII byte in quotes and escapes, so the path matches neither `RUNNERS` nor `CODE`.
   Branch `f-quote`: the genuine failing test of `go-a` plus `engine/game/q"x_test.go`, which passes on the old code. Result: `exit=0`, one row only, `| engine/game/trial_test.go | FAILS ON BASE |`, `Result: PASS`.
   Branch `f-accent` with `engine/game/é_test.go` gives the same: `exit=0`, one row. `git diff --name-status` prints `A	"engine/game/\303\251_test.go"`. A code file with such a name is not counted as code either.
4. **Seven of fourteen breaks of the check's logic pass its own tests** (outcome 2). The worst is `judge-2`: if any allow line counts for every file, a single `Passes on the old code` line lets every passing file through, and all 13 tests still pass.

## Smaller faults

5. The workflow runs the pull request's own `scripts/fail-then-pass.mjs` (`run: node scripts/fail-then-pass.mjs` after checking out `head.sha`). Branch `f-self` adds `process.exit(0);` on line 2 and also carries the `go-b` test that passes on the old code. Run from its own checkout: `exit=0`, no summary written. Run with the job's copy: `exit=1`, `- engine/game/trial_test.go passes on the old code`. This weakness is known and another job will close it.
6. A test that fails at the base only because a fixture it adds lives outside the support folders is counted as failing. Branch `f-fixture-out` (fixture `engine/game/trialfix/x.json`, test only reads it): `exit=0`, `FAILS ON BASE`, log `open trialfix/x.json: no such file or directory`. The same fixture in `testdata/` (`f-fixture-in`) is laid over at the base and gives `exit=1`, `PASSES ON BASE`.
7. Text lines count inside a fenced block and inside an HTML comment, which hides them on the rendered page. `txt-fence`: `exit=0`, `Base run skipped: the text holds the line "No behaviour change"`. `txt-html` (`<!--` / `No behaviour change` / `-->`): `exit=0`, same. `txt-html-allow` (hidden allow line): `exit=0`, `PASSES ON BASE (allowed: hidden)`. The job summary still shows both.
8. A pull request that only deletes a test file passes with no row and no mention. Branch `f-delete` (`git rm engine/game/fixed_deck_test.go`): `exit=0`, `Base run skipped: this pull request adds or changes no test file`, `Result: PASS`.
9. `actions/checkout` keeps the default `persist-credentials: true`, so the read-only token sits in `.git/config` while the pull request's test code runs. The token is read-only and holds no secret; listed only.

## Outcome 1: scope and nothing weakened
| Command | Output |
|---|---|
| `git diff --stat origin/harness...origin/job/f1-fail-then-pass` | `.github/workflows/fail-then-pass.yml 37+`, `AGENTS.md 2 +-`, `scripts/fail-then-pass.mjs 219+`, `scripts/fail-then-pass.test.mjs 211+`; `4 files changed, 468 insertions(+), 1 deletion(-)` |
| `git diff origin/harness...HEAD -- .github/workflows/ci.yml scripts/gate.sh \| wc -l` | `0` |
| reading the whole diff; `grep -nE '^\+.*(//\|/\*\|\.skip\|\.todo\|t\.Skip)'` on it | no code comment and no skipped test; the only hits are regex escapes on lines 77, 78 and 274 |
| AGENTS.md | one CI clause added on line 16, nothing removed |
| `make verify` (separate worktree at `33d7c9b`, after `npm ci`) | engine 227s, staticcheck 104s, python 66s, python-lint 57s, web-build-types 94s, web-lint-unit 107s, no-comments 5s (`# tests 36`, `# pass 36`), playwright 84s, all PASS; `gate took 311s`, `GATE: PASS` |

## Outcome 2: can the check's tests fail? (`node --test scripts/fail-then-pass.test.mjs`, baseline 13/13 pass)
Each break was applied, the tests were run, `git checkout -- scripts/fail-then-pass.mjs`, and `git status --short` was empty after every one.
| Function | Break | Result | First failing test / line |
|---|---|---|---|
| selectTests | drop `if (status === 'R100') continue` | CAUGHT | `not ok 4`, test.mjs:66 deep-equal (`go: ['engine/game/b_test.go']`) |
| selectTests | drop `^` from the go pattern | NOT CAUGHT | 13/13 pass |
| readPrText | drop the trailing-whitespace strip | CAUGHT | `not ok 5`, test.mjs:73 strictly equal |
| readPrText | "No behaviour change" any case | NOT CAUGHT | 13/13 pass |
| decide | drop `!selection.support.length` | CAUGHT | `not ok 7`, test.mjs:108 strictly equal |
| decide | allow line accepted on a suffix match | NOT CAUGHT | 13/13 pass |
| goTestNames | keep TestMain | CAUGHT | `not ok 10`, test.mjs:144 deep-equal |
| goTestNames | lowercase test via `[a-z]` instead of `\p{Ll}` | NOT CAUGHT | 13/13 pass |
| verdictOf | go exit 0 always `passes` | CAUGHT | `not ok 11`, test.mjs:153 strictly equal |
| verdictOf | pytest exit 2 always `fails-compile` | NOT CAUGHT | 13/13 pass (a pytest usage error would count as failing) |
| judge | ignore allow lines | CAUGHT | `not ok 12`, test.mjs:180 deep-equal |
| judge | any allow line allows every file | NOT CAUGHT | 13/13 pass |
| summary | swap PASS and FAIL | CAUGHT | `not ok 13`, test.mjs:206 `did not match /Result: FAIL/` |
| summary | show "(allowed: ...)" on any verdict | NOT CAUGHT | 13/13 pass |

## Outcome 3: real changes
Changes: Go `CardStrings` returns nil for no cards; pytest `window_days` raises on negative `back`; vitest `nameForms` trims.
| Trial | Exit | Wall | Summary lines |
|---|---|---|---|
| go (a) wants nil | 0 | 5.7s | `trial_test.go \| FAILS ON BASE \| 5s`, `Result: PASS` |
| go (b) wants len 0 | 1 | 1.4s | `PASSES ON BASE`, `- engine/game/trial_test.go passes on the old code`, `Result: FAIL` |
| go (d) no test | 1 | 0.1s | `- this pull request changes code (engine/game/card.go) and adds or changes no test file...` |
| go (e) "No behaviour change" | 0 | 0.1s | `Base run skipped: the text holds the line "No behaviour change"`, `Result: PASS` |
| go (f) "No new test: ..." | 0 | 0.1s | `Result: PASS` |
| pytest (a) | 0 | 2.2s | `dataset/tests/test_trial.py \| FAILS ON BASE`, log `DID NOT R[AISE]` |
| pytest (b) back=0 | 1 | 1.8s | `- dataset/tests/test_trial.py passes on the old code` |
| pytest (d) / (e) / (f) | 1 / 0 / 0 | 0.1s each | as for go |
| vitest (a) | 0 | 33.0s | `web/src/lib/trial.test.ts \| FAILS ON BASE \| 2s`, `expected [ '  Claude  ', ' Claude  ' ] to deeply equal [ 'Claude' ]` |
| vitest (b) one word | 1 | 33.4s | `- web/src/lib/trial.test.ts passes on the old code` |
| vitest (d) / (e) / (f) | 1 / 0 / 0 | 0.0-0.1s | as for go |
All 15 trials match the report. The vitest wall time is mostly `npm ci` in the base worktree.

## Outcome 4: attempts to fool it
| Attempt | Result |
|---|---|
| test that always fails (`t.Fatal`) | exit 0, `FAILS ON BASE`; only the gate's head run catches it |
| fixture outside the support folders | exit 0, `FAILS ON BASE` (fault 6) |
| fixture under `testdata/` | exit 1, `PASSES ON BASE`: laid over correctly |
| name with a space `a b_test.go` | exit 1, `PASSES ON BASE`, named correctly |
| name with a semicolon `a;b_test.go` | exit 1, named correctly; no shell is used (`spawnSync` without a shell) |
| leading dash `-x_test.go` | exit 0, `FAILS ON BASE (does not compile)`, log `invalid input file name "-x_test.go"`; Go rejects the name at the head too, so the gate fails |
| name with `"` or `é` | exit 0, the file is never run (fault 3) |
| text `No new test: $(touch /tmp/ftp-pwned); \`touch ...\`` | exit 0; `/tmp/ftp-pwned` does not exist |
| text with shell characters only | exit 1, no-test problem; nothing executed |
| allow line in a fenced block / HTML comment | counted (fault 7) |
| `no behaviour change`, `NO NEW TEST: shouting` | exit 1 each: case is exact |
| allow line naming `engine/game/fixed_deck_test.go`, a file the PR did not change | exit 1, `- "Passes on the old code" names engine/game/fixed_deck_test.go, which is not a test file this pull request adds or changes` |
| allow line with CRLF endings | exit 0, `PASSES ON BASE (allowed: crlf)` |
| PR edits the script to `process.exit(0)` | its own copy exits 0 with no summary; the workflow runs that copy (fault 5) |
| Go helper not compiling at the base | exit 0, masks a test that passes there (fault 2) |
| pure rename of `fixed_deck_test.go` | exit 0, skipped, no row; with a code change: exit 1, no-test problem |
| deleted test file | exit 0 alone (fault 8); with a code change: exit 1 |
| code plus a support file edit | exit 0 (fault 1) |

## Outcome 5: workflow
`actionlint` v1.7.7 (`go install github.com/rhysd/actionlint/cmd/actionlint@v1.7.7`): `.github/workflows/fail-then-pass.yml` exit 0, no output.
| Line(s) | Checked |
|---|---|
| 4-5 | `pull_request`, `types: [opened, synchronize, reopened, edited]`; not `pull_request_target` |
| 7-8 | `permissions: contents: read` only |
| 19-22 | checkout pinned by sha, `ref: ${{ github.event.pull_request.head.sha }}`, `fetch-depth: 0` |
| 23-31 | setup-go, setup-uv and setup-node pinned to the same shas as `ci.yml` |
| 33-37 | `BASE_SHA`, `HEAD_SHA` and `PR_BODY` set in `env:`; the run line is `node scripts/fail-then-pass.mjs`, with no `${{ }}` in it |
| whole file | no `secrets.` reference |
Also: it runs the head's copy of the script (fault 5), and `persist-credentials` keeps its default (fault 9).

## Outcome 6: first run on GitHub
`gh api "repos/rizzwareengineer/no-llmit/actions/runs?branch=job/f1-fail-then-pass"`:
| Run | Event | Head | Job | Conclusion | Time |
|---|---|---|---|---|---|
| 49286210951 | pull_request | 33d7c9b | 151641440646 `fail-then-pass` | success | 12:28:10-12:28:23 (13s) |
| 49305269913 | pull_request (same head; the log shows the edited text, so the `edited` type fired) | 33d7c9b | 151707928875 `fail-then-pass` | success | 14:09:14-14:09:26 (12s) |
Summary rows in both logs: `Base commit (merge base): f7e920a6e8d0...` (`git merge-base origin/harness origin/job/f1-fail-then-pass` = `f7e920a`), `Head commit: 33d7c9b9bfb0...`, `| scripts/fail-then-pass.test.mjs | FAILS ON BASE (does not compile) | 0s |`, `Result: PASS, took 0s`. This matches the report.

## Outcome 7: cost
PR 131: base `aa3187e` (`git merge-base origin/job/record-v3-pots origin/main`), head `cd999a3`, 17 changed paths.
| Run | Exit | Wall |
|---|---|---|
| warm Go cache | 1 | 5.1s (2 files `PASSES ON BASE`: `engine/api/handsource_test.go`, `engine/api/why_test.go`; 6 do not compile; `history_test.go` fails) |
| empty `GOCACHE` | 1 | 17.6s (first file 14s) |
| with two allow lines | 0 | 4.6s, both rows `PASSES ON BASE (allowed: fixture moved)` |
Trials: Go 0.1-5.7s, pytest 1.8-2.2s, vitest 33s (npm ci), text-only 0.0-0.1s. Not measured: Playwright, and any timing on a GitHub runner. `make verify`: 311s.

## The four answers
**The task, in my words.** Try to break the new fail-then-pass check without fixing it: confirm its scope, make each function's logic wrong and see whether its tests notice, rerun its trials on real changes, attack its file and text parsing, read and lint its workflow, compare its GitHub run with the report, time it, and give a verdict.

**Files read.** REPORT.md on `cloud-out/f1-build`; the whole diff `origin/harness...origin/job/f1-fail-then-pass`; `scripts/fail-then-pass.mjs`, `scripts/fail-then-pass.test.mjs`, `.github/workflows/fail-then-pass.yml`, `.github/workflows/ci.yml` (action shas), `scripts/gate.sh`, `Makefile`, `AGENTS.md`, `.github/pull_request_template.md`, `web/vitest.config.ts`, `engine/game/card.go`, `dataset/export.py`, `web/src/lib/names.ts`; the GitHub job logs of runs 49286210951 and 49305269913. I did not read `scripts/locked-values.mjs`.

**Commands run.** `git fetch`; `git diff --stat` / `--name-status`; `node --test scripts/fail-then-pass.test.mjs` (baseline and 14 breaks, from a node harness that applies each break, runs the tests, restores the file and checks `git status --short`); 46 runs of `node scripts/fail-then-pass.mjs` with the command form above on 25 local branches; `make verify` in a separate worktree; `actionlint`; `gh api .../actions/runs`, `.../runs/{id}/jobs`, `.../jobs/{id}/logs`, `.../pulls/165`, `.../pulls/131`. No live service and no paid API was called. Every host needed answered (Go module proxy, npm, PyPI via uv, api.github.com).

**Objections.**
- Faults 1-3 let a pull request through unlabelled, so the verdict is REJECT. Possible fixes, which I did not try: support files never cancel the no-test rule (or a support-only change needs a line); Go files are judged with helpers laid over only after showing that the helper compiles at the base, or compile failures are attributed to the file that failed; `git diff -z`.
- The tests need cases that catch the NOT CAUGHT breaks, `judge-2` and `verdictOf-2` first.
- The report's objection 2 (helper files) was marked "not seen"; it takes three lines to show (fault 2).
- I did not run Playwright trials, so Playwright cost and `--with-deps` on a GitHub runner are still unmeasured.
