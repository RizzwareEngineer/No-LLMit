import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { READ, commandFor, goTestNames, linesOf, sortChanges, verdictOf } from './fail-then-pass.mjs';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'fail-then-pass.mjs');

const testOf = (name, body, from = './sum.mjs') => `import assert from 'node:assert/strict';\nimport { test } from 'node:test';\nimport { sum } from '${from}';\ntest('${name}', () => { ${body} });\n`;
const OLD_SUM = 'export const sum = (a, b) => a - b;\n';
const NEW_SUM = 'export const sum = (a, b) => a + b;\n';
const PROVES = testOf('adds', 'assert.equal(sum(1, 2), 3);');
const PASSES_ON_BOTH = testOf('zero', 'assert.equal(sum(0, 0), 0);');

function repository(t, before, change, { text = '', env = {}, moveBase } = {}) {
  const repo = realpathSync(mkdtempSync(join(tmpdir(), 'fail-then-pass-test-')));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const git = (...rest) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...rest], { cwd: repo, encoding: 'utf8' }).trim();
  const write = files => {
    for (const [path, content] of Object.entries(files)) {
      if (content === null) { rmSync(join(repo, path)); continue; }
      mkdirSync(dirname(join(repo, path)), { recursive: true });
      writeFileSync(join(repo, path), content);
    }
  };
  const commit = files => { write(files); git('add', '-A'); git('commit', '-qm', 'x'); return git('rev-parse', 'HEAD'); };
  git('init', '-q', '-b', 'main');
  const start = commit({ 'scripts/sum.mjs': OLD_SUM, ...before });
  const baseTip = moveBase ? commit(moveBase) : start;
  git('checkout', '-q', '-b', 'change', start);
  if (typeof change === 'function') { change({ write, rename: (from, to) => renameSync(join(repo, from), join(repo, to)) }); commit({}); } else commit(change);
  const temp = join(repo, '.git', 'temp');
  mkdirSync(temp);
  const summaryFile = join(repo, '.git', 'summary');
  return {
    options: { cwd: repo, encoding: 'utf8', env: { ...process.env, BASE_SHA: baseTip, HEAD_SHA: 'change', PR_TEXT: text, GITHUB_STEP_SUMMARY: summaryFile, RUNNER_TEMP: temp, ...env } },
    summary: () => existsSync(summaryFile) ? readFileSync(summaryFile, 'utf8') : '',
    assertClean: () => {
      assert.equal(git('worktree', 'list').split('\n').length, 1, 'the separate tree has no entry left');
      assert.deepEqual(readdirSync(temp), [], 'the separate tree is removed');
    },
  };
}

function pullRequest(...args) {
  const { options, summary, assertClean } = repository(...args);
  const ran = spawnSync('node', [SCRIPT], options);
  assertClean();
  return { code: ran.status, log: ran.stdout + ran.stderr, summary: summary() };
}

const beating = path => `import { spawn } from 'node:child_process';\nspawn('node', ['-e', 'setInterval(() => fs.appendFileSync(${JSON.stringify(path)}, "x"), 20)'], { detached: true, stdio: 'ignore' });\nsetInterval(() => {}, 1000);\n`;
const beats = path => existsSync(path) ? readFileSync(path).length : 0;

async function assertStopped(path) {
  const before = beats(path);
  assert.ok(before > 0, 'the process had started');
  await setTimeout(300);
  assert.equal(beats(path), before, 'no process lives on');
}

const rowOf = (summary, file) => summary.split('\n').find(line => line.startsWith(`| ${file} |`)) ?? '';

test('a new test that fails on the old code passes the check', t => {
  const { code, summary } = pullRequest(t, {}, { 'scripts/sum.mjs': NEW_SUM, 'scripts/sum.test.mjs': PROVES }, { env: { NODE_TEST_CONTEXT: 'child-v8' } });
  assert.match(rowOf(summary, 'scripts/sum.test.mjs'), /\| fails \| 0 \/ 1 \/ 0/);
  assert.match(summary, /Result: PASS/);
  assert.equal(code, 0);
});

test('a new test that passes on the old code fails the check by name, also beside one that proves the change', t => {
  const { code, summary } = pullRequest(t, {}, { 'scripts/sum.mjs': NEW_SUM, 'scripts/sum.test.mjs': PROVES, 'scripts/zero.test.mjs': PASSES_ON_BOTH });
  assert.match(rowOf(summary, 'scripts/zero.test.mjs'), /PASSES/);
  assert.match(summary, /- scripts\/zero\.test\.mjs passes on the old code/);
  assert.doesNotMatch(summary, /- scripts\/sum\.test\.mjs passes/);
  assert.equal(code, 1);
});

test('one line lets exactly the file it names pass on the old code, and the summary shows its reason', t => {
  const change = { 'scripts/sum.mjs': NEW_SUM, 'scripts/zero.test.mjs': PASSES_ON_BOTH, 'scripts/a-zero.test.mjs': PASSES_ON_BOTH };
  const { code, summary } = pullRequest(t, {}, change, { text: 'Passes on the old code: scripts/a-zero.test.mjs: guards zero' });
  assert.match(summary, /- Passes on the old code: scripts\/a-zero\.test\.mjs: guards zero/);
  assert.match(summary, /- scripts\/zero\.test\.mjs passes on the old code/);
  assert.doesNotMatch(summary, /- scripts\/a-zero\.test\.mjs passes/);
  assert.equal(code, 1);
  delete change['scripts/zero.test.mjs'];
  assert.equal(pullRequest(t, {}, change, { text: 'Passes on the old code: scripts/a-zero.test.mjs: guards zero' }).code, 0);
  assert.equal(pullRequest(t, {}, change, { text: 'Passes on the old code: scripts/a-zero.test.mjs:' }).code, 1, 'no reason');
});

test('an old test renamed and edited beside a code change is judged and proves nothing; a pure rename is no test at all', t => {
  const long = PASSES_ON_BOTH + "test('more', () => { assert.equal(sum(5, 0), 5); });\n".repeat(5);
  const edited = pullRequest(t, { 'scripts/old.test.mjs': long }, ({ write, rename }) => {
    rename('scripts/old.test.mjs', 'scripts/new.test.mjs');
    write({ 'scripts/sum.mjs': NEW_SUM, 'scripts/new.test.mjs': `${long}\n` });
  });
  assert.match(edited.summary, /- scripts\/new\.test\.mjs passes on the old code/);
  assert.doesNotMatch(edited.summary, /Deleted test files/);
  assert.equal(edited.code, 1);
  const pure = pullRequest(t, { 'scripts/old.test.mjs': long }, ({ write, rename }) => {
    rename('scripts/old.test.mjs', 'scripts/new.test.mjs');
    write({ 'scripts/sum.mjs': NEW_SUM });
  });
  assert.match(pure.summary, /no test proves it/);
  assert.equal(pure.code, 1);
});

test('a test moved to where its runner finds it is a new test', t => {
  const { code, summary } = pullRequest(t, { 'scripts/testdata/zero.test.mjs': PASSES_ON_BOTH }, ({ write, rename }) => {
    rename('scripts/testdata/zero.test.mjs', 'scripts/zero.test.mjs');
    write({ 'scripts/sum.mjs': NEW_SUM });
  });
  assert.match(rowOf(summary, 'scripts/zero.test.mjs'), /PASSES/);
  assert.equal(code, 1);
});

test('a product file named like a pattern is restored alone', t => {
  const { summary } = pullRequest(t, { 'scripts/s*.mjs': 'export {};\n', 'scripts/s.test.mjs': PASSES_ON_BOTH }, { 'scripts/s*.mjs': 'export const s = 1;\n', 'scripts/sum.mjs': NEW_SUM, 'scripts/s.test.mjs': PROVES });
  assert.match(rowOf(summary, 'scripts/s.test.mjs'), /\| fails[ ;]/);
});

test('a helper moved between test files does not make either file fail on the old code', t => {
  const helper = 'export const zero = () => 0;\n';
  const user = "import { zero } from './a.test.mjs';\n";
  const { code, summary } = pullRequest(t,
    { 'scripts/a.test.mjs': helper + PASSES_ON_BOTH, 'scripts/b.test.mjs': user + PASSES_ON_BOTH },
    { 'scripts/sum.mjs': NEW_SUM, 'scripts/a.test.mjs': PASSES_ON_BOTH, 'scripts/b.test.mjs': helper + PASSES_ON_BOTH });
  assert.match(rowOf(summary, 'scripts/a.test.mjs'), /PASSES/);
  assert.match(rowOf(summary, 'scripts/b.test.mjs'), /PASSES/);
  assert.equal(code, 1);
});

test('an added file that is not code is there on the old code: a fixture and any other', t => {
  const reads = path => testOf('reads', `assert.equal(sum(0, 0), JSON.parse(readFileSync(new URL('${path}', import.meta.url), 'utf8')));`) + "import { readFileSync } from 'node:fs';\n";
  const { code, summary } = pullRequest(t, {}, {
    'scripts/sum.mjs': NEW_SUM, 'scripts/testdata/zero.json': '0', 'scripts/plain/zero.json': '0',
    'scripts/a.test.mjs': reads('./testdata/zero.json'), 'scripts/b.test.mjs': reads('./plain/zero.json'),
  });
  assert.match(rowOf(summary, 'scripts/a.test.mjs'), /PASSES/);
  assert.match(rowOf(summary, 'scripts/b.test.mjs'), /PASSES/);
  assert.equal(code, 1);
});

test('the old product is complete: changed data has its old text, deleted and renamed code is back, added code is gone', t => {
  const seen = `import assert from 'node:assert/strict';\nimport { existsSync, readFileSync } from 'node:fs';\nimport { test } from 'node:test';\nconst at = p => new URL(p, import.meta.url);\ntest('old tree', () => {
    assert.equal(readFileSync(at('./data.json'), 'utf8'), '1');
    assert.deepEqual(['./gone.mjs', './deep/moved.mjs', './deep/moved2.mjs', './added.mjs'].map(p => existsSync(at(p))), [true, true, false, false]);
  });\n`;
  const moved = 'export const moved = 1;\n'.repeat(9);
  const { summary } = pullRequest(t, { 'scripts/data.json': '1', 'scripts/gone.mjs': 'export {};\n', 'scripts/deep/moved.mjs': moved },
    { 'scripts/data.json': '2', 'scripts/gone.mjs': null, 'scripts/deep/moved.mjs': null, 'scripts/deep/moved2.mjs': moved, 'scripts/added.mjs': 'export const added = 1;\n', 'scripts/tree.test.mjs': seen });
  assert.match(rowOf(summary, 'scripts/tree.test.mjs'), /PASSES \| 1 \/ 0 \/ 0/);
});

test('Go: a test that passes on the old code is found out when another test file of the pull request does not compile there', t => {
  const goTest = (name, body, more = '') => `package sum\n\nimport "testing"\n\nfunc ${name}(t *testing.T) {\n\t${body}\n}\n${more}`;
  const isZero = 'func isZero(n int) bool { return n == 0 }\n';
  const weak = goTest('TestZero', 'if !isZero(Sum(0, 0)) { t.Fatal() }');
  const { code, summary } = pullRequest(t, {
    'engine/go.mod': 'module x\n\ngo 1.21\n',
    'engine/sum/sum.go': 'package sum\n\nfunc Sum(a, b int) int { return a - b }\n',
    'engine/sum/b_test.go': goTest('TestB', 'if !isZero(Sum(1, 1)) { t.Fatal() }', isZero),
    'engine/sum/moved_test.go': goTest('TestMoved', 'if Sum(3, 0) != 3 { t.Fatal() }'),
  }, {
    'engine/sum/sum.go': 'package sum\n\nfunc Sum(a, b int) int { return a + b }\n\nfunc Twice(a int) int { return Sum(a, a) }\n',
    'engine/sum/a_test.go': weak,
    'engine/extra/extra.go': 'package extra\n\nfunc One() int { return 1 }\n',
    'engine/extra/extra_test.go': 'package extra_test\n\nimport (\n\t"testing"\n\t"x/extra"\n)\n\nfunc TestOne(t *testing.T) { extra.One() }\n',
    'engine/sum/uses_test.go': 'package sum\n\nimport (\n\t"testing"\n\t"x/extra"\n)\n\nfunc TestUses(t *testing.T) { Sum(extra.One(), 1) }\n',
    'engine/sum/b_test.go': goTest('TestB', 'if !isZero(Twice(0)) { t.Fatal() }', isZero),
    'engine/sum/c_test.go': goTest('TestC', 'if Sum(1, 1) != 2 { t.Fatal() }'),
    'engine/sum/moved_test.go': null,
    'engine/sum/moved2_test.go': goTest('TestMoved', 'if Sum(3, 0) != 3 { t.Fatal() }') + '\n',
  });
  assert.match(rowOf(summary, 'engine/sum/a_test.go'), /PASSES; run without engine\/extra\/extra_test\.go, engine\/sum\/uses_test\.go, engine\/sum\/b_test\.go/);
  assert.match(rowOf(summary, 'engine/sum/b_test.go'), /\| does not compile: read what it asserts; run without engine\/extra\/extra_test\.go, engine\/sum\/uses_test\.go \|/);
  assert.match(rowOf(summary, 'engine/sum/c_test.go'), /\| fails[ ;]/);
  assert.match(rowOf(summary, 'engine/sum/moved2_test.go'), /PASSES/);
  assert.match(rowOf(summary, 'engine/extra/extra_test.go'), /\| does not compile: read what it asserts \|/);
  assert.match(rowOf(summary, 'engine/sum/uses_test.go'), /does not compile: read what it asserts; run without engine\/extra\/extra_test\.go/);
  assert.equal(code, 1);
});

test('Go: the old code runs with the Go version that its own go.mod names', t => {
  const version = execFileSync('go', ['env', 'GOVERSION'], { cwd: tmpdir(), encoding: 'utf8' }).trim();
  const { log } = pullRequest(t, { 'engine/go.mod': `module x\n\ngo 1.21\n\ntoolchain ${version}\n` }, {
    'engine/go.mod': 'module x\n\ngo 1.21\n',
    'engine/v_test.go': 'package x\n\nimport (\n\t"os"\n\t"testing"\n)\n\nfunc TestV(t *testing.T) { t.Log("runs with " + os.Getenv("GOTOOLCHAIN")) }\n',
  }, { env: { GOTOOLCHAIN: 'auto' } });
  assert.ok(log.includes(`runs with ${version}\n`), log);
});

test('a deleted test file is named, and so is one moved to where no runner looks', t => {
  const { code, summary } = pullRequest(t, { 'scripts/gone.test.mjs': PASSES_ON_BOTH, 'scripts/moved.test.mjs': PROVES }, { 'scripts/gone.test.mjs': null, 'scripts/moved.test.mjs': null, 'scripts/testdata/moved.test.mjs': PROVES });
  assert.match(summary, /Deleted test files:\n\n- scripts\/gone\.test\.mjs\n- scripts\/moved\.test\.mjs\n/);
  assert.match(summary, /neither product nor a judged test:\n\n- scripts\/testdata\/moved\.test\.mjs/);
  assert.equal(code, 0);
});

test('code without a test fails, unless a line outside every code block and comment says why', t => {
  const change = { 'scripts/sum.mjs': NEW_SUM };
  const codeFor = text => pullRequest(t, {}, change, { text }).code;
  const none = pullRequest(t, {}, change);
  assert.match(none.summary, /product code changes \(scripts\/sum\.mjs\) and no test proves it/);
  assert.equal(none.code, 1);
  const excused = pullRequest(t, {}, change, { text: 'Intro\r\nNo new test: only `a` <b> word\r\n' });
  assert.match(excused.summary, /- No new test: only &#96;a&#96; &#60;b&#62; word\n/);
  assert.equal(excused.code, 0);
  assert.equal(codeFor('No behaviour change'), 0);
  assert.equal(codeFor('No new test:'), 1);
  assert.equal(codeFor('```\nNo behaviour change\n```'), 1);
  assert.equal(codeFor('Passes on the old code: scripts/sum.mjs: no'), 1);
});

test('"No behaviour change" does not cover a test that passes on the old code', t => {
  assert.equal(pullRequest(t, {}, { 'scripts/sum.mjs': NEW_SUM, 'scripts/zero.test.mjs': PASSES_ON_BOTH }, { text: 'No behaviour change' }).code, 1);
});

test('file names with a space, a quote, an accent and a pattern sign are judged and can be allowed', t => {
  const names = ['scripts/a b.test.mjs', 'scripts/q"\'x.test.mjs', 'scripts/é.test.mjs', 'scripts/s*.test.mjs'];
  const change = { 'scripts/sum.mjs': NEW_SUM, 'scripts/add"é d.mjs': 'export {};\n', ...Object.fromEntries(names.map(name => [name, PASSES_ON_BOTH])) };
  const judged = pullRequest(t, {}, change);
  for (const name of names) assert.ok(judged.log.includes(`--- ${name}: passes`), name);
  assert.equal(judged.code, 1);
  assert.equal(pullRequest(t, {}, change, { text: names.map(name => `Passes on the old code: ${name}: kept`).join('\n') }).code, 0);
});

test('a test that no runner runs, or that only skips, is no proof', t => {
  const nowhere = pullRequest(t, {}, { 'scripts/sum.mjs': NEW_SUM, 'scripts/testdata/sum.test.mjs': PROVES });
  assert.match(nowhere.summary, /neither product nor a judged test:\n\n- scripts\/testdata\/sum\.test\.mjs/);
  assert.equal(nowhere.code, 1);
  const skipped = pullRequest(t, {}, { 'scripts/sum.mjs': NEW_SUM, 'scripts/sum.test.mjs': PROVES.replace("'adds',", "'adds', { skip: true },") });
  assert.match(rowOf(skipped.summary, 'scripts/sum.test.mjs'), /not checked, no proof.*\| 0 \/ 0 \/ 1/);
  assert.match(skipped.summary, /no test proves it/);
  assert.equal(skipped.code, 1);
});

test('a test that cannot load on the old code is marked for a person to read', t => {
  const { code, summary } = pullRequest(t, {}, { 'scripts/sum.mjs': NEW_SUM, 'scripts/more.mjs': NEW_SUM, 'scripts/more.test.mjs': testOf('more', 'assert.equal(sum(1, 1), 2);', './more.mjs') });
  assert.match(rowOf(summary, 'scripts/more.test.mjs'), /does not compile: read what it asserts/);
  assert.equal(code, 0);
});

test('a run cut off by its time limit is an error of the check, even with the line that lets the file through, and nothing it started lives on', async t => {
  const beat = join(mkdtempSync(join(tmpdir(), 'fail-then-pass-test-')), 'beat');
  t.after(() => rmSync(dirname(beat), { recursive: true }));
  const { code, summary } = pullRequest(t, {}, { 'scripts/sum.mjs': NEW_SUM, 'scripts/slow.test.mjs': PROVES + beating(beat) }, { text: 'Passes on the old code: scripts/slow.test.mjs: slow', env: { RUN_LIMIT_SECONDS: '1' } });
  assert.match(rowOf(summary, 'scripts/slow.test.mjs'), /ERROR OF THE CHECK/);
  assert.match(summary, /- scripts\/slow\.test\.mjs could not be judged/);
  assert.equal(code, 1);
  await assertStopped(beat);
});

test('stopped by hand, in a test or while packages are installed, it leaves no process and no tree', async t => {
  const folder = mkdtempSync(join(tmpdir(), 'fail-then-pass-test-'));
  t.after(() => rmSync(folder, { recursive: true }));
  const inTest = join(folder, 'test'), inInstall = join(folder, 'install');
  const packages = { 'web/package.json': '{"name":"x","version":"1.0.0","scripts":{"preinstall":"node slow.mjs"}}', 'web/package-lock.json': '{"name":"x","version":"1.0.0","lockfileVersion":3,"packages":{"":{"name":"x","version":"1.0.0"}}}', 'web/slow.mjs': beating(inInstall) };
  for (const [signal, exit, beat, before] of [['SIGINT', 130, inTest, {}], ['SIGTERM', 143, inInstall, packages]]) {
    const { options, assertClean } = repository(t, before, { 'scripts/sum.mjs': NEW_SUM, 'scripts/slow.test.mjs': beating(inTest) });
    const child = spawn('node', [SCRIPT], { ...options, stdio: 'ignore' });
    const ended = once(child, 'exit');
    while (!beats(beat) && child.exitCode === null) await setTimeout(20);
    while (child.exitCode === null && child.signalCode === null) { child.kill(signal); await setTimeout(5); }
    assert.deepEqual(await ended, [exit, null]);
    assertClean();
    await assertStopped(beat);
  }
});

test('an install that fails ends the check in an error, not in a verdict', t => {
  const { code, log, summary } = pullRequest(t, { 'engine/go.mod': 'module x\n\ngo 1.21\n\nrequire example.invalid/x v1.0.0\n' }, { 'scripts/sum.mjs': NEW_SUM, 'engine/a_test.go': 'package x\n\nimport "testing"\n\nfunc TestA(t *testing.T) { t.Fatal() }\n' }, { env: { GOPROXY: 'off' } });
  assert.match(log, /go mod download failed on the old code/);
  assert.equal(summary, '');
  assert.equal(code, 1);
});

test('the old code is the merge base, not the tip of the base branch', t => {
  const { code, summary } = pullRequest(t, {}, { 'scripts/sum.mjs': NEW_SUM, 'scripts/sum.test.mjs': PROVES }, { moveBase: { 'scripts/sum.mjs': NEW_SUM, 'scripts/later.test.mjs': PASSES_ON_BOTH } });
  assert.match(rowOf(summary, 'scripts/sum.test.mjs'), /\| fails[ ;]/);
  assert.doesNotMatch(summary, /later/);
  assert.equal(code, 0);
});

test('without a product change nothing runs: only tests, or only documents', t => {
  for (const change of [{ 'scripts/zero.test.mjs': PASSES_ON_BOTH, 'README.md': 'b' }, { 'README.md': 'b', 'engine/README.md': 'c' }]) {
    const { code, summary } = pullRequest(t, { 'README.md': 'a', 'engine/README.md': 'a' }, change);
    assert.match(summary, /No product file changes/);
    assert.doesNotMatch(summary, /\| Test file/);
    assert.equal(code, 0);
  }
});

test('a file counts as a test only where its runner runs it, and what only tests use is not product code', () => {
  const sorted = sortChanges([
    'engine/game/a_test.go', 'engine/main_test.go', 'engine/game/testdata/b_test.go', 'engine/_old/c_test.go', 'engine/game/_d_test.go',
    'llm/tests/test_a.py', 'llm/tests/a_test.py', 'llm/test_b.py', 'llm/tests/conftest.py', 'llm/tests/fakes.py', 'dataset/test_c.py', 'dataset/requirements-dev.txt', 'web/src/fixtures/rows.ts', 'web/tests/proof/run.ts',
    'web/src/lib/a.test.ts', 'web/src/b.test.tsx', 'web/tests/a.spec.ts', 'web/tests/fixture/table.ts', 'web/playwright.config.ts',
    'scripts/a.test.mjs', 'scripts/deep/b.test.mjs', 'engine/go.mod', 'engine/README.md',
  ].map(path => `M\0${path}\0`).join(''));
  assert.deepEqual(sorted.judged, ['engine/game/a_test.go', 'engine/main_test.go', 'llm/tests/test_a.py', 'llm/tests/a_test.py', 'llm/test_b.py', 'web/src/lib/a.test.ts', 'web/tests/a.spec.ts', 'scripts/a.test.mjs']);
  assert.deepEqual(sorted.unjudged, ['engine/game/testdata/b_test.go', 'engine/_old/c_test.go', 'engine/game/_d_test.go', 'llm/tests/conftest.py', 'llm/tests/fakes.py', 'dataset/test_c.py', 'web/src/fixtures/rows.ts', 'web/tests/proof/run.ts', 'web/src/b.test.tsx', 'web/tests/fixture/table.ts', 'web/playwright.config.ts', 'scripts/deep/b.test.mjs']);
  assert.deepEqual(sorted.restore, ['dataset/requirements-dev.txt', 'engine/go.mod', 'engine/README.md']);
  assert.deepEqual(sorted.code, []);
  assert.equal(sorted.hasOldCode, true);
  const product = ['web/src/app/a.css', 'supabase/migrations/a.sql', 'scripts/a.sh', 'web/src/a.tsx', 'web/vitest.config.ts'];
  assert.deepEqual(sortChanges(product.map(path => `M\0${path}\0`).join('')).code, product);
  for (const path of ['web/public/a.json', 'engine/go.mod', 'llm/requirements.txt', 'dataset/requirements-dev.txt', 'dataset/pytest.ini', 'scripts/a.json', 'supabase/a.toml']) assert.equal(sortChanges(`M\0${path}\0`).hasOldCode, true, path);
});

test('a line of the text counts only alone on its line and above anything that could hide it', () => {
  const counted = 'No behaviour change';
  for (const text of [counted, `a\r\n${counted} \r\nb`, `a\r${counted}`, `${counted}\n\`\`\`\ncode\n\`\`\``, `<details>\n\n${counted}`]) assert.deepEqual(linesOf(text), [counted], text);
  for (const text of [undefined, '', `- ${counted}`, ` ${counted}`, `${counted}.`, counted.toUpperCase(), 'No new test:  ', `\`\`\`\n${counted}\n\`\`\``, `~~~\n${counted}`, `> \`\`\`\n${counted}`, `\`\`\`\ncode\n\`\`\`\n${counted}`, `<!--\n${counted}\n-->`, `<PRE>\n${counted}`]) assert.deepEqual(linesOf(text), [], text);
});

test('Go: tests, fuzz targets and examples are named; helpers, benchmarks and TestMain are not', () => {
  assert.deepEqual(goTestNames('func TestA(t *testing.T) {}\nfunc Test(t *testing.T) {}\nfunc FuzzÉ(f *testing.F) {}\nfunc Example_b() {}\nfunc Testable() {}\nfunc Testé() {}\nfunc TestMain(m *testing.M) {}\nfunc BenchmarkA(b *testing.B) {}\nfunc (s *S) TestB() {}\n\tfunc TestC() {}\n'), ['TestA', 'Test', 'FuzzÉ', 'Example_b']);
});

const read = (runner, file, ran) => {
  const run = { code: 1, output: '', report: null, ...ran };
  const seen = READ[runner]({ tree: '/t', file, ...run });
  return { verdict: verdictOf(seen, run), counts: [seen.passed, seen.failed, seen.skipped], errorsIn: seen.errorsIn };
};

const goEvents = (...events) => events.map(e => JSON.stringify(e)).join('\n');
const goBuild = (...lines) => goEvents(...lines.map(line => ({ ImportPath: 'x/game [x/game.test]', Action: 'build-output', Output: `${line}\n` })), { ImportPath: 'x/game [x/game.test]', Action: 'build-fail' }, { Action: 'start', Package: 'x/game' }, { Action: 'output', Package: 'x/game', Output: 'FAIL\tx/game [build failed]\n' }, { Action: 'fail', Package: 'x/game', Elapsed: 0, FailedBuild: 'x/game [x/game.test]' });
const goRun = (...results) => goEvents({ Action: 'start', Package: 'x/game' }, ...results.flatMap(([name, action]) => [{ Action: 'run', Package: 'x/game', Test: name }, ...(action ? [{ Action: action, Package: 'x/game', Test: name, Elapsed: 0 }] : [])]), { Action: results.some(r => r[1] !== 'pass') ? 'fail' : 'pass', Package: 'x/game', Elapsed: 0.004 });

test('Go output: results are counted, and a compile error is traced to the file it stands in', () => {
  const file = 'engine/game/z_test.go';
  assert.deepEqual(read('go', file, { output: goRun(['TestA', 'pass'], ['TestB', 'fail'], ['TestC', 'skip']) }), { verdict: 'fails', counts: [1, 1, 1], errorsIn: [] });
  assert.equal(read('go', file, { code: 0, output: goRun(['TestA', 'pass']) }).verdict, 'passes');
  assert.equal(read('go', file, { code: null, cutOff: true, output: goRun(['TestB', 'fail']) }).verdict, 'error');
  assert.equal(read('go', file, { output: goRun(['TestExits', null]) }).verdict, 'fails');
  assert.equal(read('go', file, { code: 0, output: goEvents({ Action: 'start', Package: 'x/game' }, { Action: 'output', Package: 'x/game', Output: 'testing: warning: no tests to run\n' }, { Action: 'pass', Package: 'x/game' }) }).verdict, 'not checked');
  const own = read('go', file, { output: goBuild('# x/game [x/game.test]', 'game/z_test.go:2:9: undefined: Nope') });
  assert.deepEqual([own.verdict, own.errorsIn], ['does not compile', [file]]);
  assert.deepEqual(read('go', file, { output: goBuild('game/y_test.go:2:9: undefined: Nope', 'game/y_test.go:3:9: undefined: alsoNope') }).errorsIn, ['engine/game/y_test.go', 'engine/game/y_test.go']);
  assert.deepEqual(read('go', file, { output: goBuild('/t/engine/game/y_test.go:2:1: wrong signature for TestZPass, must be: func TestZPass(t *testing.T)') }).errorsIn, ['engine/game/y_test.go']);
  assert.deepEqual(read('go', file, { output: goBuild('game/z_test.go:5:6: fullDeck redeclared in this block', '\tgame/y_test.go:9:6: other declaration of fullDeck') }).errorsIn, ['engine/game/y_test.go']);
  assert.deepEqual(read('go', file, { output: goBuild('game/deck.go:5:6: fullDeck redeclared in this block', '\tgame/z_test.go:9:6: other declaration of fullDeck') }).errorsIn, [file]);
  assert.deepEqual(read('go', file, { output: goBuild('game/z_test.go:5:13: method Deck.top already declared at game/y_test.go:7:13') }).errorsIn, ['engine/game/y_test.go']);
  assert.deepEqual(read('go', file, { output: goBuild('# x/game', 'package x/game', '\timports x/purse from y_test.go', '\timports x/game from purse.go: import cycle not allowed in test') }).errorsIn, ['engine/game/y_test.go']);
  assert.equal(read('go', file, { output: goBuild('game/deck.go:5:6: undefined: x') }).verdict, 'error');
  assert.equal(read('go', file, { output: 'go: errors parsing go.mod:\ngo.mod:6: unknown directive: garbage\n' }).verdict, 'error');
  assert.equal(read('go', file, { output: 'go: download go1.27.5: dial tcp: no route to host' }).verdict, 'error');
  assert.equal(read('go', file, { output: goEvents({ Action: 'start', Package: 'x/game' }, { Action: 'output', Package: 'x/game', Output: 'panic: init\n' }, { Action: 'fail', Package: 'x/game' }) }).verdict, 'does not compile');
});

test('pytest output: totals, an import error in the test, in a helper and in conftest, and a run that never started', () => {
  const file = 'dataset/tests/test_y.py';
  assert.deepEqual(read('pytest', file, { output: 'FAILED tests/test_y.py::test_f - assert 0\n1 failed, 1 passed, 2 skipped, 1 error in 0.02s\n' }), { verdict: 'fails', counts: [1, 1, 2], errorsIn: [file] });
  assert.equal(read('pytest', file, { code: 0, output: '..........   [100%]\n10 passed, 1 deselected in 0.30s\n' }).verdict, 'passes');
  assert.equal(read('pytest', file, { code: 0, output: 's   [100%]\n1 skipped, 4 deselected in 0.01s\n' }).verdict, 'not checked');
  assert.equal(read('pytest', file, { code: 5, output: '\n5 deselected in 0.01s\n' }).verdict, 'not checked');
  const collected = (...frames) => `ImportError while importing test module '/t/dataset/tests/test_y.py'.\nTraceback:\n/usr/lib/python3.11/importlib/__init__.py:126: in import_module\n    return _bootstrap\n${frames.join('\n')}\nE   ImportError: cannot import name 'nope' from 'export' (/t/dataset/export.py)\nERROR tests/test_y.py\n!!!!!!!!!!!!!!!!!!!! Interrupted: 1 error during collection !!!!!!!!!!!!!!!!!!!!\n1 error in 0.08s\n`;
  const own = read('pytest', file, { code: 2, output: collected('tests/test_y.py:1: in <module>', '    from export import nope') });
  assert.deepEqual([own.verdict, own.errorsIn], ['does not compile', [file]]);
  assert.deepEqual(read('pytest', file, { code: 2, output: collected('tests/test_y.py:1: in <module>', '    import helper_z', 'tests/helper_z.py:1: in <module>', '    from export import nope') }).errorsIn, ['dataset/tests/helper_z.py']);
  const conftest = read('pytest', file, { code: 4, output: "ImportError while loading conftest '/t/dataset/tests/conftest.py'.\ntests/conftest.py:99: in <module>\n    from export import nope\nE   ImportError: cannot import name 'nope' from 'export' (/t/dataset/export.py)\n" });
  assert.deepEqual([conftest.verdict, conftest.errorsIn], ['does not compile', ['dataset/tests/conftest.py']]);
  assert.equal(read('pytest', file, { code: 4, output: 'ERROR: usage: pytest [options] [file_or_dir] [file_or_dir] [...]\npytest: error: unrecognized arguments: --bogus\n' }).verdict, 'error');
  assert.equal(read('pytest', file, { code: 2, output: 'error: Failed to fetch: `https://pypi.org/simple/pytest/`\n' }).verdict, 'error');
});

test('vitest report: results, a file that does not load, and a file that was not found', () => {
  const file = 'web/src/lib/z.test.ts';
  const report = (status, statuses, message = '') => JSON.stringify({ numTotalTests: statuses.length, success: false, testResults: [{ assertionResults: statuses.map(s => ({ status: s, title: s, failureMessages: [] })), status, message, name: `/t/${file}` }] });
  assert.deepEqual(read('vitest', file, { report: report('failed', ['passed', 'failed', 'skipped', 'todo']) }), { verdict: 'fails', counts: [1, 1, 2], errorsIn: [] });
  assert.equal(read('vitest', file, { code: 0, report: report('passed', ['passed']) }).verdict, 'passes');
  assert.equal(read('vitest', file, { code: 0, report: report('passed', ['skipped']) }).verdict, 'not checked');
  assert.equal(read('vitest', file, { report: report('failed', [], "Cannot find module './gone' imported from /t/web/src/lib/z.test.ts") }).verdict, 'does not compile');
  assert.equal(read('vitest', file, { report: '{"numTotalTests":0,"success":false,"testResults":[]}' }).verdict, 'error');
  assert.equal(read('vitest', file, {}).verdict, 'error');
});

test('Playwright report: results, a file that does not load, servers that do not start, and no report', () => {
  const file = 'web/tests/z.spec.ts';
  const report = (stats, ...errors) => JSON.stringify({ suites: [], errors, stats: { duration: 4711.8, expected: 0, skipped: 0, unexpected: 0, flaky: 0, ...stats } });
  const noTests = { message: 'Error: No tests found.\nMake sure that arguments are regular expressions matching test files.' };
  assert.deepEqual(read('playwright', file, { report: report({ expected: 1, skipped: 1, unexpected: 1 }) }), { verdict: 'fails', counts: [1, 1, 1], errorsIn: [] });
  assert.equal(read('playwright', file, { code: 0, report: report({ expected: 3 }) }).verdict, 'passes');
  assert.equal(read('playwright', file, { report: report({}, { message: "Error: Cannot find module './gone'", location: { file: '/t/web/tests/z.spec.ts', column: 1, line: 1 } }, noTests) }).verdict, 'does not compile');
  assert.equal(read('playwright', file, { report: report({}, { message: 'Error: Process from config.webServer was not able to start. Exit code: 1' }) }).verdict, 'not checked');
  assert.equal(read('playwright', file, { report: report({}, noTests) }).verdict, 'error');
  const loader = '    at Object.<anonymous> (/t/web/node_modules/playwright/lib/common/index.js:1083:18)\n';
  assert.equal(read('playwright', file, { output: `TypeError: Cannot read properties of undefined (reading 'slice')\n    at Object.<anonymous> (/t/web/tests/fixture/servers.ts:20:59)\n${loader}` }).verdict, 'does not compile');
  assert.equal(read('playwright', file, { output: `Error: Cannot find module './gone'\nRequire stack:\n- /t/web/playwright.config.ts\n${loader}` }).verdict, 'does not compile');
  assert.equal(read('playwright', file, { output: `Error: out of memory\n${loader}` }).verdict, 'error');
  assert.equal(read('playwright', file, {}).verdict, 'error');
});

test('node output: a test that never settles has failed', () => {
  const output = "TAP version 13\nnot ok 1 - pend\n  ---\n  failureType: 'cancelledByParent'\n  ...\n1..1\n# tests 1\n# suites 0\n# pass 0\n# fail 0\n# cancelled 1\n# skipped 0\n# todo 0\n";
  assert.equal(read('node', 'scripts/a.test.mjs', { output }).verdict, 'fails');
});

test('pytest calls no live service and skips database tests when there is no database; Playwright gets exactly one file', t => {
  const [, pytest, env] = commandFor('pytest', '/t', 'llm/tests/test_a.py');
  assert.deepEqual(pytest.slice(-3), ['-m', 'not network', 'tests/test_a.py']);
  assert.ok('CI' in env && env.CI === undefined);
  const repo = mkdtempSync(join(tmpdir(), 'fail-then-pass-test-'));
  t.after(() => rmSync(repo, { recursive: true }));
  mkdirSync(join(repo, 'engine'));
  writeFileSync(join(repo, 'engine', 'go.mod'), 'module x\n');
  const [, playwright] = commandFor('playwright', repo, 'web/tests/a+b (1).spec.ts', '/r.json');
  const pattern = new RegExp(playwright.at(-1));
  assert.match(join(repo, 'web/tests/a+b (1).spec.ts'), pattern);
  assert.doesNotMatch(join(repo, 'web/tests/a+b (1)xspec.ts'), pattern);
});
