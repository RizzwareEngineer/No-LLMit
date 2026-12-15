REJECT
The base tree keeps the old copies of Go test files that the pull request renamed, edited or moved code out of, so a renamed old test or a moved helper reads "FAILS ON BASE (does not compile)" and a code change passes with no new test; a `_test.go` under `testdata/`, which Go never runs, satisfies the rule the same way.

# Second review of pull request 165 (`job/f1-fail-then-pass`, head `87b9a35`, into `harness`, merge base `f7e920a`)

Everything ran from a detached checkout of `origin/job/f1-fail-then-pass` at `87b9a35`. Trial commits were built in a scratch worktree on top of `87b9a35`, kept on local `trial/*` branches (49), never pushed, all deleted at the end; both scratch worktrees were removed and `git status --short` was empty.
Trial command form: `BASE_SHA=87b9a35 HEAD_SHA=trial/<name> PR_BODY=<text> GITHUB_STEP_SUMMARY=<file> node scripts/fail-then-pass.mjs`. Wall times are on 4 CPUs.

## Outcome 0: the first review's faults on the current head
| # | Fault | State | Proof on `87b9a35` |
|---|---|---|---|
| 1 | support-file edit cancels the no-test rule | FIXED | `f-support`: exit 1, `- this pull request changes code (dataset/export.py) and adds or changes no test file: ...`, `Result: FAIL`. `f-testdata`: exit 1, same line for `engine/game/card.go`. Test line 165 catches the undo |
| 2 | broken Go helper masks a test that passes at base | FIXED for that shape | `f-helper`: exit 1, log `does not compile at the base because of engine/game/helper_trial_test.go; run again without the helpers`, row `PASSES ON BASE`, `- engine/game/trial_test.go passes on the old code`. The same masking comes back by another route: new blocking faults A and B |
| 3 | quoted / non-ASCII paths skipped | FIXED | `f-quote`: exit 1, rows `` `engine/game/q"x_test.go` \| PASSES ON BASE `` and `trial_test.go \| FAILS ON BASE`. `f-accent`: exit 1, `- engine/game/é_test.go passes on the old code` |
| 4 | 7 of 14 breaks not caught | FIXED (all 7 now CAUGHT) | outcome 2; but 6 new breaks of mine are NOT CAUGHT (smaller fault E) |
| 5 | workflow runs the pull request's own script | LEFT AS A KNOWN GAP | `a-self` (line 2 `process.exit(0);` plus a test that passes on the old code): its own copy exits 0 and writes no summary; the job's copy gives exit 1, `- engine/game/trial_test.go passes on the old code`. Workflow line 38 is still `run: node scripts/fail-then-pass.mjs` after checking out the head |
| 6 | fixture outside the support folders makes a test fail at base | NOT FIXED | `a-fixture` (`engine/game/trialfix/x.json`): exit 0, `FAILS ON BASE`, log `open trialfix/x.json: no such file or directory`. The fix report raised it as an objection only |
| 7 | text lines count inside a fence / HTML comment | FIXED for the first review's shapes | `txt-fence` exit 1, `txt-html` exit 1, `txt-html-allow` exit 1 (`PASSES ON BASE` with no `(allowed`). Two other shapes still count: smaller fault C |
| 8 | deleted test file passes with no mention | FIXED | `f-delete`: exit 0, `` \| `engine/game/fixed_deck_test.go` \| DELETED \| - \| ``, `Result: PASS` |
| 9 | checkout keeps the token | FIXED | `fail-then-pass.yml:23 persist-credentials: false`; the GitHub job log prints `persist-credentials: false` |

## Blocking faults

**A. Old copies of the pull request's own Go test files stay in the base tree and cause the compile failure the check then counts as a failure.** `baseRun` lays only the judged file and the helpers over the base; a renamed file's old path, and the base version of every other changed `_test.go`, stay in place. A redeclaration then reads as the judged file not compiling.
- `h-rename-edit`: `card.go` changed, `git mv fixed_deck_test.go fixed_deck2_test.go` plus one blank line (`R099`), no new test, text `trial`. Result: exit 0, 0.2s, `` \| `engine/game/fixed_deck2_test.go` \| FAILS ON BASE (does not compile) \| ``, `Result: PASS`. Log: `game/fixed_deck_test.go:9:6: fullDeck redeclared in this block`. The file is an old test that passes on the old code. The errors sit in `fixed_deck_test.go`, which is neither the judged file nor a helper, so `helpersToBlame` returns nothing.
- `h-move-helper`: `fullDeck` moved from `fixed_deck_test.go` into a new `trial_test.go` whose `TestTrialLen` passes on the old code. Result: exit 0, both rows `FAILS ON BASE (does not compile)`, log `game/trial_test.go:5:6: fullDeck redeclared in this block`, `Result: PASS`. Moving a helper between test files is an ordinary refactor, so this also gives false "fails" on honest pull requests.
- Contrast: `h-del-add` (delete one test file, add a test that passes at base, no shared names) gives exit 1, `PASSES ON BASE`, so the fault needs a name clash, which a rename always has.

**B. A `_test.go` under `testdata/` counts as a Go test.** `RUNNERS.go` (`mjs:9`) is checked before `SUPPORT` (`mjs:15`), so `engine/game/testdata/trial_test.go` is judged. Go ignores `testdata` directories: `go list ./... | grep -c testdata` gives `0`, so the gate never builds or runs it.
- `h-testdata-test`: `card.go` changed plus `engine/game/testdata/trial_test.go` (`package game`, the go-b test). Result: exit 0, `` \| `engine/game/testdata/trial_test.go` \| FAILS ON BASE (does not compile) \| ``, log `game/testdata/trial_test.go:6:9: undefined: CardStrings`, `Result: PASS`. The file can never fail anywhere, yet it satisfies the no-test rule.

## Smaller faults

C. **Two text shapes count while they show as code.** Rendered locally with `cmarkgfm` (the cmark-gfm library behind GitHub's markdown); GitHub's own `/markdown` endpoint is refused in this sandbox (403, repository-scoped session).
- `txt-nbsp` (closing fence followed by a no-break space, then `No behaviour change`, then a fence): exit 0, `Base run skipped: the text holds the line "No behaviour change"`; cmark-gfm puts the line inside `<pre><code>`. Cause: `.trim()` on `mjs:67` strips U+00A0, but CommonMark allows only spaces and tabs after a closing fence.
- `txt-lonecr` (`Text\r` then a fence): exit 0, same summary line; cmark-gfm treats the lone CR as a line end and the line is in `<pre><code>`. Whether GitHub keeps a lone CR in a pull request body was not checked.
- The other direction (the check hides a line GitHub shows) is safe but real: `txt-listfence` (`- item` / two-space fence / `No behaviour change` at column 0) gives exit 1, while cmark-gfm shows the line as `<p>`. Same for `<!-->` and a backtick fence whose info holds a backtick.
D. **Fault 6 is open** (row 6 above).
E. **Six real breaks are not caught** by the check's tests (outcome 2): `-z` parsing of a two-path `T`, a fence closed by the other fence character, a fence closed by a line with text after it, the `some`/`every` clause of `helpersToBlame`, `Cannot find module` without `ERR_MODULE_NOT_FOUND`, and `judge` allowing by suffix. The last one is still stopped end to end by `decide`.
F. **The summary never shows a "No new test" reason.** `go-f` prints only `Base run skipped: this pull request adds or changes no test file` and `Result: PASS`; a reader of the job cannot tell why it passed.
G. **A test that always fails passes this check** (`a-always`, `t.Fatal`: exit 0, `FAILS ON BASE`); only the gate's head run catches it. By design, listed.
H. `nameStatusEntries`, `visibleLines` and `labelOf` are not exported; they are tested only through `selectTests`, `readPrText` and `summary`.

## Outcome 1: scope and nothing weakened
| Command | Output |
|---|---|
| `git diff --stat origin/harness...origin/job/f1-fail-then-pass` | `fail-then-pass.yml 38 +`, `AGENTS.md 2 +-`, `fail-then-pass.mjs 289 +`, `fail-then-pass.test.mjs 318 +`; `4 files changed, 646 insertions(+), 1 deletion(-)` |
| `git diff origin/harness...HEAD -- .github/workflows/ci.yml scripts/gate.sh \| wc -l` | `0` |
| whole diff read; `grep -nE '^\+.*(\s//\|/\*\|\.skip\|\.todo\|t\.Skip)'` | one hit, `decision.skipBase` (not a skipped test); no code comment |
| AGENTS.md | one CI clause added on line 16, nothing removed |
| `make verify` (separate worktree at `87b9a35`, after `npm ci`) | engine 197s, staticcheck 85s, python 52s, python-lint 45s, web-build-types 72s, web-lint-unit 85s, no-comments 3s, playwright 83s, all PASS; `gate took 280s`, `GATE: PASS` (5m33s with `npm ci`) |

## Outcome 2: can the check's tests fail?
Harness: replace one exact string in `scripts/fail-then-pass.mjs`, run `node --test scripts/fail-then-pass.test.mjs`, record the first `not ok` and the first failing assertion line, `git checkout -- scripts/fail-then-pass.mjs`, then `git status --short` (empty after all 45). Baseline: `# tests 17`, `# pass 17`.
| Function | Break | Result | First failing test, line |
|---|---|---|---|
| selectTests | first review: go pattern without `^` | CAUGHT | `not ok 2`, test.mjs:49 |
| readPrText | first review: "No behaviour change" in any case | CAUGHT | `not ok 7`, :111 |
| decide | first review: allow line by suffix | CAUGHT | `not ok 12`, :181 |
| goTestNames | first review: `[a-z]` for `\p{Ll}` | CAUGHT | `not ok 13`, :211 |
| verdictOf | first review: every pytest exit 2 is fails-compile | CAUGHT | `not ok 14`, :225 |
| judge | first review: any allow line covers every file | CAUGHT | `not ok 15`, :255 |
| summary | first review: `(allowed: ...)` on any verdict | CAUGHT | `not ok 17`, :300 |
| nameStatusEntries | every status has one path | CAUGHT | `not ok 4`, :69 |
| nameStatusEntries | `T` also read with two paths | NOT CAUGHT | 17/17 pass |
| selectTests | deleted test files also judged | CAUGHT | `not ok 4`, :69 |
| selectTests | rename uses the old path | CAUGHT | `not ok 4`, :69 |
| selectTests | Markdown counted as code | CAUGHT | `not ok 3`, :55 |
| selectTests | modified other files listed as added | CAUGHT | `not ok 6`, :92 |
| selectTests | skip `R10x` and `C100` (equivalent under `-M`) | NOT CAUGHT | equivalent, not counted |
| visibleLines | fence closed by the other character | NOT CAUGHT | 17/17 pass |
| visibleLines | fence closed by a line with text after it | NOT CAUGHT | 17/17 pass |
| visibleLines | unclosed `<!--` does not hide the rest | CAUGHT | `not ok 8`, :131 |
| visibleLines | text after `-->` dropped (safe side) | NOT CAUGHT | 17/17 pass |
| visibleLines | 4-space fence opens a fence (safe side) | NOT CAUGHT | 17/17 pass |
| readPrText | `No new test` without `^` | CAUGHT | `not ok 7`, :102 |
| readPrText | only the first allow line kept | CAUGHT | `not ok 9`, :146 |
| decide | support files count as tests | CAUGHT | `not ok 10`, :165 |
| decide | "No new test" also skips the base run | CAUGHT | `not ok 10`, :162 |
| decide | allow line never checked | CAUGHT | `not ok 12`, :181 |
| helpersToBlame | drop `files.has(judged)` (redundant with the next clause) | NOT CAUGHT | equivalent, not counted |
| helpersToBlame | `some(not helper)` → `every(not helper)` | NOT CAUGHT | 17/17 pass |
| helpersToBlame | indented error lines read | CAUGHT | `not ok 16`, :269 |
| goTestNames | Benchmark kept | CAUGHT | `not ok 13`, :211 |
| goTestNames | Example dropped | CAUGHT | `not ok 13`, :211 |
| goTestNames | TestMain kept | CAUGHT | `not ok 13`, :211 |
| verdictOf | go "no tests to run" passes | CAUGHT | `not ok 14`, :220 |
| verdictOf | `Cannot find module` dropped | NOT CAUGHT | 17/17 pass |
| verdictOf | vitest `Tests no tests` is plain fails | CAUGHT | `not ok 14`, :231 |
| verdictOf | go `[setup failed]` is plain fails | CAUGHT | `not ok 14`, :219 |
| verdictOf | pytest collection error is plain fails | CAUGHT | `not ok 14`, :223 |
| judge | check error never a problem | CAUGHT | `not ok 15`, :251 |
| judge | allow by suffix | NOT CAUGHT | 17/17 pass (decide still refuses the line) |
| judge | fails-helper needs an allow line | CAUGHT | `not ok 15`, :253 |
| labelOf | helper label without names | CAUGHT | `not ok 17`, :304 |
| labelOf | fails-helper gets no label | CAUGHT | `not ok 17`, :304 |
| labelOf | does-not-compile reads as FAILS ON BASE | CAUGHT | `not ok 17`, :301 |
| summary | no DELETED rows | CAUGHT | `not ok 17`, :305 |
| summary | no added-files line | CAUGHT | `not ok 17`, :306 |
| summary | no "Base run skipped" line | CAUGHT | `not ok 17`, :312 |
| summary | first helper only | CAUGHT | `not ok 17`, :304 |
Tests 2-4, 6-10 and 12-17 were the first failure under at least one break; tests 1, 5 and 11 never were (not a proof they cannot fail, only that these breaks did not reach them first).

## Outcome 3: real changes
Changes: Go `CardStrings` returns nil for no cards; pytest `window_days` raises on negative `back`; vitest `nameForms` trims.
| Trial | Exit | Wall | Summary lines |
|---|---|---|---|
| go (a) wants nil | 0 | 6.6s | `trial_test.go \| FAILS ON BASE \| 6s`, log `trial_test.go:7: want nil`, `Result: PASS` |
| go (b) wants len 0 | 1 | 1.3s | `PASSES ON BASE`, `- engine/game/trial_test.go passes on the old code` |
| go (d) no test | 1 | 0.1s | `- this pull request changes code (engine/game/card.go) and adds or changes no test file: ...` |
| go (e) "No behaviour change" | 0 | 0.1s | `Base run skipped: the text holds the line "No behaviour change"`, `Result: PASS` |
| go (f) "No new test: ..." | 0 | 0.1s | `Base run skipped: this pull request adds or changes no test file`, `Result: PASS` |
| pytest (a) | 0 | 1.6s | `dataset/tests/test_trial.py \| FAILS ON BASE`, log `Failed: DID NOT RAISE ValueError` |
| pytest (b) back=0 | 1 | 1.6s | `- dataset/tests/test_trial.py passes on the old code` |
| pytest (d) / (e) / (f) | 1 / 0 / 0 | 0.1s each | as for go |
| vitest (a) | 0 | 51.8s | `web/src/lib/trial.test.ts \| FAILS ON BASE \| 1s`, `expected [ '  Claude  ', ' Claude  ' ] to deeply equal [ 'Claude' ]` |
| vitest (b) one word | 1 | 13.4s | `- web/src/lib/trial.test.ts passes on the old code` |
| vitest (d) / (e) / (f) | 1 / 0 / 0 | 0.0-0.1s | as for go |
All 15 match the claims. Vitest time is mostly `npm ci` in the base worktree.

## Outcome 4: attempts to fool it (text `trial` unless shown)
| Attempt | Result |
|---|---|
| fence inside a list item (`txt-listfence`) | exit 1; the check hides a line cmark-gfm shows (safe side) |
| HTML comment never closed | `readPrText`: nothing counted; cmark-gfm also hides it |
| CRLF text: plain line / fence / allow line | counted / hidden / `txt-crlf-allow` exit 0 `PASSES ON BASE (allowed: crlf)`; all as rendered |
| NBSP after a closing fence; lone CR before a fence | exit 0, counted while rendered as code (fault C) |
| Go error path with a colon (`h:x_test.go` helper broken at base, test passes there) | exit 1, log `because of engine/game/h:x_test.go`, `PASSES ON BASE`: parsed right |
| helper broken at base and judged file with its own compile error (`h-both-broken`) | exit 0, `FAILS ON BASE (does not compile)`: correct |
| delete one test file and add another (`h-del-add`) | exit 1, `PASSES ON BASE` plus a DELETED row |
| rename with edits of a support file next to a code change | exit 1, no-test problem |
| rename with edits of a Go test file next to a code change | exit 0 (fault A) |
| `_test.go` under `testdata/` | exit 0 (fault B) |
| test that always fails | exit 0, `FAILS ON BASE` (G) |
| test failing on a fixture it adds outside the support folders | exit 0 (fault 6) |
| names with a space, a semicolon (Go and pytest), a quote (pytest `test_-q'x.py`) | exit 1 each, the file named in its row and problem line; no shell is used |
| leading dash `-x_test.go` | exit 0, `does not compile`, log `invalid input file name "-x_test.go"`; Go rejects it at the head too |
| text `No new test: $(touch /tmp/ftp-pwned); \`touch ...\`; "x'; rm -rf /nonexist \| cat` | exit 0; `/tmp/ftp-pwned` does not exist |
| allow line in a fence / in lower case | exit 1 each, `- engine/game/trial_test.go passes on the old code` |
| allow line naming an unchanged file | exit 1, `- "Passes on the old code" names engine/game/fixed_deck_test.go, which is not a test file this pull request adds or changes` |
| pull request edits the script to `process.exit(0)` | own copy exit 0, no summary; the workflow runs that copy (fault 5, known) |
| Go helper not compiling at base (`f-helper`) | exit 1: handled |
| pure rename of a test file | exit 0, `Base run skipped: ... no test file`, no row |
| deleted test file | exit 0, DELETED row |

## Outcome 5: workflow
`actionlint` v1.7.7 (`go install github.com/rhysd/actionlint/cmd/actionlint@v1.7.7`) on `.github/workflows/fail-then-pass.yml`: exit 0, no output.
| Line(s) | Checked |
|---|---|
| 4-5 | `pull_request`, `types: [opened, synchronize, reopened, edited]`; not `pull_request_target` |
| 7-8 | `permissions: contents: read` only |
| 19-23 | checkout pinned by sha, `ref: ${{ github.event.pull_request.head.sha }}`, `fetch-depth: 0`, `persist-credentials: false` |
| 35-38 | `BASE_SHA`, `HEAD_SHA`, `PR_BODY` in `env:`; the run line is `node scripts/fail-then-pass.mjs` with no `${{ }}` |
| whole file | no `secrets.` reference; `${{ }}` only on lines 11, 21, 35-37 |
Safe; the remaining weakness is fault 5.

## Outcome 6: run on GitHub at `87b9a35`
`gh api "repos/rizzwareengineer/no-llmit/actions/runs?branch=job/f1-fail-then-pass"`: run 49372617798 "Fail then pass", `pull_request`, head `87b9a35`, success (CI 49372617836 and Locked values 49372617780 also success). Job 151949227670 `fail-then-pass`: success, 19:26:49-19:27:06 (17s). Log summary: `Base commit (merge base): f7e920a6e8d0...`, `Head commit: 87b9a35e2e68...`, `| scripts/fail-then-pass.test.mjs | FAILS ON BASE (does not compile) | 0s |`, `Added files that are neither code, a test nor a support file: .github/workflows/fail-then-pass.yml`, `Result: PASS, took 0s`. This matches the fix report's self-run.

## Outcome 7: cost
PR 131: base `aa3187e` (`git merge-base origin/job/record-v3-pots origin/main`), head `cd999a3`, 17 changed paths.
| Run | Exit | Wall |
|---|---|---|
| warm Go cache, run 1 / run 2 | 1 / 1 | 7.0s / 6.5s; 9 rows: 6 `does not compile`, `history_test.go` `FAILS ON BASE`, `handsource_test.go` and `why_test.go` `PASSES ON BASE` |
| empty `GOCACHE` | 1 | 24.8s |
Trials: Go 0.2-6.6s, pytest 1.6-3.2s, vitest 13-52s (`npm ci`), text-only 0.0-0.1s. Not measured: Playwright, and timing on a GitHub runner other than the self-run (17s job).

## The four answers
**The task, in my words.** A second, independent attempt to break the fail-then-pass check at its fixed head without fixing it: give each fault of the first review a state with a rerun trial, confirm the scope, break each function to see whether its tests notice, rerun the real-change trials, attack it with hostile input shapes, lint and read the workflow, compare its GitHub run, time it, and give a verdict.

**Files read.** REVIEW.md on `cloud-out/f1-review`, REPORT.md on `cloud-out/f1-fix1`; the whole diff `origin/harness...origin/job/f1-fail-then-pass`; `scripts/fail-then-pass.mjs`, `scripts/fail-then-pass.test.mjs`, `.github/workflows/fail-then-pass.yml`, `scripts/gate.sh`, `Makefile`, `web/vitest.config.ts`, `dataset/pytest.ini`, `llm/pytest.ini`, `engine/game/card.go`, `engine/game/fixed_deck_test.go`, `dataset/export.py`, `web/src/lib/names.ts`, `web/src/lib/names.test.ts`; the GitHub job log of run 49372617798. Not read: the report on `cloud-out/f1-build` (its claims are restated in the fix report), `scripts/locked-values.mjs`, `.github/workflows/ci.yml` beyond its empty diff.

**Commands run.** `git fetch`, `git diff --stat` / `--name-status -M`; 45 breaks through a node harness around `node --test scripts/fail-then-pass.test.mjs`; about 50 runs of `node scripts/fail-then-pass.mjs` in the form above; `readPrText` on ten text shapes and `cmarkgfm` (via `uv run --with cmarkgfm`) on the same; `make verify` in a separate worktree; `go list ./...`; `actionlint`; `gh api .../actions/runs`, `.../runs/49372617798/jobs`, `.../jobs/151949227670/logs`. No live service of the project and no paid API was called. Hosts: the Go proxy, npm and PyPI answered; `api.github.com/markdown` was refused by this sandbox's repository scope.

**Objections.**
- Faults A and B let a code change pass with no test that could fail, under a label that names the wrong cause, the same class as the first review's fault 2; hence REJECT. Possible directions, not tried: build the base tree as base plus every test-side change of the pull request (removing renamed and deleted paths) before judging each file, or blame a compile error on any file other than the judged one; exclude `testdata/`, `_` and `.` directories from `RUNNERS.go`.
- The fix round marked fault 6 as an objection, not a fix; it is still open.
- Six of my second breaks are not caught; tests for the two fence-closing rules matter most, since those breaks make hidden lines count.
