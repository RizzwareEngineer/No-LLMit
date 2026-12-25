import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ASK_THE_OWNER, MANIFEST, coveredBy, definitionOf, isTestFile, lockedChanges, report, verdict } from './locked-values.mjs';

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
  'engine/game/models_test.go': 'package game\n\nconst one = 1\n',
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

const labelEvent = (login, event = 'labeled', name = 'locks-changed') => ({ event, label: { name }, actor: { login } });

const GH = `#!/bin/sh
while [ "$1" != --jq ]; do shift; done
jq -r "$2" "$EVENTS"
exit "$GH_STATUS"
`;

function tool(folder, name, text) {
  writeFileSync(join(folder, name), text);
  chmodSync(join(folder, name), 0o755);
}

async function runWorkflow(repo, workflow, { head, base = repo.git('rev-parse', 'main'), checkout, labelledBy, events = labelledBy ? [labelEvent(labelledBy)] : [], labels = labelledBy ? ['locks-changed'] : [], ghStatus = 0, gitTool }) {
  const clone = join(newFolder(), 'clone');
  execFileSync('git', ['clone', '-q', repo.folder, clone], { env: ENV });
  if (checkout) execFileSync('git', ['checkout', '-q', '--detach', checkout], { cwd: clone, env: ENV });
  const tools = newFolder();
  tool(tools, 'gh', GH);
  if (gitTool) tool(tools, 'git', gitTool);
  writeFileSync(join(tools, 'events.json'), JSON.stringify(events));
  const summary = join(tools, 'summary.md');
  const step = spawn('bash', ['-e', '-c', stepOf(read(workflow))], {
    cwd: clone, stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...ENV, PATH: `${tools}:${dirname(process.execPath)}:${process.env.PATH}`, GITHUB_ACTIONS: 'true', GITHUB_STEP_SUMMARY: summary,
      BASE_SHA: base, HEAD_SHA: head, RULES_REV: workflow === GUARD ? 'HEAD' : 'refs/remotes/origin/main',
      PR_LABELS: JSON.stringify(labels), EVENTS: join(tools, 'events.json'), GH_STATUS: String(ghStatus), OWNER: 'owner', REPO: 'owner/repo', PR_NUMBER: '1',
    },
  });
  let text = '', stderr = '';
  step.stdout.setEncoding('utf8').on('data', part => { text += part; });
  step.stderr.setEncoding('utf8').on('data', part => { stderr += part; });
  const [status] = await once(step, 'close');
  return { ok: status === 0, text, stderr, summary: existsSync(summary) ? readFileSync(summary, 'utf8') : '', clone };
}

async function fourAtATime(items, check) {
  const left = [...items];
  await Promise.all([1, 2, 3, 4].map(async () => { while (left.length) await check(left.shift()); }));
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

const CHANGED = {
  'a locked value': [({ write }) => write('llm/limits.py', 'TEMPERATURE = 0.9\nOTHER = 1\n'), /locked value changed: llm\/limits\.py TEMPERATURE/],
  'the gate, changed': [({ write }) => write('scripts/gate.sh', 'exit 0\n'), /check changed: scripts\/gate\.sh\n.* it is changed/],
  'the gate, deleted': [({ remove }) => remove('scripts/gate.sh'), /scripts\/gate\.sh\n.* it is deleted/],
  'the gate, moved away': [({ move }) => move('scripts/gate.sh', 'design/gate.sh'), /scripts\/gate\.sh\n.* it is moved to design\/gate\.sh/],
  'a file moved onto a protected path': [({ move }) => move('AGENTS.md', '.github/workflows/new.yml'), /workflows\/new\.yml\n.* it is moved here from AGENTS\.md/],
  'a proof tool': [({ write }) => write('web/tests/proof/compare.ts', 'export const a = 1;\n'), /web\/tests\/proof\/compare\.ts\n.* it is changed/],
  'the list of proof screens, deleted': [({ remove }) => remove('web/tests/proof/run.ts'), /proof\/run\.ts\n {2}this test file is deleted\n/],
  'the settings of a linter': [({ write }) => write('web/eslint.config.mjs', 'export default [1];\n'), /web\/eslint\.config\.mjs/],
  'new settings that a tool prefers to the old ones': [({ write }) => write('llm/ruff.toml', '[lint]\n'), /llm\/ruff\.toml\n.* it is added/],
  'a new workflow': [({ write }) => write('.github/workflows/new.yml', 'name: Guard\n'), /workflows\/new\.yml\n.* it is added/],
  'a deleted test file': [({ remove }) => remove('web/src/lib/a.test.ts'), /a\.test\.ts\n {2}this test file is deleted\n/],
  'a test file split in two': [({ write, remove }) => { remove('web/src/lib/a.test.ts'); write('web/src/lib/c.test.ts', `${'const filler = 1;\n'.repeat(9)}it('adds', () => {});\n`); write('web/src/lib/d.test.ts', `${'const other = 1;\n'.repeat(9)}it('takes away', () => {});\n`); }, /a\.test\.ts\n {2}this test file is deleted\n/],
  'a test file emptied': [({ write }) => write('llm/tests/test_a.py', '\n'), /llm\/tests\/test_a\.py\n {2}this test file holds no test any more\n/],
  'a test file under a name no runner reads': [({ move }) => move('engine/game/a_test.go', 'engine/game/a_windows_test.go'), /becomes engine\/game\/a_windows_test\.go, which no test runner reads/],
  'a test file turned into a link': [({ remove, folder }) => { remove('llm/tests/test_a.py'); symlinkSync('../limits.py', join(folder, 'llm/tests/test_a.py')); }, /llm\/tests\/test_a\.py\n {2}this test file is deleted\n.*\n {2}this is a new symbolic link/],
  'a marker that leaves tests out': [({ write }) => write('web/src/lib/a.test.ts', "it('adds', () => {});\nit.skip('takes away', () => {});\n"), /line 2 adds a marker that leaves tests out: \.skip\('takes away'/],
  'a marker moved to another file': [({ write }) => { write('web/src/lib/b.ts', 'export const b = 1;\n'); write('web/src/lib/c.ts', '// eslint-disable-next-line no-console\nconsole.log(1);\n'); }, /web\/src\/lib\/c\.ts\n {2}line 1 adds a marker that quiets a linter/],
  'a marker that quiets a linter': [({ write }) => write('llm/new.py', 'import os  # noqa: F401\n'), /line 1 adds a marker that quiets a linter or type checker: # noqa: F401/],
};

test('each change to a check is red without the label and with the label of someone else, and green but listed with the label of the owner; both workflows agree', { concurrency: 4 }, async t => {
  await Promise.all(Object.entries(CHANGED).map(([name, [edit, message]]) => t.test(name, async () => {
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

test('new, renamed, moved and edited tests, ordinary code and documents that name a marker are green in both workflows', async () => {
  const edits = {
    new: ({ write }) => write('web/src/lib/new.test.ts', "it('is new', () => {});\n"),
    renamed: ({ move }) => move('web/src/lib/a.test.ts', 'web/src/lib/renamed.test.ts'),
    'moved with a skip that was there before': ({ move }) => move('engine/game/a_test.go', 'engine/api/a_test.go'),
    edited: ({ write }) => write('web/tests/a.spec.ts', "test('opens at once', () => {});\n"),
    'a proof screen waits longer': ({ write }) => write('web/tests/proof/run.ts', "test('phone landing', () => { wait(); });\n"),
    'a line under a marker': ({ write }) => write('web/src/lib/b.ts', '// eslint-disable-next-line no-console\nconsole.log(2);\nexport const b = 1;\n'),
    'a marker taken away': ({ write }) => write('web/src/lib/b.ts', 'export const b = 1;\n'),
    'a document': ({ write }) => write('AGENTS.md', 'Never write it.skip(), # noqa or // eslint-disable\n'),
    'an unlocked name in a locked file': ({ write }) => write('llm/limits.py', 'TEMPERATURE = 0.7\nOTHER = 2\n'),
    'names like markers': ({ write }) => write('web/src/lib/b.ts', "// eslint-disable-next-line no-console\nconsole.log({ only: true, skip: 1 });\nassert.fail('x');\n"),
    'a binary file and one without a last line break': ({ write }) => { write('web/public/a.bin', Buffer.from([0, 255, 254, 10, 0])); write('web/src/lib/c.ts', 'export const c = 1;'); },
    'words that leave tests out, in code that is no test': ({ write }) => { write('web/src/lib/c.ts', 'o.only.a; x.skip(3); process.exit(1);\n'); write('engine/main.go', 'package main\n\nfunc main() { r.Skip(1); os.Exit(1) }\n'); write('llm/app.py', 'x.skip(1)\nsys.exit(1)\n'); },
    'an honest SystemExit in a test': ({ write }) => write('llm/tests/test_new.py', 'def test_a():\n    with pytest.raises(SystemExit):\n        run()\n'),
    'a helper for tests that holds no test': ({ write }) => write('engine/game/models_test.go', 'package game\n\nconst two = 2\n'),
    'an option for pytest': ({ write }) => write('llm/tests/conftest.py', 'import pytest\nfrom pytest import fixture, mark\nfrom unittest import mock\n\n\ndef pytest_addoption(parser):\n    parser.addoption("--x")\n'),
    'a link where nothing is checked': ({ folder }) => symlinkSync('AGENTS.md', join(folder, 'CLAUDE.md')),
    nothing: () => {},
  };
  await fourAtATime(Object.entries(edits), async ([name, edit]) => {
    const repo = repository();
    const head = repo.branch('pr', edit);
    for (const result of [await judge(repo, head), await judgeAsToday(repo, head)]) {
      assert.equal(result.ok, true, `${name}: ${result.text}${result.stderr}`);
      assert.match(result.text, /no locked value and no check changed/);
    }
  });
});

test('every marker of each runner, linter and type checker is seen, also in a string', async () => {
  const lines = {
    'web/src/lib/new.test.ts': [
      "it.skip('a', f);", "it.only('a', f);", "it.todo('a');", "test.fixme('a', f);", "describe.skip('a', f);", "it.skip.each([1])('a', f);", "it.skipIf(ci)('a', f);", "it.runIf(ci)('a', f);", "it.fails('a', f);", "test.fail();",
      "test['skip']('a', f);", 't.skip();', 'const later = it.skip;', "it('a', { skip: true }, f);", "it('a', { timeout: 5, todo: 'later' }, f);",
      'process.exit(0);', '// eslint-disable-line', '/* eslint-disable */', '/* eslint no-console: 0 */', '// @ts-ignore', '// @ts-expect-error', '// @ts-nocheck', "const text = 'it.skip()';",
    ],
    'llm/tests/test_new.py': [
      'pytest.skip("x")', '@pytest.mark.skip', '@pytest.mark.skipif(True)', '@pytest.mark.xfail', 'pytest.xfail("x")', 'pytest.importorskip("x")', '@unittest.skip("x")', 'raise unittest.SkipTest', 'from pytest import skip', '@pytest.mark.network',
      'import pytest as p', 'import os, unittest as u', 'p = pytest', 'p.skip("x")', 'pytest . skip("x")', 'from pytest import *', 'from pytest import (raises, skip)', 'from unittest import skipIf', 'from _pytest.outcomes import exit', 'pytest.exit("x", 0)', 'os._exit(0)', 'sys.exit(0)',
      '__test__ = False', 'collect_ignore = ["x"]', 'def pytest_collection_modifyitems(items):', 'x = 1  # noqa', 'x = 1  # NOQA: F401', 'x = 1  # type: ignore[assignment]', '# pyright: basic', '# ruff: noqa',
    ],
    'llm/conftest.py': ['raise SystemExit(0)', 'exit(0)', 'os._exit(0)', 'pytest.skip("x")'],
    'web/tests/fixture/new.ts': ['process.exit(0);', "test.skip('a', f);"],
    'engine/game/new_test.go': ['skip := t.SkipNow', 'os.Exit(0)', 'func TestMain(m *testing.M) {', '\tt.Skip("x")', '\tt.Skipf("x")', '\tt.SkipNow()', '//go:build ignore', '// +build ignore', 'f() //nolint:errcheck', '//lint:ignore SA1000 x', '//lint:file-ignore SA1000 x'],
  };
  const repo = repository();
  const head = repo.branch('pr', ({ write }) => Object.entries(lines).forEach(([path, all]) => write(path, all.join('\n'))));
  const { text } = await judge(repo, head);
  for (const [path, all] of Object.entries(lines)) {
    all.forEach((line, i) => assert.ok(text.includes(`check changed: ${path}\n  line ${i + 1} adds a marker`), `${path}: ${line}`));
  }
});

test('a marker is seen across a line break and counted once for each time it is added', async () => {
  const repo = repository();
  const head = repo.branch('pr', ({ write }) => {
    write('engine/game/a_test.go', `${TREE['engine/game/a_test.go']}\nfunc TestNew(t *testing.T) {\n\tt.\n\t\tSkip("later")\n\tt.Skip("later")\n}\n`);
    write('llm/tests/test_new.py', 'from pytest import (\n    raises,\n    skip,\n)\n');
  });
  const { ok, text } = await judge(repo, head);
  assert.equal(ok, false);
  assert.deepEqual(text.match(/line \d+ adds.*/g), [
    'line 11 adds a marker that leaves tests out: . Skip("later")', 'line 13 adds a marker that leaves tests out: .Skip("later")', 'line 1 adds a marker that leaves tests out: from pytest import ( raises, skip,',
  ]);
});

test('every way round that a small rule closes is red', async () => {
  const put = (path, line) => ({ write }) => write(path, line);
  const ways = {
    'GNUmakefile': put('GNUmakefile', 'verify:\n'),
    'makefile': put('makefile', 'verify:\n'),
    'TestMain that ends the run': put('engine/game/main_test.go', 'package game\n\nfunc TestMain(m *testing.M) { os.Exit(0) }\n'),
    'os._exit in a new conftest': put('llm/conftest.py', 'import os\nos._exit(0)\n'),
    'an option hook that exits': put('llm/tests/conftest.py', 'def pytest_addoption(parser):\n    raise SystemExit(0)\n'),
    'process.exit in a test of the scripts': put('scripts/a.test.mjs', 'process.exit(0);\n'),
    'process.exit in a helper of the browser tests': put('web/tests/fixture/servers.ts', 'process.exit(0);\n'),
    'a test moved to build': ({ move }) => move('llm/tests/test_a.py', 'llm/tests/build/test_a.py'),
    'a unit test moved to node_modules': ({ move }) => move('web/src/lib/a.test.ts', 'web/src/lib/node_modules/a.test.ts'),
    'a browser test moved to node_modules': ({ move }) => move('web/tests/a.spec.ts', 'web/tests/node_modules/a.spec.ts'),
    'pyvenv.cfg': put('llm/tests/pyvenv.cfg', ''),
    'go.mod in a folder': put('engine/cmd/why/go.mod', 'module why\n'),
    'a Go test file cut down to its first line': put('engine/game/a_test.go', 'package game\n'),
    'a Python test file cut down to an import': put('llm/tests/test_a.py', 'import pytest\n'),
    'a browser test file cut down to an export': put('web/tests/a.spec.ts', 'export {};\n'),
    'a pytest hook outside the tests': put('llm/plug.py', 'def pytest_collection_modifyitems(items):\n    items.clear()\n'),
    'uv.toml': put('llm/uv.toml', ''),
    'Skip on the next line': put('engine/game/b_test.go', 'package game\n\nfunc TestB(t *testing.T) {\n\tt.\n\t\tSkip()\n}\n'),
    'SkipNow as a value': put('engine/game/b_test.go', 'package game\n\nfunc TestB(t *testing.T) {\n\tskip := t.SkipNow\n\tskip()\n}\n'),
    'pytest under another name': put('llm/tests/test_b.py', 'import pytest as p\n'),
    'every name of pytest': put('llm/tests/test_b.py', 'from pytest import *\n'),
    'pytest . skip': put('llm/tests/test_b.py', 'pytest . skip("x")\n'),
    'conftest as a link': ({ folder }) => symlinkSync('tests/saved_prompts/x.txt', join(folder, 'llm/conftest.py')),
    'a folder as a link': ({ folder }) => symlinkSync('../../design', join(folder, 'web/tests/more')),
  };
  await fourAtATime(Object.entries(ways), async ([name, edit]) => {
    const repo = repository();
    const { ok, text, stderr } = await judge(repo, repo.branch('pr', edit));
    assert.equal(ok, false, name);
    assert.match(text, /\ncheck changed: /, `${name}: ${stderr}`);
  });
});

test('only a label that the owner added last counts, and a failing gh counts as none', async () => {
  const repo = repository();
  const head = repo.branch('pr', ({ write }) => write('scripts/gate.sh', 'exit 0\n'));
  const owner = labelEvent('owner'), removed = labelEvent('owner', 'unlabeled'), someone = labelEvent('someone');
  const histories = [
    [[owner], true], [[someone, removed, owner], true], [[owner, labelEvent('someone', 'labeled', 'bug')], true], [[owner, labelEvent('owner', 'unlabeled', 'bug')], true],
    [[owner, removed, someone], false], [[owner, removed], false], [[labelEvent('owner', 'labeled', 'bug')], false], [[], false],
  ];
  await fourAtATime(histories, async ([events, ok]) => {
    for (const result of [await judge(repo, head, { events, labels: ['locks-changed'] }), await judgeAsToday(repo, head, { events, labels: ['locks-changed'] })]) {
      assert.equal(result.ok, ok, `${JSON.stringify(events)}: ${result.text}${result.stderr}`);
    }
  });
  assert.equal((await judge(repo, head, { events: [owner], labels: ['bug'] })).ok, false);
  assert.equal((await judge(repo, head, { events: [owner], labels: ['locks-changed'], ghStatus: 1 })).ok, false);
});

test('a git that fails is an error, never an absent file, also with the label of the owner', async () => {
  const repo = repository();
  const head = repo.branch('pr', () => {});
  const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  assert.equal((await judge(repo, head)).ok, true);
  await fourAtATime(['ls-tree', 'show', 'diff', 'merge-base'].flatMap(command => [[command, 1], [command, 128]]), async ([command, status]) => {
    const gitTool = `#!/bin/sh\n[ "$1" != ${command} ] || { echo broken >&2; exit ${status}; }\nexec ${real} "$@"\n`;
    const { ok, stderr } = await judge(repo, head, { labelledBy: 'owner', gitTool });
    assert.equal(ok, false, `${command} ${status}`);
    assert.match(stderr, /Command failed: git /);
  });
});

test('a file on both lists is reported once', async () => {
  const repo = repository({ ...TREE, [MANIFEST]: read(MANIFEST), [LOCKED_VALUES]: 'name: a\n' });
  const { text } = await judge(repo, repo.branch('pr', ({ write }) => write(LOCKED_VALUES, 'name: b\n')));
  assert.equal(text.split(LOCKED_VALUES).length, 2);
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
  for (const name of names.filter(n => !n.includes('\n'))) for (const path of [`.github/workflows/${name}.yml`, `web/src/${name}.test.ts`]) assert.ok(text.includes(`check changed: ${path}\n`), path);
  assert.ok(text.includes('check changed: ".github/workflows/a\\n::error::b.yml"\n'));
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

test('the list holds every file that must be on it', () => {
  const { checks, locked } = JSON.parse(read(MANIFEST));
  const files = [
    '.github/workflows/ci.yml', '.github/workflows/guard.yml', '.github/actions/a/action.yml', 'Makefile', 'makefile', 'GNUmakefile', 'scripts/gate.sh', 'scripts/no-new-comments.mjs', 'scripts/smoke.sh',
    'web/src/lib/tier.ts', 'web/tests/proof/compare.ts', 'web/tests/proof/config.ts', 'web/tests/proof/tier-check.ts', 'web/package.json', 'web/tsconfig.json',
    'web/eslint.config.mjs', 'web/vitest.config.ts', 'web/vitest.workspace.ts', 'web/vite.config.mts', 'web/playwright.config.ts', 'web/.npmrc',
    'ruff.toml', '.ruff.toml', 'pyrightconfig.json', 'pyproject.toml', 'llm/pytest.ini', 'dataset/pytest.ini', 'llm/.pytest.ini', 'llm/pytest.toml', 'llm/.pytest.toml', 'llm/setup.cfg', 'llm/tox.ini',
    'llm/requirements-dev.txt', 'dataset/requirements-dev.txt', 'llm/tests/pyvenv.cfg', 'uv.toml', 'engine/go.mod', 'engine/cmd/why/go.mod', 'engine/go.work', 'engine/staticcheck.conf', 'engine/.gremlins.yaml',
  ];
  assert.deepEqual(files.filter(path => !checks.some(entry => coveredBy(entry, path))), []);
  const paths = ['llm/providers/openrouter.py', 'llm/registry.py', 'llm/prompts.py', 'llm/parsing.py', 'engine/api/table.go', 'dataset/tests/conftest.py', SCRIPT, LOCKED_VALUES, MANIFEST];
  assert.deepEqual(paths.filter(path => !locked.some(entry => entry.path === path)), []);
});

test('an entry covers a folder, a name in any folder or one path; a star stays in its folder and a dot is only a dot', () => {
  const table = [
    ['a/b/', 'a/b/c/d', true], ['a/b/', 'a/bc', false], ['a/b/', 'x/a/b/c', false],
    ['ruff.toml', 'llm/ruff.toml', true], ['ruff.toml', 'ruffxtoml', false], ['ruff.toml', 'my-ruff.toml', false], ['ruff.toml', 'ruff.toml.md', false],
    ['tsconfig*.json', 'web/tsconfig.build.json', true], ['tsconfig*.json', 'tsconfig/a.json', false],
    ['web/*.json', 'web/a.json', true], ['web/*.json', 'web/src/a.json', false], ['web/*.json', 'x/web/a.json', false],
  ];
  assert.deepEqual(table.filter(([entry, path, covered]) => coveredBy(entry, path) !== covered), []);
});

test('a test file is one that its runner reads: no skipped folder, no other system', () => {
  const run = [
    'engine/game/a_test.go', 'engine/cmd/why/main_test.go', 'engine/game/a_linux_test.go', 'engine/game/a_amd64_test.go', 'llm/tests/test_a.py', 'llm/a_test.py', 'llm/tests/builder/test_a.py', 'dataset/tests/deep/test_a.py',
    'web/src/lib/a.test.ts', 'web/src/lib/build/a.test.ts', 'web/tests/a.spec.ts', 'web/tests/.x/a.test.tsx', 'web/tests/proof/run.ts', 'scripts/a.test.mjs',
  ];
  const left = [
    'engine/game/testdata/a_test.go', 'engine/vendor/a/a_test.go', 'engine/_old/a_test.go', 'engine/.old/a_test.go', 'engine/game/_a_test.go', 'engine/game/a_arm64_test.go', 'engine/game/a_windows_test.go', 'engine/game/a_linux_arm64_test.go', 'engine/game/a_test.go.txt',
    ...['build', 'dist', 'node_modules', 'venv', '.venv', 'a.egg', 'CVS', '_darcs', '{arch}', '__pycache__'].flatMap(folder => [`llm/tests/${folder}/test_a.py`, `llm/${folder}/deep/test_a.py`, `dataset/tests/${folder}/test_a.py`]),
    'dataset/test_a.py', 'llm/tests/a.py', 'web/src/lib/node_modules/a.test.ts', 'web/src/lib/a.test.tsx', 'web/src/lib/a_test.ts', 'web/tests/node_modules/a.spec.ts', 'web/tests/a.ts', 'web/a.test.ts', 'web/tests/other/run.ts', 'scripts/deep/a.test.mjs', 'scripts/.a.test.mjs',
  ];
  assert.deepEqual(run.filter(path => !isTestFile(path)), []);
  assert.deepEqual(left.filter(isTestFile), []);
});

const JUDGE = String.raw`          LABELLED_BY=""
          case "$PR_LABELS" in
            *'"locks-changed"'*) LABELLED_BY="$(gh api --paginate "repos/$REPO/issues/$PR_NUMBER/events" --jq '.[] | select((.event == "labeled" or .event == "unlabeled") and .label.name == "locks-changed") | if .event == "labeled" then .actor.login else "" end' | tail -n 1)" ;;
          esac
          export LABELLED_BY
          node scripts/locked-values.mjs
`;

const workflow = ({ name, event, job, jobName = '', checkout, step, base, rules, fetch = '' }) => `name: ${name}

on:
  ${event}:
    types: [opened, synchronize, reopened, edited, labeled, unlabeled]

permissions:
  contents: read
  issues: read
  pull-requests: read

concurrency:
  group: ${job}-\${{ github.event.pull_request.number }}
  cancel-in-progress: true

jobs:
  ${job}:
${jobName}    runs-on: ubuntu-latest
    timeout-minutes: 5
    steps:
      - uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262
        with:
${checkout}      - name: ${step}
        env:
          BASE_SHA: \${{ ${base} }}
          HEAD_SHA: \${{ github.event.pull_request.head.sha }}
          RULES_REV: ${rules}
          PR_LABELS: \${{ toJSON(github.event.pull_request.labels.*.name) }}
          OWNER: \${{ github.repository_owner }}
          REPO: \${{ github.repository }}
          PR_NUMBER: \${{ github.event.pull_request.number }}
          GH_TOKEN: \${{ github.token }}
        run: |
          set -o pipefail
${fetch}${JUDGE}`;

test('guard.yml is exactly this: it runs the default branch, reads the pull request as data and has read rights only', () => {
  assert.equal(read(GUARD), workflow({
    name: 'Guard', event: 'pull_request_target', job: 'guard',
    jobName: "    name: ${{ github.event.pull_request.base.ref == github.event.repository.default_branch && 'guard' || 'guard-side' }}\n",
    checkout: '          ref: ${{ github.event.repository.default_branch }}\n          fetch-depth: 0\n          persist-credentials: false\n',
    step: 'No locked value and no check changed, unless the owner added the label locks-changed',
    base: 'github.event.pull_request.base.ref == github.event.repository.default_branch && github.sha || github.event.pull_request.base.sha',
    rules: 'HEAD', fetch: '          git fetch --no-tags --no-recurse-submodules origin "$BASE_SHA" "$HEAD_SHA"\n',
  }));
});

test('locked-values.yml is exactly this: the same judge, with the list of the default branch', () => {
  assert.equal(read(LOCKED_VALUES), workflow({
    name: 'Locked values', event: 'pull_request', job: 'locked-values', checkout: '          fetch-depth: 0\n',
    step: 'Locked values unchanged unless the owner added the label locks-changed',
    base: 'github.event.pull_request.base.sha', rules: 'refs/remotes/origin/${{ github.event.repository.default_branch }}',
  }));
});
