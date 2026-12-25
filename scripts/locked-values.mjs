#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const MANIFEST = '.github/locked-values.json';
export const UNLOCK_LABEL = 'locks-changed';
export const ASK_THE_OWNER = `ask the owner to add the label ${UNLOCK_LABEL}`;

const SUMMARY_LIMIT = 200_000;

const STRING_RULES = {
  python: { quotes: ['"""', "'''", '"', "'"], comment: '#' },
  go: { quotes: ['"', "'", '`'], comment: '//', rawQuotes: ['`'] },
  script: { quotes: ['"', "'", '`'], comment: '//' },
};

export function languageOf(path) {
  if (path.endsWith('.py')) return 'python';
  if (path.endsWith('.go')) return 'go';
  if (/\.[cm]?[jt]sx?$/.test(path)) return 'script';
  return null;
}

function logicalLines(text, language) {
  const rules = STRING_RULES[language];
  const lines = [];
  let start = 0;
  let depth = 0;
  for (let i = 0; i < text.length;) {
    if (text.startsWith(rules.comment, i)) {
      const end = text.indexOf('\n', i);
      i = end < 0 ? text.length : end;
      continue;
    }
    if (language !== 'python' && text.startsWith('/*', i)) {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? text.length : end + 2;
      continue;
    }
    const quote = rules.quotes.find(q => text.startsWith(q, i));
    if (quote) {
      const raw = rules.rawQuotes?.includes(quote);
      let j = i + quote.length;
      while (j < text.length && !text.startsWith(quote, j)) {
        if (!raw && text[j] === '\\') j++;
        j++;
      }
      i = j + quote.length;
      continue;
    }
    const c = text[i];
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) depth = Math.max(0, depth - 1);
    else if (c === '\n' && depth === 0 && !continues(text.slice(start, i), text.slice(i + 1), language)) {
      lines.push({ start, end: i });
      start = i + 1;
    }
    i++;
  }
  if (start < text.length) lines.push({ start, end: text.length });
  return lines.map(({ start: s, end: e }) => ({ start: s, end: e, text: text.slice(s, e) }));
}

function continues(line, rest, language) {
  const trimmed = line.trimEnd();
  if (trimmed.endsWith('\\')) return true;
  if (language === 'python') return false;
  if (/(=|\+|-|\*|\/|,|\?|:|&&|\|\||=>|\.)$/.test(trimmed) && !/^\s*$/.test(trimmed)) return true;
  return /^\s*(\.|\?|:|&&|\|\|)/.test(rest);
}

function nameOfPython(line) {
  const m = /^(?:async\s+def|def|class)\s+([A-Za-z_]\w*)|^([A-Za-z_]\w*)\s*(?::[^=\n]+)?=(?!=)/.exec(line);
  return m ? m[1] ?? m[2] : null;
}

function pythonDefinitions(text) {
  const defs = [];
  let current = null;
  let decorators = [];
  for (const line of logicalLines(text, 'python')) {
    const body = line.text;
    if (/^\s*$/.test(body)) continue;
    if (/^\s/.test(body)) {
      if (current) current.end = line.end;
      continue;
    }
    if (body.startsWith('@')) { decorators.push(line); continue; }
    const name = nameOfPython(body);
    current = name ? { name, start: decorators[0]?.start ?? line.start, end: line.end } : null;
    if (current) defs.push(current);
    decorators = [];
  }
  return defs.map(d => ({ name: d.name, text: text.slice(d.start, d.end) }));
}

function goDefinitions(text) {
  const defs = [];
  for (const line of logicalLines(text, 'go')) {
    const body = line.text;
    const group = /^(const|var)\s*\(/.exec(body);
    if (group) {
      const inner = body.slice(body.indexOf('(') + 1, body.lastIndexOf(')'));
      for (const entry of logicalLines(inner, 'go')) {
        const m = /^\s*([A-Za-z_]\w*)\b/.exec(entry.text);
        if (m) defs.push({ name: m[1], text: entry.text.trim() });
      }
      continue;
    }
    const m = /^(?:const|var|type)\s+([A-Za-z_]\w*)\b|^func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)\s*[[(]/.exec(body);
    if (m) defs.push({ name: m[1] ?? m[2], text: body });
  }
  return defs;
}

function scriptDefinitions(text) {
  const defs = [];
  for (const line of logicalLines(text, 'script')) {
    const body = line.text;
    const m = /^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:const|let|var|function\*?|class|type|interface|enum)\s+([A-Za-z_$][\w$]*)/.exec(body);
    if (!m) continue;
    const declaration = /^(?:export\s+)?(?:const|let|var)\s+/.exec(body);
    if (declaration) {
      for (const part of body.slice(declaration[0].length).split(/,\s*(?=[A-Za-z_$][\w$]*\s*(?::[^=]+)?=)/)) {
        const n = /^([A-Za-z_$][\w$]*)/.exec(part);
        if (n) defs.push({ name: n[1], text: `${declaration[0]}${part.replace(/;\s*$/, '')}` });
      }
      continue;
    }
    defs.push({ name: m[1], text: body });
  }
  return defs;
}

export function definitionsIn(path, text) {
  const language = languageOf(path);
  if (language === 'python') return pythonDefinitions(text);
  if (language === 'go') return goDefinitions(text);
  if (language === 'script') return scriptDefinitions(text);
  throw new Error(`${path}: no definition matcher for this kind of file; lock it whole instead`);
}

export function definitionOf(path, text, name) {
  if (text === null) return null;
  const found = definitionsIn(path, text).filter(d => d.name === name);
  return found.length ? found.map(d => d.text.trimEnd()).join('\n') : null;
}

function entriesOf(manifestText) {
  if (manifestText === null) return [];
  const manifest = JSON.parse(manifestText);
  return manifest.locked.flatMap(entry => entry.whole ? [{ path: entry.path, name: null }] : entry.names.map(name => ({ path: entry.path, name })));
}

export function lockedChanges({ manifestAtBase, manifestAtHead, manifestToday = manifestAtBase, readBase, readHead, readToday = readBase }) {
  const changes = [];
  if (manifestAtBase !== manifestAtHead) changes.push({ path: MANIFEST, name: '(whole file)', old: manifestAtBase, new: manifestAtHead });
  const seen = new Set();
  for (const { path, name } of [...entriesOf(manifestToday), ...(manifestAtBase === manifestAtHead ? [] : entriesOf(manifestAtHead))]) {
    const id = `${path}\0${name}`;
    if (seen.has(id) || path === MANIFEST) continue;
    seen.add(id);
    const before = readBase(path), after = readHead(path);
    const old = name === null ? before : definitionOf(path, before, name);
    const now = name === null ? after : definitionOf(path, after, name);
    if (old !== now) changes.push({ path, name: name ?? '(whole file)', old, new: now });
    const today = () => name === null ? readToday(path) : definitionOf(path, readToday(path), name);
    if (old === null && now === null && today() === null) changes.push({ path, name: name ?? '(whole file)', old, new: now, missing: true });
  }
  return changes;
}

const TEST_FILES = [
  /^engine\/(?!(?:.*\/)?(?:testdata|vendor|[._][^/]*)\/)(?:.*\/)?[^._/][^/]*(?<!_(?:aix|android|darwin|dragonfly|freebsd|illumos|ios|js|netbsd|openbsd|plan9|solaris|wasip1|windows|386|arm|arm64|loong64|mips\w*|ppc64\w*|riscv64|s390x|wasm))_test\.go$/,
  /^llm\/(?:.*\/)?(?:test_[^/]*|[^/]*_test)\.py$/,
  /^dataset\/tests\/(?:.*\/)?(?:test_[^/]*|[^/]*_test)\.py$/,
  /^web\/src\/.*\.test\.ts$/,
  /^web\/tests\/.*\.(?:test|spec)\.[cm]?[jt]sx?$/,
  /^web\/tests\/proof\/run\.ts$/,
  /^scripts\/[^/]*\.test\.mjs$/,
];

export const isTestFile = path => TEST_FILES.some(pattern => pattern.test(path));

const TEST_NAMES = {
  go: /^func ((?:Test|Fuzz|Example)\w*)\(/gm,
  python: /^\s*(?:async\s+)?def (test\w*)\(/gm,
  script: /\b(?:it|test)(?:\.\w+)*\(\s*(['"`](?:\\.|[^\\])*?['"`])\s*,|\)\((['"`].*?['"`]),/g,
};

const LEAVES_OUT = {
  go: [/\.Skip(?:f|Now)?\(.*/g, /^\s*\/\/(?:go:build| ?\+build)\b.*/gm],
  python: [
    /\b(?:pytest|mark|unittest|node)\.(?:skip|exit|network)\b.*/g,
    /\b(?:skipif|xfail|importorskip|SkipTest|skipTest|skipIf|skipUnless|expectedFailure|collect_ignore\w*)\b.*/g,
    /\b(?:from|import)\b.*\bskip\b.*/g,
    /\b__test__\s*=.*/g,
    /\bdef pytest_(?!addoption\b)\w+.*/g,
  ],
  script: [
    /(?:\.|\[\s*['"`])(?:skip|only|todo|fixme|skipIf|runIf)\b['"`\]]*\s*[.(].*/g,
    /\b(?:it|test|describe|suite|bench)(?:\.\w+)*\.(?:skip|only|todo|fixme|skipIf|runIf|fails?)\b(?!['"`\]]*\s*[.(]).*/g,
    /\b(?:it|test|describe|suite)(?:\.\w+)*\.fails?\s*[.(].*/g,
    /\b(?:it|test|describe|suite)(?:\.\w+)*\(\s*(['"`])(?:\\.|(?!\1)[^\\])*\1\s*,\s*\{[^{}]*?\b(?:skip|only|todo|fails)\b\s*(?:[,}]|:(?!\s*false\b)).*/g,
  ],
};

const QUIETS = {
  go: [/\bnolint\b.*/g, /\blint:(?:file-)?ignore\b.*/g],
  python: [/#.*?\bnoqa\b.*/gi, /#\s*type:\s*ignore\b.*/g, /#\s*(?:pyright|ruff|mypy)\s*:.*/g, /\bno_type_check\w*\b.*/g],
  script: [/\beslint-disable\b.*/g, /\/\*\s*eslint\s.*/g, /@ts-(?:ignore|expect-error|nocheck)\b.*/g],
};

const MARKERS = [
  { reason: 'adds a marker that leaves tests out', patterns: LEAVES_OUT },
  { reason: 'adds a marker that quiets a linter or type checker', patterns: QUIETS },
];

function* linesMatching(text, patterns) {
  for (const pattern of patterns) {
    for (const { 0: match, index } of text.matchAll(pattern)) {
      const leading = match.length - match.trimStart().length;
      yield { marker: match.trim().replace(/\s*\*\/.*$/, ''), at: index + leading };
    }
  }
}

function countBy(items) {
  const counts = new Map();
  for (const item of items) counts.set(item, (counts.get(item) ?? 0) + 1);
  return counts;
}

function markersAdded(files, { reason, patterns }) {
  const markersIn = (path, text) => languageOf(path) && text !== null ? [...linesMatching(text, patterns[languageOf(path)])] : [];
  const sides = files.map(f => ({ path: f.path, text: f.new, before: markersIn(f.oldPath, f.old), after: markersIn(f.path, f.new) }));
  const before = countBy(sides.flatMap(s => s.before.map(m => m.marker)));
  const after = countBy(sides.flatMap(s => s.after.map(m => m.marker)));
  const reported = new Map();
  return sides.flatMap(side => {
    const own = countBy(side.before.map(m => m.marker));
    return side.after.flatMap(({ marker, at }) => {
      if ((own.get(marker) ?? 0) > 0) { own.set(marker, own.get(marker) - 1); return []; }
      const known = (before.get(marker) ?? 0) + (reported.get(marker) ?? 0);
      if (after.get(marker) <= known) return [];
      reported.set(marker, (reported.get(marker) ?? 0) + 1);
      return [{ path: side.path, reason: `line ${side.text.slice(0, at).split('\n').length} ${reason}: ${marker}` }];
    });
  });
}

function testNamesIn(path, text) {
  if (text === null || !isTestFile(path)) return [];
  return [...text.matchAll(TEST_NAMES[languageOf(path)])].map(m => m[1] ?? m[2]);
}

function testFilesDeleted(files) {
  const left = countBy(files.flatMap(f => testNamesIn(f.path, f.new)));
  for (const f of files) {
    if (f.new === null) continue;
    for (const name of testNamesIn(f.oldPath, f.old)) if (left.get(name) > 0) left.set(name, left.get(name) - 1);
  }
  return files.filter(f => f.old !== null && isTestFile(f.oldPath) && !testNamesIn(f.path, f.new).length).flatMap(f => {
    const names = testNamesIn(f.oldPath, f.old);
    const gone = names.filter(name => {
      const count = left.get(name) ?? 0;
      left.set(name, count - 1);
      return count <= 0;
    });
    if (names.length ? !gone.length : f.new !== null && isTestFile(f.path)) return [];
    const where = f.new === null ? 'this test file is deleted' : isTestFile(f.path) ? 'this test file holds no test any more' : `this test file becomes ${shownPath(f.path)}, which no test runner reads`;
    return [{ path: f.oldPath, reason: gone.length ? `${where}, and these tests are in no other test file of the pull request: ${gone.join(', ')}` : where }];
  });
}

function coveredBy(entry, path) {
  if (entry.endsWith('/')) return path.startsWith(entry);
  const pattern = new RegExp(`^${entry.split('*').map(part => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')}$`);
  return pattern.test(entry.includes('/') ? path : path.slice(path.lastIndexOf('/') + 1));
}

function checksTouched(manifestText, files) {
  const { checks = [], locked } = JSON.parse(manifestText ?? '{"locked":[]}');
  const lockedWhole = new Set(locked.filter(entry => entry.whole).map(entry => entry.path));
  const isCheck = path => !lockedWhole.has(path) && checks.some(entry => coveredBy(entry, path));
  return files.flatMap(f => {
    const verbs = f.old === null ? [[f.path, 'added']] : f.new === null ? [[f.oldPath, 'deleted']] : f.oldPath === f.path ? [[f.path, 'changed']] : [[f.oldPath, `moved to ${shownPath(f.path)}`], [f.path, `moved here from ${shownPath(f.oldPath)}`]];
    return verbs.filter(([path]) => isCheck(path)).map(([path, verb]) => ({ path, reason: `this file is a check or steers one, and it is ${verb}` }));
  });
}

export function checksWeakened({ manifest, files }) {
  return [...checksTouched(manifest, files), ...testFilesDeleted(files), ...MARKERS.flatMap(kind => markersAdded(files, kind))];
}

export function verdict(changes, { labels, labelledBy, owner }) {
  const labelled = labels.includes(UNLOCK_LABEL);
  const byOwner = labelledBy === undefined || labelledBy === owner;
  const unlocked = labelled && byOwner && !changes.some(c => c.missing);
  return { ok: changes.length === 0 || unlocked, labelled, byOwner };
}

function changedLines(a, b) {
  const x = (a ?? '').split('\n'), y = (b ?? '').split('\n');
  const keep = new Set();
  const lcs = Array.from({ length: x.length + 1 }, () => new Int32Array(y.length + 1));
  for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) lcs[i][j] = x[i] === y[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  for (let i = 0, j = 0; i < x.length && j < y.length;) {
    if (x[i] === y[j]) { keep.add(`${i},${j}`); i++; j++; } else if (lcs[i + 1][j] >= lcs[i][j + 1]) i++; else j++;
  }
  const keptOld = new Set([...keep].map(k => +k.split(',')[0])), keptNew = new Set([...keep].map(k => +k.split(',')[1]));
  return { old: x.filter((_, i) => !keptOld.has(i)), new: y.filter((_, j) => !keptNew.has(j)) };
}

const shownPath = path => /[\p{C}\p{Zl}\p{Zp}]/u.test(path) ? JSON.stringify(path).replace(/[\p{C}\p{Zl}\p{Zp}]/gu, c => `\\u{${c.codePointAt(0).toString(16)}}`) : path;

export function report(changes, result) {
  const out = [];
  for (const c of changes) {
    if (c.reason) {
      out.push(`check weakened: ${shownPath(c.path)}`, `  ${c.reason}`);
      continue;
    }
    const whole = c.name === '(whole file)';
    const absent = whole ? '(no such file)' : '(not defined)';
    const shown =
      c.old !== null && c.new !== null && (c.old.includes('\n') || c.new.includes('\n')) ? changedLines(c.old, c.new) :
      whole && (c.old === null || c.new === null) ? { old: [c.old === null ? absent : `(${c.old.split('\n').length} lines)`], new: [c.new === null ? absent : `(${c.new.split('\n').length} lines)`] } :
      { old: [c.old ?? absent], new: [c.new ?? absent] };
    out.push(`locked value changed: ${c.path} ${c.name}${c.missing ? ' (the manifest names a definition that is not in the file)' : ''}`);
    out.push('  old value:', ...shown.old.map(l => `    ${l}`));
    out.push('  new value:', ...shown.new.map(l => `    ${l}`));
  }
  if (changes.length && !result.ok) {
    if (result.labelled && !result.byOwner) out.push(`the label ${UNLOCK_LABEL} was not added by the owner`);
    out.push(ASK_THE_OWNER);
  } else if (changes.length) out.push(`label ${UNLOCK_LABEL} present: these changes are unlocked`);
  else out.push('no locked value changed and no check weakened');
  return out.join('\n');
}

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 28 });
}

function gitShow(rev, path) {
  try { return git('show', `${rev}:${path}`); } catch (error) {
    if (error.status === 128) return null;
    throw error;
  }
}

function changedFiles(base, head) {
  const fields = git('diff', '--raw', '-z', '--no-abbrev', '--no-ext-diff', '-M', '-l0', base, head).split('\0');
  const files = [];
  for (let i = 0; i + 1 < fields.length;) {
    const [oldMode, newMode, oldBlob, newBlob, status] = fields[i++].slice(1).split(' ');
    const oldPath = fields[i++];
    const path = status.startsWith('R') ? fields[i++] : oldPath;
    const read = (name, mode, blob) => !mode.startsWith('100') ? null : languageOf(name) ? git('cat-file', 'blob', blob) : '';
    files.push({ oldPath, path, old: read(oldPath, oldMode, oldBlob), new: read(path, newMode, newBlob) });
  }
  return files;
}

function summary(text) {
  const shown = text.length > SUMMARY_LIMIT ? `${text.slice(0, SUMMARY_LIMIT)}\n(cut here; the log of the job has the rest)` : text;
  const fence = '`'.repeat(Math.max(3, ...(shown.match(/`+/g) ?? []).map(run => run.length + 1)));
  return `${fence}text\n${shown}\n${fence}\n`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.env.BASE_SHA) { console.log('BASE_SHA is not set'); process.exit(2); }
  const head = git('rev-parse', '--verify', `${process.env.HEAD_SHA || 'HEAD'}^{commit}`).trim();
  const today = git('rev-parse', '--verify', `${process.env.RULES_REV || process.env.BASE_SHA}^{commit}`).trim();
  const base = git('merge-base', head, process.env.BASE_SHA, today).trim();
  const manifestToday = gitShow(today, MANIFEST);
  const changes = [
    ...lockedChanges({
      manifestAtBase: gitShow(base, MANIFEST),
      manifestAtHead: gitShow(head, MANIFEST),
      manifestToday,
      readBase: p => gitShow(base, p),
      readHead: p => gitShow(head, p),
      readToday: p => gitShow(today, p),
    }),
    ...checksWeakened({ manifest: manifestToday, files: changedFiles(base, head) }),
  ];
  const result = verdict(changes, {
    labels: JSON.parse(process.env.PR_LABELS || '[]'),
    labelledBy: process.env.LABELLED_BY === undefined ? undefined : process.env.LABELLED_BY,
    owner: process.env.OWNER,
  });
  const text = `read commit ${head}, compared with ${base}, judged by the list of ${today}\n${report(changes, result)}`;
  const pause = randomUUID();
  console.log(process.env.GITHUB_ACTIONS ? `::stop-commands::${pause}\n${text}\n::${pause}::` : text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary(text));
  process.exit(result.ok ? 0 : 1);
}
