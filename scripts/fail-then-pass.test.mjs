import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decide, goTestNames, judge, readPrText, selectTests, summary, verdictOf } from './fail-then-pass.mjs';

const none = { go: [], pytest: [], vitest: [], playwright: [], node: [] };

test('each test file goes to its runner; code and support files are kept apart', () => {
  const picked = selectTests([
    'M\tengine/api/why_test.go',
    'A\tengine/game/pot_test.go',
    'M\tengine/game/pot.go',
    'A\tllm/tests/test_new.py',
    'M\tdataset/tests/test_card.py',
    'M\tllm/tests/conftest.py',
    'M\tllm/tests/fakes.py',
    'A\tllm/tests/reply_corpus/a.txt',
    'M\tdataset/tests/fixtures/repro_hands.jsonl',
    'A\tengine/api/testdata/x.json',
    'M\tweb/tests/fixture/table.ts',
    'A\tweb/src/lib/a.test.ts',
    'A\tweb/src/components/B.test.tsx',
    'M\tweb/src/lib/a.ts',
    'A\tweb/tests/hand.spec.ts',
    'A\tscripts/x.test.mjs',
    'M\tscripts/gate.sh',
    'M\tllm/app.py',
    'M\tdataset/export.py',
    'M\tweb/public/why/x.json',
    'M\t.github/workflows/ci.yml',
    'M\tAGENTS.md',
  ]);
  assert.deepEqual(picked.tests, {
    go: ['engine/api/why_test.go', 'engine/game/pot_test.go'],
    pytest: ['llm/tests/test_new.py', 'dataset/tests/test_card.py'],
    vitest: ['web/src/lib/a.test.ts', 'web/src/components/B.test.tsx'],
    playwright: ['web/tests/hand.spec.ts'],
    node: ['scripts/x.test.mjs'],
  });
  assert.deepEqual(picked.support, [
    'llm/tests/conftest.py', 'llm/tests/fakes.py', 'llm/tests/reply_corpus/a.txt',
    'dataset/tests/fixtures/repro_hands.jsonl', 'engine/api/testdata/x.json', 'web/tests/fixture/table.ts',
  ]);
  assert.deepEqual(picked.code, ['engine/game/pot.go', 'web/src/lib/a.ts', 'scripts/gate.sh', 'llm/app.py', 'dataset/export.py']);
});

test('a test file outside its runner folder or with the wrong name is not a test', () => {
  const picked = selectTests(['M\tweb/tests/a.test.ts', 'M\tllm/test_x.py', 'M\tllm/tests/x_test.py', 'M\tweb/src/a.spec.ts', 'M\tdataset/testsx/test_a.py']);
  assert.deepEqual(picked.tests, none);
  assert.deepEqual(picked.support, ['web/tests/a.test.ts', 'llm/tests/x_test.py']);
  assert.deepEqual(picked.code, ['llm/test_x.py', 'web/src/a.spec.ts', 'dataset/testsx/test_a.py']);
});

test('a Markdown file is never code', () => {
  assert.deepEqual(selectTests(['M\tengine/README.md', 'A\tweb/src/notes.md', 'M\tllm/README.md', 'M\tengine/main.go']).code, ['engine/main.go']);
});

test('deleted files and pure renames are not brought; a rename with edits and a copy are', () => {
  const picked = selectTests([
    'D\tengine/game/old_test.go',
    'R100\tengine/game/a_test.go\tengine/game/b_test.go',
    'R087\tllm/tests/test_a.py\tllm/tests/test_b.py',
    'C075\tscripts/a.test.mjs\tscripts/b.test.mjs',
    'R100\tengine/game/x.go\tengine/game/y.go',
    'D\tengine/game/z.go',
  ]);
  assert.deepEqual(picked.tests, { ...none, pytest: ['llm/tests/test_b.py'], node: ['scripts/b.test.mjs'] });
  assert.deepEqual(picked.code, ['engine/game/z.go']);
});

test('the PR text lines count only as exact lines', () => {
  assert.deepEqual(readPrText(''), { noNewTest: null, noBehaviourChange: false, passesOnOld: [] });
  assert.deepEqual(readPrText(null), { noNewTest: null, noBehaviourChange: false, passesOnOld: [] });
  assert.equal(readPrText('Intro\r\nNo new test: only a log line changed\r\nend').noNewTest, 'only a log line changed');
  assert.equal(readPrText('No new test:').noNewTest, null);
  assert.equal(readPrText('No new test:   ').noNewTest, null);
  assert.equal(readPrText('No new test:reason').noNewTest, null);
  assert.equal(readPrText('- No new test: reason').noNewTest, null);
  assert.equal(readPrText('    No new test: reason').noNewTest, null);
  assert.equal(readPrText('We say No new test: reason here').noNewTest, null);
  assert.equal(readPrText('no new test: reason').noNewTest, null);
  assert.equal(readPrText('a\nNo behaviour change\nb').noBehaviourChange, true);
  assert.equal(readPrText('No behaviour change  \r').noBehaviourChange, true);
  assert.equal(readPrText('No behavior change').noBehaviourChange, false);
  assert.equal(readPrText('No behaviour change, mostly').noBehaviourChange, false);
  assert.equal(readPrText('* No behaviour change').noBehaviourChange, false);
});

test('a file may pass on the old code only by an exact line with a reason', () => {
  assert.deepEqual(readPrText('Passes on the old code: engine/api/why_test.go: the fixture moved to schema 4\nPasses on the old code: llm/tests/test_a.py: same meaning').passesOnOld, [
    { file: 'engine/api/why_test.go', reason: 'the fixture moved to schema 4' },
    { file: 'llm/tests/test_a.py', reason: 'same meaning' },
  ]);
  for (const bad of ['Passes on the old code: engine/api/why_test.go', 'Passes on the old code: engine/api/why_test.go:', 'Passes on the old code: engine/api/why_test.go:  ', 'Passes on the old code: : reason', '- Passes on the old code: a_test.go: reason', 'passes on the old code: a_test.go: reason']) {
    assert.deepEqual(readPrText(bad).passesOnOld, [], bad);
  }
});

const pick = paths => selectTests(paths.map(p => `M\t${p}`));

test('code with no test fails unless the text says why', () => {
  const codeOnly = pick(['engine/game/pot.go']);
  const failed = decide(codeOnly, readPrText(''));
  assert.equal(failed.ok, false);
  assert.match(failed.problems.join('\n'), /changes code \(engine\/game\/pot\.go\) and adds or changes no test file/);
  assert.deepEqual(decide(codeOnly, readPrText('No new test: logging only')), { ok: true, skipBase: false, problems: [] });
  assert.deepEqual(decide(codeOnly, readPrText('No behaviour change')), { ok: true, skipBase: true, problems: [] });
  assert.equal(decide(pick(['engine/game/pot.go', 'engine/game/pot_test.go']), readPrText('')).ok, true);
  assert.equal(decide(pick(['llm/app.py', 'llm/tests/conftest.py']), readPrText('')).ok, true);
  assert.equal(decide(pick(['web/public/why/x.json', 'README.md', 'engine/README.md']), readPrText('')).ok, true);
});

test('"No behaviour change" skips the base run even when tests changed', () => {
  assert.deepEqual(decide(pick(['engine/game/pot_test.go']), readPrText('No behaviour change')), { ok: true, skipBase: true, problems: [] });
});

test('a file allowed to pass on the old code must be a test file the PR changed', () => {
  const picked = pick(['engine/api/why_test.go', 'engine/api/why.go']);
  assert.equal(decide(picked, readPrText('Passes on the old code: engine/api/why_test.go: fixture moved')).ok, true);
  const wrong = decide(picked, readPrText('Passes on the old code: engine/api/why.go: no\nPasses on the old code: engine/api/x_test.go: no'));
  assert.equal(wrong.ok, false);
  assert.deepEqual(wrong.problems, [
    '"Passes on the old code" names engine/api/why.go, which is not a test file this pull request adds or changes',
    '"Passes on the old code" names engine/api/x_test.go, which is not a test file this pull request adds or changes',
  ]);
});

test('Go test names: tests, fuzz targets and examples, not helpers, methods, benchmarks or TestMain', () => {
  const src = [
    'package game',
    'func TestA(t *testing.T) {}',
    'func Test(t *testing.T) {}',
    'func TestÉtat(t *testing.T) {}',
    'func Testable(t *testing.T) {}',
    'func FuzzB(f *testing.F) {}',
    'func ExampleC() {}',
    'func Example() {}',
    'func TestMain(m *testing.M) {}',
    'func BenchmarkD(b *testing.B) {}',
    'func testHelper(t *testing.T) {}',
    'func (s *suite) TestE(t *testing.T) {}',
    '\tfunc TestF(t *testing.T) {}',
    'func TestG[T any](t *testing.T) {}',
  ].join('\n');
  assert.deepEqual(goTestNames(src), ['TestA', 'Test', 'TestÉtat', 'FuzzB', 'ExampleC', 'Example']);
  assert.deepEqual(goTestNames('package game\nfunc helper() {}\nfunc BenchmarkX(b *testing.B) {}\n'), []);
});

test('verdicts: exit codes and output decide fails, fails as not compiling, passes or a check error', () => {
  assert.equal(verdictOf('go', 0, 'ok  \tx/game\t0.01s'), 'passes');
  assert.equal(verdictOf('go', 1, '--- FAIL: TestA\nFAIL\tx/game'), 'fails');
  assert.equal(verdictOf('go', 1, 'game/pot_test.go:9:2: undefined: SplitPots\nFAIL\tx/game [build failed]'), 'fails-compile');
  assert.equal(verdictOf('go', 1, 'FAIL\tx/newpkg [setup failed]'), 'fails-compile');
  assert.equal(verdictOf('go', 0, 'testing: warning: no tests to run\nok  \tx/game'), 'error');
  assert.equal(verdictOf('pytest', 0, '1 passed'), 'passes');
  assert.equal(verdictOf('pytest', 1, '1 failed'), 'fails');
  assert.equal(verdictOf('pytest', 2, "ImportError: cannot import name 'x'\nInterrupted: 1 error during collection"), 'fails-compile');
  assert.equal(verdictOf('pytest', 5, 'no tests ran'), 'error');
  assert.equal(verdictOf('pytest', 4, 'ERROR: file or directory not found'), 'error');
  assert.equal(verdictOf('vitest', 0, 'Test Files  1 passed (1)'), 'passes');
  assert.equal(verdictOf('vitest', 1, 'Test Files  1 failed (1)\n      Tests  1 failed (1)'), 'fails');
  assert.equal(verdictOf('vitest', 1, 'Error: Failed to resolve import "./x"\n Test Files  1 failed (1)\n      Tests  no tests'), 'fails-compile');
  assert.equal(verdictOf('vitest', 1, 'No test files found, exiting with code 1'), 'error');
  assert.equal(verdictOf('playwright', 0, '3 passed'), 'passes');
  assert.equal(verdictOf('playwright', 1, '1 failed'), 'fails');
  assert.equal(verdictOf('playwright', 1, 'Error: No tests found'), 'error');
  assert.equal(verdictOf('playwright', 1, 'Error: Process from config.webServer was not able to start. Exit code: 1'), 'error');
  assert.equal(verdictOf('playwright', 1, "SyntaxError: The requested module './x' does not provide an export named 'y'"), 'fails-compile');
  assert.equal(verdictOf('node', 0, '# pass 3\n# fail 0'), 'passes');
  assert.equal(verdictOf('node', 1, '# fail 1'), 'fails');
  assert.equal(verdictOf('node', 1, "SyntaxError: The requested module './x.mjs' does not provide an export named 'y'"), 'fails-compile');
  assert.equal(verdictOf('node', 1, "Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/r/scripts/x.mjs'"), 'fails-compile');
});

test('judging: a file passing on the old code fails the check unless the text allows it; a check error never passes', () => {
  const results = [
    { file: 'engine/game/pot_test.go', verdict: 'fails' },
    { file: 'engine/api/why_test.go', verdict: 'passes' },
  ];
  assert.deepEqual(judge(results, []), { ok: false, problems: ['engine/api/why_test.go passes on the old code'] });
  assert.deepEqual(judge(results, [{ file: 'engine/api/why_test.go', reason: 'fixture moved' }]), { ok: true, problems: [] });
  assert.deepEqual(judge([{ file: 'web/src/a.test.tsx', verdict: 'error' }], [{ file: 'web/src/a.test.tsx', reason: 'x' }]), { ok: false, problems: ['web/src/a.test.tsx could not be run on the old code: an error of the check, not a result'] });
  assert.deepEqual(judge([{ file: 'llm/tests/test_a.py', verdict: 'fails-compile' }], []), { ok: true, problems: [] });
});

test('the summary lists each file with its result, the base commit and the head commit', () => {
  const text = summary({
    base: 'aaaa111', head: 'bbbb222',
    results: [
      { file: 'engine/game/pot_test.go', verdict: 'fails', seconds: 3 },
      { file: 'engine/api/history_test.go', verdict: 'fails-compile', seconds: 2 },
      { file: 'engine/api/why_test.go', verdict: 'passes', seconds: 1 },
      { file: 'web/src/a.test.tsx', verdict: 'error', seconds: 1 },
    ],
    allowed: [{ file: 'engine/api/why_test.go', reason: 'fixture moved' }],
    problems: ['web/src/a.test.tsx could not be run on the old code: an error of the check, not a result'],
    skipped: null,
    seconds: 9,
  });
  assert.match(text, /Base commit \(merge base\): `aaaa111`/);
  assert.match(text, /Head commit: `bbbb222`/);
  assert.match(text, /\| `engine\/game\/pot_test\.go` \| FAILS ON BASE \| 3s \|/);
  assert.match(text, /\| `engine\/api\/history_test\.go` \| FAILS ON BASE \(does not compile\) \| 2s \|/);
  assert.match(text, /\| `engine\/api\/why_test\.go` \| PASSES ON BASE \(allowed: fixture moved\) \| 1s \|/);
  assert.match(text, /\| `web\/src\/a\.test\.tsx` \| ERROR OF THE CHECK \| 1s \|/);
  assert.match(text, /- web\/src\/a\.test\.tsx could not be run on the old code/);
  assert.match(text, /Result: FAIL/);
  assert.match(text, /took 9s/);
  const skipped = summary({ base: 'a', head: 'b', results: [], allowed: [], problems: [], skipped: 'the text says "No behaviour change"', seconds: 0 });
  assert.match(skipped, /Base run skipped: the text says "No behaviour change"/);
  assert.match(skipped, /Result: PASS/);
});
