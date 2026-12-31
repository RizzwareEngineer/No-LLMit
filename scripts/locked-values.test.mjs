import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ASK_THE_OWNER, MANIFEST, definitionOf, lockedChanges, report, verdict } from './locked-values.mjs';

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

test('every name the manifest locks is defined in the tree as it stands', () => {
  const locked = JSON.parse(readFileSync(join(ROOT, MANIFEST), 'utf8')).locked;
  for (const entry of locked) {
    const text = readFileSync(join(ROOT, entry.path), 'utf8');
    for (const name of entry.names ?? []) assert.notEqual(definitionOf(entry.path, text, name), null, `${entry.path} ${name}`);
  }
});
