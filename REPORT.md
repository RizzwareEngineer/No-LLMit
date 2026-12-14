# f1 fail-then-pass: fix round 1 report

Branch `job/f1-fail-then-pass`, new head `87b9a35e2e6850575f16bc2f69d4ce4e7185edab`, one commit on top of `33d7c9b` (history not rewritten, fast-forward push). No pull request opened, nothing merged, nothing marked ready. Trial branches were local only and are deleted.

## 1. The task, in my words

Close the faults that the review of PR 165 found in the fail-then-pass check:
- support files must not satisfy the no-test rule;
- a broken Go helper must not hide a test that passes at the base;
- unusual path names must be read exactly;
- the check's own tests must catch the seven breaks that got through;
- hidden text must not count;
- deleted tests must be listed;
- the checkout must not keep a token.

For each fault: a test first, seen failing, then the fix, then the reviewer's trial rerun.

## 2. What the failed version assumed

I worked this out from REVIEW.md before editing. I am writing it here at the end of the round, not before the edits.
- A support file edit is evidence of testing: `decide` counted `selection.support` as tests (old line 49).
- Every helper `_test.go` from the pull request compiles at the base, so any compile error belongs to the judged file (old lines 166-173).
- `git diff --name-status` prints names as they are. Without `-z`, git quotes names that hold `"`, a control byte or a non-ASCII byte (core.quotePath).
- The raw pull request text is what a reader sees. Fenced blocks and HTML comments say otherwise.
- A pull request only adds or edits tests; deletions were dropped silently.
- Tests checked only the correct side of each rule. No case sat just across a boundary: a lowercase non-ASCII letter, another case, a suffix, a second file, a failing row with an allow entry, or a pytest usage error.

The common thread is that the check trusted its inputs to have the shape a well-behaved pull request gives, and its tests used only those shapes. Round 2, if needed, should test hostile shapes of the inputs first.

## 3. Files touched

- `scripts/fail-then-pass.mjs` changes:
  - `nameStatusEntries` (line 20) parses NUL-separated `--name-status -z` output.
  - `selectTests` (30) takes that output and also returns `deleted` (test files with status D) and `otherAdded` (added, copied or renamed files that are neither code, a test nor a support file).
  - `visibleLines` (55) drops lines inside ``` / ~~~ fences and HTML comments, and inline `<!-- -->` spans; `readPrText` (81) uses it.
  - `decide` (89) no longer exempts code changes that come with support files.
  - `helpersToBlame` (109) reads the file names from Go's `file.go:line:col:` error lines (unindented only), relative or absolute, and returns the helpers when every error is in a helper.
  - `labelOf` (157) adds the `FAILS ON BASE (helper does not compile: ...)` label.
  - `summary` (159) adds DELETED rows and the added-files line.
  - `baseRun` Go loop (around line 225): on a compile failure blamed on helpers, it restores the helpers to the base (line 234), runs the judged file alone, then lays the helpers back.
  - The main block (278) uses `git diff --name-status -z -M`.
- `scripts/fail-then-pass.test.mjs`: tests extended and added (section 4).
- `.github/workflows/fail-then-pass.yml` line 23: `persist-credentials: false`.
- `AGENTS.md`: unchanged in this round.

`git diff --stat origin/harness...HEAD`: the same 4 files as before (`fail-then-pass.yml` 38+, `AGENTS.md` 2 +-, `fail-then-pass.mjs` 289+, `fail-then-pass.test.mjs` 318+). `git diff origin/harness...HEAD -- .github/workflows/ci.yml scripts/gate.sh | wc -l` gives `0`.

## 4. Tests added or changed (`scripts/fail-then-pass.test.mjs`)

- Helper `nameStatusZ` (line 6) turns tab lines into `-z` output; every `selectTests` call now goes through it.
- Changed:
  - `a test file outside its runner folder or with the wrong name is not a test` (47): adds `web/src/engine/a_test.go` and `tools/engine/b_test.go`.
  - `deleted files and pure renames are not brought; ...; a deleted test file is listed` (58): asserts `deleted`.
  - `the PR text lines count only as exact lines` (95): adds `no behaviour change`, `No Behaviour Change` and `NO BEHAVIOUR CHANGE`.
  - `code with no test fails unless the text says why` (157): code plus conftest, testdata or a web fixture now fails; support files alone pass.
  - `a file allowed to pass on the old code must be a test file the PR changed` (177): suffixes and partial names are refused.
  - `Go test names ...` (191): adds `Testéclair`, `Fuzzλ` and `Exampleß`.
  - `verdicts ...` (215): a real pytest collection error (exit 2, `Interrupted: 1 error during collection`) gives fails-compile; a real usage error (exit 2, `ERROR: usage: ... unrecognized arguments: --bogus`) and an empty exit 2 give error. The outputs were captured from pytest here.
  - `judging ...` (244): with two passing files, an allow line for either one alone leaves the other as a problem; `fails-helper` passes.
  - `the summary lists ...` (275): allow entries for non-passing rows are never shown (exactly one `allowed:`); a helper row, a DELETED row, the added-files line, and a summary with only a deletion (PASS).
- New:
  - `paths are read exactly as git writes them with -z: quotes, spaces, semicolons, tabs, newlines and non-ASCII bytes` (74);
  - `added files that are neither code, a test nor a support file are listed apart` (90);
  - `a line inside a fenced code block or an HTML comment is not read` (116);
  - `a Go compile failure is blamed on the helpers only when every error is in a helper file` (259).

Before the fix, on head `33d7c9b` plus a stub `helpersToBlame` (without it the module does not load: `not ok 1 - scripts/fail-then-pass.test.mjs`): `# pass 6`, `# fail 11`. Tests 1-6, 8, 10, 12, 16 and 17 fail. Tests 7, 13, 14 and 15 pass, because they target breaks, not the head (see outcome 4). After the fix: `# pass 17`, `# fail 0`.

## 5. Outcomes

To tie each test to its own fault, I undid each fix alone in the final code and ran `node --test scripts/fail-then-pass.test.mjs`. Every undo failed exactly one test (`# fail 1`).

All trials use the reviewer's command form: `BASE_SHA=job/f1-fail-then-pass HEAD_SHA=<trial branch> PR_BODY=<text> GITHUB_STEP_SUMMARY=<file> node scripts/fail-then-pass.mjs`. The trial branches are based on the new head `87b9a35` and are built as REVIEW.md describes them.

1. **Support files never count: done.**
   - Undo (`decide` exempts support): `not ok 10 - code with no test fails unless the text says why`, first failing line test.mjs:165 (`decide(pick(['llm/app.py', 'llm/tests/conftest.py'])...).ok, false`).
   - f-support (`dataset/export.py` refuses negative `back`, one blank line added to `dataset/tests/conftest.py`, text `trial`): `exit=1`, `Base run skipped: this pull request adds or changes no test file`, `- this pull request changes code (dataset/export.py) and adds or changes no test file: ...`, `Result: FAIL`.
   - f-testdata (`card.go` change plus `engine/game/testdata/note.txt`): `exit=1`, `- this pull request changes code (engine/game/card.go) and adds or changes no test file: ...`, `Result: FAIL`.
2. **Go helpers: done.**
   - Undo (`helpersToBlame` never blames): `not ok 16`, test.mjs:264.
   - f-helper: `exit=1`, `| engine/game/trial_test.go | PASSES ON BASE | 1s |`, `- engine/game/trial_test.go passes on the old code`, `Result: FAIL`. The log shows `does not compile at the base because of engine/game/helper_trial_test.go; run again without the helpers`.
   - Extra trial f-helper-used (the test calls a helper that needs the new `CardCount`): `exit=0`, `| engine/game/trial_test.go | FAILS ON BASE (helper does not compile: engine/game/helper_trial_test.go) | 0s |`, log `game/trial_test.go:6:5: undefined: countOf`.
   - Extra trial f-helper-own (the test itself calls `CardCount`): `exit=0`, `FAILS ON BASE (does not compile)`, because the errors are in both files.
3. **Exact paths: done.**
   - Undo (the old newline/tab parsing applied to the same input): `not ok 5`, test.mjs:84.
   - f-quote: `exit=1`, rows `| engine/game/q"x_test.go | PASSES ON BASE | 1s |` and `| engine/game/trial_test.go | FAILS ON BASE | 1s |`, `- engine/game/q"x_test.go passes on the old code`, `Result: FAIL`.
   - f-accent: `exit=1`, rows `| engine/game/trial_test.go | FAILS ON BASE | 1s |` and `| engine/game/é_test.go | PASSES ON BASE | 0s |`, `- engine/game/é_test.go passes on the old code`, `Result: FAIL`.
   - All runners still use `spawnSync` with an argument array and no shell; the main block now uses `-z` (mjs:278).
4. **The seven breaks: done.** Applied to the final code one at a time, restored after each:

| Break | Result | First failing test, line |
|---|---|---|
| selectTests: go pattern without `^` | CAUGHT, `# fail 1` | `not ok 2`, test.mjs:49 `assert.deepEqual(picked.tests, none)` |
| readPrText: "No behaviour change" any case | CAUGHT | `not ok 7`, test.mjs:111 |
| decide: allow line by suffix (`t.endsWith(file)`) | CAUGHT | `not ok 12`, test.mjs:181 |
| goTestNames: `[a-z]` instead of `\p{Ll}` | CAUGHT | `not ok 13`, test.mjs:211 |
| verdictOf: every pytest exit 2 is fails-compile | CAUGHT | `not ok 14`, test.mjs:225 (usage error) |
| judge: any allow line covers every file (`!allowed.length`) | CAUGHT | `not ok 15`, test.mjs:255 |
| summary: "(allowed: ...)" on any verdict | CAUGHT | `not ok 17`, test.mjs:300 |

   `verdictOf` already decided pytest exit 2 from the output (`errors? during collection`); now both sides are tested with real pytest output.
5. **Hidden text: done.**
   - Undo (raw lines): `not ok 8`, test.mjs:131.
   - txt-fence (code change; text `Text` followed by a fenced block holding `No behaviour change`): `exit=1`, `- this pull request changes code (engine/game/card.go) and adds or changes no test file: ...`, `Result: FAIL`.
   - txt-html (`<!--` / `No behaviour change` / `-->`): `exit=1`, the same problem line, `Result: FAIL`.
   - txt-html-allow (the go-b test, which passes on the old code, with the allow line inside a comment): `exit=1`, `| engine/game/trial_test.go | PASSES ON BASE | 0s |` with no `(allowed`, `- engine/game/trial_test.go passes on the old code`, `Result: FAIL`.
6. **Deleted tests listed: done.**
   - Undo (no `deleted` push): `not ok 4`, test.mjs:71.
   - Undo (no DELETED row in the summary): `not ok 17`, test.mjs:305.
   - f-delete (`git rm engine/game/fixed_deck_test.go`): `exit=0`, `| engine/game/fixed_deck_test.go | DELETED | - |`, `Result: PASS`.
7. **No token left: done.** `fail-then-pass.yml:23 persist-credentials: false`. `actionlint` v1.7.7 (`go install github.com/rhysd/actionlint/cmd/actionlint@v1.7.7`) on the workflow: exit 0, no output. The script only runs local git commands (`worktree`, `merge-base`, `diff`, `show`), so it needs no credentials.
8. **Nothing else changes: done.**
   - The diff stat and the empty ci.yml/gate.sh diff are in section 3.
   - `make verify` on `87b9a35`: engine 199s, staticcheck 74s, python 34s, python-lint 20s, web-build-types 66s, web-lint-unit 74s, no-comments 7s (`# tests 40`, `# pass 40`, `# fail 0`), playwright 81s. All PASS; `gate took 280s`, `GATE: PASS`.
   - Self-run (`BASE_SHA=origin/harness HEAD_SHA=job/f1-fail-then-pass PR_BODY=""`): exit 0, `| scripts/fail-then-pass.test.mjs | FAILS ON BASE (does not compile) | 0s |`, `Added files that are neither code, a test nor a support file: .github/workflows/fail-then-pass.yml`, `Result: PASS`.

Known gap, the added-files line: **done as written, but see objection 1.** It is covered by the test at line 90 and the summary test at line 306.

## 6. Objections

1. Under the current `CODE` pattern (mjs:16), every non-Markdown file under `engine/`, `llm/`, `dataset/`, `web/src/` or `scripts/` is code. So the reviewer's fixture example `engine/game/trialfix/x.json` counts as code, and the new line does not name it. The line names files such as `web/public/...`, `.github/...` or root files. To make the line catch such fixtures, code would have to be defined by file extension, which would loosen the no-test rule. That is the owner's call, so I did not change it.
2. Playwright treats its file arguments as regular expressions. A spec name holding `(`, `[` or `+` gives `No tests found`, which is ERROR OF THE CHECK. That fails loudly rather than silently. I did not change it and have no trial for it.
3. The fence and comment scanner can only err toward reading fewer lines:
   - a fence inside a list item hides later lines at column 0 that GitHub would show;
   - `<!--` inside inline code starts a comment.
   Either can make a real line not count; neither can make a hidden line count.
4. `helpersToBlame` reads only unindented `name.go:line:` lines. Error lines with a prefix (if `go vet` ever adds one) stay "does not compile". Not seen here.
5. A test blamed on a helper costs a second `go test` run (f-helper: 16 s in total, most of it the first build).
6. Reviewer fault 5 (the workflow runs the pull request's own copy of the script) is unchanged, as a known gap for a later job.

## 7. Not run

- The workflow on GitHub with this head. Its next run on PR 165 should show the same self-run summary as section 5 (outcome 8).
- Playwright and vitest trials in this round. Their code paths are unchanged apart from path parsing.
- Hosts that did not answer: none (Go module proxy, npm and PyPI via uv all answered).

New head commit: `87b9a35e2e6850575f16bc2f69d4ce4e7185edab`.
