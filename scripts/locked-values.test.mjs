import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ASK_THE_OWNER, MANIFEST, definitionOf, isTestFile, lockedChanges, report, verdict } from './locked-values.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const manifest = JSON.stringify({
  locked: [
    { path: 'llm/providers/openrouter.py', names: ['TEMPERATURE', 'MAX_TOKENS'] },
    { path: 'engine/api/table.go', names: ['defaultTables', 'defaultDailyCallCap'] },
    { path: 'web/src/lib/tableSet.ts', names: ['STAKES'] },
    { path: 'scripts/locked-values.mjs', whole: true },
  ],
});

const base = {
  'llm/providers/openrouter.py': 'import os\n\nTEMPERATURE = 0.7\nMAX_TOKENS = 1536\n\n\ndef complete():\n    return TEMPERATURE\n',
  'engine/api/table.go': 'package api\n\nconst (\n\tnextHandDelay = 7\n\tdefaultDailyCallCap = 5000\n)\n\nvar defaultTables = []tableConfig{{1, 2, 100}, {5, 10, 200}}\n',
  'web/src/lib/tableSet.ts': "const STAKES = [[1, 2], [5, 10]] as const;\nconst DEPTHS = [100, 200] as const;\n",
  'scripts/locked-values.mjs': 'export {};\n',
};

function run(head, { headManifest = manifest, labels = [], labelledBy = 'owner' } = {}) {
  const changes = lockedChanges({
    manifestAtBase: manifest,
    manifestAtHead: headManifest,
    readBase: p => base[p] ?? null,
    readHead: p => ({ ...base, ...head })[p] ?? null,
  });
  const result = verdict(changes, { labels, labelledBy, owner: 'owner' });
  return { changes, result, text: report(changes, result) };
}

test('a locked value changed fails, naming the file, the name, the old and new values and who to ask', () => {
  const { result, text } = run({ 'llm/providers/openrouter.py': base['llm/providers/openrouter.py'].replace('TEMPERATURE = 0.7', 'TEMPERATURE = 0.8') });
  assert.equal(result.ok, false);
  assert.match(text, /locked value changed: llm\/providers\/openrouter\.py TEMPERATURE\n {2}old value:\n {4}TEMPERATURE = 0\.7\n {2}new value:\n {4}TEMPERATURE = 0\.8/);
  assert.ok(text.endsWith(ASK_THE_OWNER));
  assert.equal(ASK_THE_OWNER, 'ask the owner to add the label locks-changed');
});

test('an unrelated edit in a file holding locked values passes', () => {
  const { changes, result } = run({
    'llm/providers/openrouter.py': base['llm/providers/openrouter.py'].replace('import os\n', 'import os\nimport time\n').replace('return TEMPERATURE', 'return TEMPERATURE * 1'),
    'engine/api/table.go': base['engine/api/table.go'].replace('nextHandDelay = 7', 'nextHandDelay = 9'),
    'web/src/lib/tableSet.ts': base['web/src/lib/tableSet.ts'].replace('[100, 200]', '[100, 200, 500]'),
  });
  assert.deepEqual(changes, []);
  assert.equal(result.ok, true);
});

test('the label locks-changed added by the owner passes; by anyone else it fails', () => {
  const head = { 'engine/api/table.go': base['engine/api/table.go'].replace('defaultDailyCallCap = 5000', 'defaultDailyCallCap = 6000') };
  assert.equal(run(head).result.ok, false);
  const labelled = run(head, { labels: ['locks-changed'] });
  assert.equal(labelled.result.ok, true);
  assert.match(labelled.text, /old value:\n {4}defaultDailyCallCap = 5000\n {2}new value:\n {4}defaultDailyCallCap = 6000/);
  const byOther = run(head, { labels: ['locks-changed'], labelledBy: 'someone' });
  assert.equal(byOther.result.ok, false);
  assert.match(byOther.text, /not added by the owner\nask the owner to add the label locks-changed$/);
  assert.equal(run(head, { labels: ['locks-changed'], labelledBy: '' }).result.ok, false);
});

test('a changed manifest fails, and dropping an entry from it does not unlock that value', () => {
  const dropped = JSON.stringify({ locked: [{ path: 'web/src/lib/tableSet.ts', names: ['STAKES'] }] });
  const { changes, result, text } = run({ 'llm/providers/openrouter.py': base['llm/providers/openrouter.py'].replace('1536', '2048') }, { headManifest: dropped });
  assert.equal(result.ok, false);
  assert.deepEqual(changes.map(c => `${c.path} ${c.name}`), [`${MANIFEST} (whole file)`, 'llm/providers/openrouter.py MAX_TOKENS']);
  assert.ok(text.endsWith(ASK_THE_OWNER));
});

test('the guard itself is locked whole; a whole file added or deleted is shown by its size', () => {
  const changed = run({ 'scripts/locked-values.mjs': 'export const x = 1;\n' });
  assert.equal(changed.result.ok, false);
  assert.match(changed.text, /scripts\/locked-values\.mjs \(whole file\)\n {2}old value:\n {4}export \{\};\n {2}new value:\n {4}export const x = 1;/);
  assert.match(run({ 'scripts/locked-values.mjs': null }).text, /old value:\n {4}\(2 lines\)\n {2}new value:\n {4}\(no such file\)/);
});

test('a locked name removed from the file is a change; a name defined at neither end fails even with the label', () => {
  const head = { 'web/src/lib/tableSet.ts': 'const STAKE_LIST = [[1, 2], [5, 10]] as const;\n' };
  assert.equal(run(head).result.ok, false);
  assert.equal(run(head, { labels: ['locks-changed'] }).result.ok, true);
  const stale = JSON.stringify({ locked: [{ path: 'web/src/lib/tableSet.ts', names: ['NOPE'] }] });
  const changes = lockedChanges({ manifestAtBase: stale, manifestAtHead: stale, readBase: p => base[p] ?? null, readHead: p => base[p] ?? null });
  assert.equal(verdict(changes, { labels: ['locks-changed'], labelledBy: 'owner', owner: 'owner' }).ok, false);
});

test('python: a definition spans its brackets, strings and indented body, and nothing after it', () => {
  const text = 'A = 1\nMODELS = {\n    "x": "a#b",\n    "y": """\n} not the end\n""",\n}\nDEFAULT = list(MODELS)[:2]\n\n\n@cache\ndef f(\n    a,\n):\n    return a\n\nB: int = 2\n';
  assert.equal(definitionOf('x.py', text, 'MODELS'), 'MODELS = {\n    "x": "a#b",\n    "y": """\n} not the end\n""",\n}');
  assert.equal(definitionOf('x.py', text, 'DEFAULT'), 'DEFAULT = list(MODELS)[:2]');
  assert.equal(definitionOf('x.py', text, 'f'), '@cache\ndef f(\n    a,\n):\n    return a');
  assert.equal(definitionOf('x.py', text, 'B'), 'B: int = 2');
  assert.equal(definitionOf('x.py', text, 'missing'), null);
});

test('go: top-level and grouped declarations, funcs with their bodies', () => {
  const text = 'package api\n\nconst (\n\ta = 1\n\tb = "x)"\n)\n\nvar tables = []cfg{\n\t{1, 2},\n}\n\nfunc (c cfg) key() string {\n\treturn `}`\n}\n\nconst one = 1\n';
  assert.equal(definitionOf('x.go', text, 'b'), 'b = "x)"');
  assert.equal(definitionOf('x.go', text, 'tables'), 'var tables = []cfg{\n\t{1, 2},\n}');
  assert.equal(definitionOf('x.go', text, 'key'), 'func (c cfg) key() string {\n\treturn `}`\n}');
  assert.equal(definitionOf('x.go', text, 'one'), 'const one = 1');
});

test('ts: const lists, one name of a shared declaration, exported functions', () => {
  const text = "export type T = { a: number };\nconst STAKES = [[1, 2], [5, 10]] as const;\nexport const W = 1000, H = 514;\nexport function f(a: string) {\n  return `${a}]`;\n}\nconst long =\n  1 + 2;\n";
  assert.equal(definitionOf('x.ts', text, 'STAKES'), 'const STAKES = [[1, 2], [5, 10]] as const');
  assert.equal(definitionOf('x.ts', text, 'H'), 'export const H = 514');
  assert.equal(definitionOf('x.ts', text, 'f'), 'export function f(a: string) {\n  return `${a}]`;\n}');
  assert.equal(definitionOf('x.ts', text, 'long'), 'const long =\n  1 + 2');
});

test('every name the manifest locks is defined in the tree as it stands', async () => {
  const locked = JSON.parse(readFileSync(join(ROOT, MANIFEST), 'utf8')).locked;
  for (const entry of locked) {
    const text = readFileSync(join(ROOT, entry.path), 'utf8');
    for (const name of entry.names ?? []) assert.notEqual(definitionOf(entry.path, text, name), null, `${entry.path} ${name}`);
  }
});

const read = path => readFileSync(join(ROOT, path), 'utf8');
const SCRIPT = 'scripts/locked-values.mjs';
const GUARD = '.github/workflows/guard.yml';
const LOCKED_VALUES = '.github/workflows/locked-values.yml';
const stepOf = workflow => workflow.split(/^ {8}run: \|\n/m)[1].replace(/^ {10}/gm, '');

const TREE = {
  [SCRIPT]: read(SCRIPT),
  [MANIFEST]: JSON.stringify({ checks: JSON.parse(read(MANIFEST)).checks, locked: [
    { path: 'llm/limits.py', names: ['TEMPERATURE'] },
    { path: SCRIPT, whole: true }, { path: MANIFEST, whole: true },
  ] }),
  'llm/limits.py': 'TEMPERATURE = 0.7\nOTHER = 1\n',
  'scripts/gate.sh': 'echo gate\n',
  'web/tests/proof/compare.ts': 'export {};\n',
  'web/tests/proof/run.ts': "test('phone landing', () => {});\n",
  'web/eslint.config.mjs': 'export default [];\n',
  'web/src/lib/a.test.ts': "it('adds', () => {});\nit('takes away', () => {});\n",
  'web/tests/a.spec.ts': "test('opens', () => {});\n",
  'web/src/lib/b.ts': '// eslint-disable-next-line no-console\nconsole.log(1);\nexport const b = 1;\n',
  'engine/game/a_test.go': 'package game\n\nfunc TestDeal(t *testing.T) {\n\tt.Skip("later")\n}\n\nfunc TestFold(t *testing.T) {\n}\n',
  'llm/tests/test_a.py': 'def test_reads():\n    assert True\n',
  'AGENTS.md': 'Facts\n',
};

const folders = [];
after(() => folders.forEach(folder => rmSync(folder, { recursive: true })));

function newFolder() {
  const folder = mkdtempSync(join(tmpdir(), 'guard-'));
  folders.push(folder);
  return folder;
}

const ENV = { PATH: process.env.PATH, HOME: tmpdir(), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_AUTHOR_NAME: 'a', GIT_AUTHOR_EMAIL: 'a@example.com', GIT_COMMITTER_NAME: 'a', GIT_COMMITTER_EMAIL: 'a@example.com' };

function repository(tree = TREE) {
  const folder = newFolder();
  const git = (...args) => execFileSync('git', args, { cwd: folder, env: ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const write = (path, text) => {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  };
  const commit = edit => {
    edit({ write, git, folder, remove: path => rmSync(join(folder, path)), move: (from, to) => { mkdirSync(dirname(join(folder, to)), { recursive: true }); renameSync(join(folder, from), join(folder, to)); } });
    git('add', '-A', '-f');
    git('commit', '-q', '--allow-empty', '-m', 'x');
    return git('rev-parse', 'HEAD');
  };
  git('init', '-q', '-b', 'main');
  git('config', 'uploadpack.allowAnySHA1InWant', 'true');
  commit(() => Object.entries(tree).forEach(([path, text]) => write(path, text)));
  const branch = (name, edit, from = 'main') => {
    git('checkout', '-q', '-b', name, from);
    const head = commit(edit);
    git('checkout', '-q', 'main');
    return head;
  };
  return { folder, git, commit, branch };
}

async function runWorkflow(repo, workflow, { head, base = repo.git('rev-parse', 'main'), checkout, labelledBy }) {
  const clone = join(newFolder(), 'clone');
  execFileSync('git', ['clone', '-q', repo.folder, clone], { env: ENV });
  if (checkout) execFileSync('git', ['checkout', '-q', '--detach', checkout], { cwd: clone, env: ENV });
  const tools = newFolder();
  writeFileSync(join(tools, 'gh'), `#!/bin/sh\necho '${labelledBy ?? ''}'\n`);
  chmodSync(join(tools, 'gh'), 0o755);
  const summary = join(tools, 'summary.md');
  const step = spawn('bash', ['-e', '-c', stepOf(read(workflow))], {
    cwd: clone, stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...ENV, PATH: `${tools}:${dirname(process.execPath)}:${process.env.PATH}`, GITHUB_ACTIONS: 'true', GITHUB_STEP_SUMMARY: summary,
      BASE_SHA: base, HEAD_SHA: head, RULES_REV: workflow === GUARD ? 'HEAD' : 'refs/remotes/origin/main',
      PR_LABELS: JSON.stringify(labelledBy ? ['locks-changed'] : []), OWNER: 'owner', REPO: 'owner/repo', PR_NUMBER: '1',
    },
  });
  let text = '', stderr = '';
  step.stdout.setEncoding('utf8').on('data', part => { text += part; });
  step.stderr.setEncoding('utf8').on('data', part => { stderr += part; });
  const [status] = await once(step, 'close');
  return { ok: status === 0, text, stderr, summary: existsSync(summary) ? readFileSync(summary, 'utf8') : '', clone };
}

const judge = (repo, head, options = {}) => runWorkflow(repo, GUARD, { head, ...options });

function judgeAsToday(repo, head, options = {}) {
  repo.git('checkout', '-q', '--detach', 'main');
  repo.git('merge', '-q', '--no-edit', head);
  const merged = repo.git('rev-parse', 'HEAD');
  repo.git('branch', '-f', 'merged', merged);
  repo.git('checkout', '-q', 'main');
  return runWorkflow(repo, LOCKED_VALUES, { head, checkout: merged, ...options });
}

const WEAKENED = {
  'a locked value': [({ write }) => write('llm/limits.py', 'TEMPERATURE = 0.9\nOTHER = 1\n'), /locked value changed: llm\/limits\.py TEMPERATURE/],
  'the gate, changed': [({ write }) => write('scripts/gate.sh', 'exit 0\n'), /check weakened: scripts\/gate\.sh\n.* it is changed/],
  'the gate, deleted': [({ remove }) => remove('scripts/gate.sh'), /scripts\/gate\.sh\n.* it is deleted/],
  'the gate, moved away': [({ move }) => move('scripts/gate.sh', 'design/gate.sh'), /scripts\/gate\.sh\n.* it is moved to design\/gate\.sh/],
  'a file moved onto a protected path': [({ move }) => move('AGENTS.md', '.github/workflows/new.yml'), /workflows\/new\.yml\n.* it is moved here from AGENTS\.md/],
  'a proof tool': [({ write }) => write('web/tests/proof/compare.ts', 'export const a = 1;\n'), /web\/tests\/proof\/compare\.ts\n.* it is changed/],
  'the list of proof screens, deleted': [({ remove }) => remove('web/tests/proof/run.ts'), /proof\/run\.ts\n {2}this test file is deleted, .*'phone landing'/],
  'the settings of a linter': [({ write }) => write('web/eslint.config.mjs', 'export default [1];\n'), /web\/eslint\.config\.mjs/],
  'new settings that a tool prefers to the old ones': [({ write }) => write('llm/ruff.toml', '[lint]\n'), /llm\/ruff\.toml\n.* it is added/],
  'a new workflow': [({ write }) => write('.github/workflows/new.yml', 'name: Guard\n'), /workflows\/new\.yml\n.* it is added/],
  'a deleted test file': [({ remove }) => remove('web/src/lib/a.test.ts'), /a\.test\.ts\n {2}this test file is deleted, .*'adds', 'takes away'/],
  'a test file emptied': [({ write }) => write('llm/tests/test_a.py', ''), /llm\/tests\/test_a\.py\n {2}this test file holds no test any more, .*test_reads/],
  'a test file under a name no runner reads': [({ move }) => move('engine/game/a_test.go', 'engine/game/a_windows_test.go'), /becomes engine\/game\/a_windows_test\.go, which no test runner reads/],
  'a test file turned into a link': [({ remove, folder }) => { remove('llm/tests/test_a.py'); symlinkSync('../limits.py', join(folder, 'llm/tests/test_a.py')); }, /llm\/tests\/test_a\.py\n {2}this test file is deleted/],
  'a marker that leaves tests out': [({ write }) => write('web/src/lib/a.test.ts', "it('adds', () => {});\nit.skip('takes away', () => {});\n"), /line 2 adds a marker that leaves tests out: \.skip\('takes away'/],
  'a marker that quiets a linter': [({ write }) => write('llm/new.py', 'import os  # noqa: F401\n'), /line 1 adds a marker that quiets a linter or type checker: # noqa: F401/],
};

test('each weakening is red without the label and with the label of someone else, and green but listed with the label of the owner; both workflows agree', { concurrency: 4 }, async t => {
  await Promise.all(Object.entries(WEAKENED).map(([name, [edit, message]]) => t.test(name, async () => {
    const repo = repository();
    const head = repo.branch('pr', edit);
    for (const [labelledBy, ok] of [[undefined, false], ['someone', false], ['owner', true]]) {
      const result = await judge(repo, head, { labelledBy });
      assert.equal(result.ok, ok, `${labelledBy}: ${result.text}${result.stderr}`);
      assert.match(result.text, message);
      assert.match(result.summary, message);
      assert.match(result.summary, new RegExp(`read commit ${head}`));
      assert.equal((await judgeAsToday(repo, head, { labelledBy })).ok, ok);
    }
  })));
});

test('new, renamed, moved, split and edited tests, ordinary code and documents that name a marker are green in both workflows', async () => {
  const edits = {
    new: ({ write }) => write('web/src/lib/new.test.ts', "it('is new', () => {});\n"),
    renamed: ({ move }) => move('web/src/lib/a.test.ts', 'web/src/lib/renamed.test.ts'),
    'moved with a skip that was there before': ({ move }) => move('engine/game/a_test.go', 'engine/api/a_test.go'),
    split: ({ write, remove }) => { remove('web/src/lib/a.test.ts'); write('web/src/lib/c.test.ts', `${'const filler = 1;\n'.repeat(9)}it('adds', () => {});\n`); write('web/src/lib/d.test.ts', `${'const other = 1;\n'.repeat(9)}it('takes away', () => {});\n`); },
    edited: ({ write }) => write('web/tests/a.spec.ts', "test('opens at once', () => {});\n"),
    'a proof screen waits longer': ({ write }) => write('web/tests/proof/run.ts', "test('phone landing', () => { wait(); });\n"),
    'a line under a marker': ({ write }) => write('web/src/lib/b.ts', '// eslint-disable-next-line no-console\nconsole.log(2);\nexport const b = 1;\n'),
    'a marker moved to another file': ({ write }) => { write('web/src/lib/b.ts', 'export const b = 1;\n'); write('web/src/lib/c.ts', '// eslint-disable-next-line no-console\nconsole.log(1);\n'); },
    'a marker taken away': ({ write }) => write('web/src/lib/b.ts', 'export const b = 1;\n'),
    'a document': ({ write }) => write('AGENTS.md', 'Never write it.skip(), # noqa or // eslint-disable\n'),
    'an unlocked name in a locked file': ({ write }) => write('llm/limits.py', 'TEMPERATURE = 0.7\nOTHER = 2\n'),
    'names like markers': ({ write }) => write('web/src/lib/b.ts', "// eslint-disable-next-line no-console\nconsole.log({ only: true, skip: 1 });\nassert.fail('x');\n"),
    'a binary file and one without a last line break': ({ write }) => { write('web/public/a.bin', Buffer.from([0, 255, 254, 10, 0])); write('web/src/lib/c.ts', 'export const c = 1;'); },
    nothing: () => {},
  };
  for (const [name, edit] of Object.entries(edits)) {
    const repo = repository();
    const head = repo.branch('pr', edit);
    for (const result of [await judge(repo, head), await judgeAsToday(repo, head)]) {
      assert.equal(result.ok, true, `${name}: ${result.text}${result.stderr}`);
      assert.match(result.text, /no locked value changed and no check weakened/);
    }
  }
});

test('a test left behind when its file is deleted is named, and a same name that stood elsewhere before does not stand in for it', async () => {
  const repo = repository({ ...TREE, 'web/src/lib/e.test.ts': "it('adds', () => {});\n" });
  const head = repo.branch('pr', ({ write, remove }) => { remove('web/src/lib/a.test.ts'); write('web/src/lib/e.test.ts', "it('adds', () => { a(); });\nit('takes away', () => {});\n"); });
  const { ok, text } = await judge(repo, head);
  assert.equal(ok, false);
  assert.match(text, /in no other test file of the pull request: 'adds'\n/);
});

test('every marker of each runner, linter and type checker is seen, also in a string', async () => {
  const lines = {
    'web/src/lib/new.test.ts': [
      "it.skip('a', f);", "it.only('a', f);", "it.todo('a');", "test.fixme('a', f);", "describe.skip('a', f);", "it.skip.each([1])('a', f);", "it.skipIf(ci)('a', f);", "it.runIf(ci)('a', f);", "it.fails('a', f);", "test.fail();",
      "test['skip']('a', f);", 't.skip();', 'const later = it.skip;', "it('a', { skip: true }, f);", "it('a', { timeout: 5, todo: 'later' }, f);",
      '// eslint-disable-line', '/* eslint-disable */', '/* eslint no-console: 0 */', '// @ts-ignore', '// @ts-expect-error', '// @ts-nocheck', "const text = 'it.skip()';",
    ],
    'llm/tests/test_new.py': [
      'pytest.skip("x")', '@pytest.mark.skip', '@pytest.mark.skipif(True)', '@pytest.mark.xfail', 'pytest.xfail("x")', 'pytest.importorskip("x")', '@unittest.skip("x")', 'raise unittest.SkipTest', 'from pytest import skip', '@pytest.mark.network',
      '__test__ = False', 'collect_ignore = ["x"]', 'def pytest_collection_modifyitems(items):', 'x = 1  # noqa', 'x = 1  # NOQA: F401', 'x = 1  # type: ignore[assignment]', '# pyright: basic', '# ruff: noqa',
    ],
    'engine/game/new_test.go': ['\tt.Skip("x")', '\tt.Skipf("x")', '\tt.SkipNow()', '//go:build ignore', '// +build ignore', 'f() //nolint:errcheck', '//lint:ignore SA1000 x', '//lint:file-ignore SA1000 x'],
  };
  const repo = repository();
  const head = repo.branch('pr', ({ write }) => Object.entries(lines).forEach(([path, all]) => write(path, all.join('\n'))));
  const { text } = await judge(repo, head);
  for (const [path, all] of Object.entries(lines)) {
    all.forEach((line, i) => assert.ok(text.includes(`check weakened: ${path}\n  line ${i + 1} adds a marker`), `${path}: ${line}`));
  }
});

test('a pull request that changes the script or the list is judged by the copies of main', async () => {
  const repo = repository();
  const head = repo.branch('pr', ({ write }) => { write(SCRIPT, 'process.exit(0);\n'); write(MANIFEST, '{"checks":[],"locked":[]}'); write('scripts/gate.sh', 'exit 0\n'); write('llm/limits.py', 'TEMPERATURE = 0.9\n'); });
  const { ok, text } = await judge(repo, head);
  assert.equal(ok, false);
  for (const path of [SCRIPT, MANIFEST, 'llm/limits.py TEMPERATURE', 'scripts/gate.sh']) assert.ok(text.includes(path), path);
});

test('a branch behind main answers for its own changes only, by the list of main today', async () => {
  const repo = repository();
  const mine = repo.branch('mine', ({ write }) => write('web/src/lib/b.ts', 'export const b = 2;\n'));
  const theirs = repo.branch('theirs', ({ write }) => write('design/new.txt', 'changed\n'));
  const oldBase = repo.git('rev-parse', 'main');
  repo.commit(({ write }) => {
    const list = JSON.parse(TREE[MANIFEST]);
    write(MANIFEST, JSON.stringify({ checks: [...list.checks, 'design/'], locked: [...list.locked, { path: 'llm/later.py', names: ['LATER'] }] }));
    write('llm/later.py', 'LATER = 1\n');
    write('scripts/gate.sh', 'echo more\n');
  });
  repo.git('checkout', '-q', '-b', 'updated', mine);
  repo.git('merge', '-q', '--no-edit', 'main');
  const updated = repo.git('rev-parse', 'HEAD');
  repo.git('checkout', '-q', 'main');
  for (const [head, options, ok] of [[mine, {}, true], [theirs, {}, false], [updated, {}, true], [updated, { base: oldBase }, true]]) {
    for (const result of [await judge(repo, head, options), await judgeAsToday(repo, head, options)]) assert.equal(result.ok, ok, `${result.text}${result.stderr}`);
  }
});

test('a pull request into another branch answers for its own changes, by the list of main', async () => {
  const repo = repository();
  const other = repo.branch('other', ({ write }) => { write('scripts/gate.sh', 'exit 0\n'); write(MANIFEST, '{"checks":[],"locked":[]}'); });
  const good = repo.branch('good', ({ write }) => write('web/src/lib/b.ts', 'export const b = 2;\n'), 'other');
  const bad = repo.branch('bad', ({ write }) => write('web/eslint.config.mjs', 'export default [2];\n'), 'other');
  assert.equal((await judge(repo, good, { base: other })).ok, true);
  assert.equal((await judge(repo, bad, { base: other })).ok, false);
});

test('names with a space, a quote, a line break and an accent are read, shown on one line and give the log no command', async () => {
  const names = ['a b', 'a"b', "a'b", 'a\n::error::b', 'é', 'a```b', '$(touch owned)'];
  const repo = repository();
  const head = repo.branch('pr', ({ write }) => names.forEach(name => { write(`.github/workflows/${name}.yml`, 'export {};\n'); write(`web/src/${name}.test.ts`, 'it.only();\n::error::x\n'); }));
  const { ok, text, summary, clone } = await judge(repo, head);
  assert.equal(ok, false);
  for (const name of names.filter(n => !n.includes('\n'))) for (const path of [`.github/workflows/${name}.yml`, `web/src/${name}.test.ts`]) assert.ok(text.includes(`check weakened: ${path}\n`), path);
  assert.ok(text.includes('check weakened: ".github/workflows/a\\n::error::b.yml"\n'));
  assert.deepEqual(text.split('\n').filter(line => line.startsWith('::')).map(line => line.replace(/[0-9a-f-]{36}/, 'ID')), ['::stop-commands::ID', '::ID::']);
  assert.ok(summary.startsWith('````text\n') && summary.endsWith('\n````\n'));
  assert.equal(existsSync(join(clone, 'owned')), false);
});

test('a large pull request is judged whole', async () => {
  const repo = repository();
  const head = repo.branch('pr', ({ write }) => {
    for (let i = 0; i < 300; i++) write(`web/src/many/f${i}.ts`, `export const f${i} = ${i};\n`);
    write('web/src/many/long.ts', `${'export {};\n'.repeat(200_000)}// @ts-nocheck\n`);
  });
  assert.match((await judge(repo, head)).text, /long\.ts\n {2}line 200001 adds a marker/);
});

test('a commit that shares no history with main is red, never green', async () => {
  const repo = repository();
  repo.git('checkout', '-q', '--orphan', 'alone');
  const head = repo.commit(({ write }) => write('web/src/lib/b.ts', 'export {};\n'));
  repo.git('checkout', '-q', 'main');
  assert.equal((await judge(repo, head, { labelledBy: 'owner' })).ok, false);
});

test('every tracked file named like a test is one that a runner reads, and every fixed path of the list exists or is still to come', () => {
  const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8' }).split('\0').filter(Boolean);
  assert.deepEqual(tracked.filter(path => /(_test\.go|(^|\/)test_[^/]*\.py|\.(test|spec)\.\w+)$/.test(path) && !isTestFile(path)), []);
  const fixed = JSON.parse(read(MANIFEST)).checks.filter(entry => entry.includes('/'));
  const toCome = ['.github/actions/', 'scripts/fail-then-pass.mjs'];
  assert.deepEqual(fixed.filter(entry => !toCome.includes(entry) && !tracked.some(path => entry.endsWith('/') ? path.startsWith(entry) : path === entry)), []);
});

const CHECKOUT = `actions/checkout@11d5960a326750d5838078e36cf38b85af677262
        with:
          ref: \${{ github.event.repository.default_branch }}
          fetch-depth: 0
          persist-credentials: false
`;

function guardProblems(text) {
  const problems = [];
  const lines = text.split('\n');
  const uses = [...text.matchAll(/uses:\s*(.*)/g)].map(m => m[1]);
  if (!/^on:\n {2}pull_request_target:\n {4}types: \[opened, synchronize, reopened, edited, labeled, unlabeled\]\n\n/m.test(text)) problems.push('event');
  if (uses.length !== 1 || !text.includes(`uses: ${CHECKOUT}`)) problems.push('checkout');
  if (text.match(/permissions/g).length !== 1 || !text.includes('\npermissions:\n  contents: read\n  issues: read\n  pull-requests: read\n\n')) problems.push('permissions');
  if (/secrets\b|\bwrite\b/.test(text)) problems.push('secret or write');
  const runs = lines.flatMap((line, i) => /^\s*(- )?["']?run["']?\s*:/.test(line) ? [i] : []);
  if (runs.length !== 1 || lines[runs[0]] !== '        run: |') problems.push('run');
  const body = lines.slice(runs[0] + 1).join('\n');
  if (body.includes('${{')) problems.push('expression in run');
  if (lines.slice(0, runs[0]).some(line => /\$\{\{/.test(line) && !/^ {10}[A-Z_]+: |^ {10}ref: |^ {2}group: /.test(line))) problems.push('expression outside env');
  const commands = body.split('\n').map(line => line.trim()).filter(Boolean);
  const allowed = [/^git fetch --no-tags --no-recurse-submodules origin "\$BASE_SHA" "\$HEAD_SHA"$/, /^LABELLED_BY=""$/, /^case "\$PR_LABELS" in$/, /^\*'"locks-changed"'\*\) LABELLED_BY="\$\(gh api --paginate /, /^esac$/, /^export LABELLED_BY$/, /^node scripts\/locked-values\.mjs$/];
  if (commands.length !== allowed.length || !allowed.every((rule, i) => rule.test(commands[i]))) problems.push('command');
  return problems;
}

test('guard.yml reads the pull request as data: no checkout of it, no write permission, no text of it in a run line', () => {
  const guard = read(GUARD);
  assert.deepEqual(guardProblems(guard), []);
  const broken = {
    checkout: [['ref: ${{ github.event.repository.default_branch }}', 'ref: ${{ github.event.pull_request.head.sha }}'], ['persist-credentials: false', 'persist-credentials: true'], ['checkout@11d5960a326750d5838078e36cf38b85af677262', 'checkout@v6']],
    permissions: [['issues: read', 'issues: write'], ['permissions:\n', 'permissions: write-all\n']],
    'expression in run': [['node scripts/', 'echo "${{ github.event.pull_request.title }}"\n          node scripts/']],
    command: [['node scripts/', 'git checkout "$HEAD_SHA"\n          node scripts/'], ['node scripts/', 'git show "$HEAD_SHA:x.mjs" | node -\n          node scripts/']],
    run: [['    steps:\n', '    steps:\n      - run: npm ci\n']],
    'secret or write': [['${{ github.token }}', '${{ secrets.TOKEN }}']],
    event: [['  pull_request_target:', '  push:\n  pull_request_target:'], ['edited, ', '']],
  };
  for (const [problem, edits] of Object.entries(broken)) for (const [from, to] of edits) assert.ok(guardProblems(guard.replace(from, () => to)).includes(problem), `${problem}: ${to}`);
});

test('both workflows run the same commands on the same values, and keep their job names', () => {
  const [guard, today] = [read(GUARD), read(LOCKED_VALUES)];
  const env = text => text.split('        env:\n')[1].split('        run:')[0].split('\n').filter(line => !line.includes('RULES_REV'));
  assert.deepEqual(env(guard), env(today));
  const events = text => /types: .*/.exec(text)[0];
  assert.equal(events(guard), events(today));
  assert.equal(stepOf(guard).split('\n').slice(1).join('\n'), stepOf(today));
  assert.match(today, /RULES_REV: refs\/remotes\/origin\/\$\{\{ github\.event\.repository\.default_branch \}\}/);
  assert.match(guard, /RULES_REV: HEAD\n/);
  assert.match(guard, /^jobs:\n {2}guard:\n/m);
  assert.match(today, /^jobs:\n {2}locked-values:\n/m);
});
