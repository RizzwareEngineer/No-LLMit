#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const MANIFEST = '.github/locked-values.json';
export const UNLOCK_LABEL = 'locks-changed';
export const ASK_THE_OWNER = `ask the owner to add the label ${UNLOCK_LABEL}`;

const STRING_RULES = {
  python: { quotes: ['"""', "'''", '"', "'"], comment: '#' },
  go: { quotes: ['"', "'", '`'], comment: '//', rawQuotes: ['`'] },
  script: { quotes: ['"', "'", '`'], comment: '//' },
};

export function languageOf(path) {
  if (path.endsWith('.py')) return 'python';
  if (path.endsWith('.go')) return 'go';
  if (/\.(ts|tsx|js|mjs|cjs)$/.test(path)) return 'script';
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

export function lockedChanges({ manifestAtBase, manifestAtHead, readBase, readHead }) {
  const changes = [];
  if (manifestAtBase !== manifestAtHead) changes.push({ path: MANIFEST, name: '(whole file)', old: manifestAtBase, new: manifestAtHead });
  const seen = new Set();
  for (const { path, name } of [...entriesOf(manifestAtBase), ...entriesOf(manifestAtHead)]) {
    const id = `${path}\0${name}`;
    if (seen.has(id) || path === MANIFEST) continue;
    seen.add(id);
    const before = readBase(path), after = readHead(path);
    const old = name === null ? before : definitionOf(path, before, name);
    const now = name === null ? after : definitionOf(path, after, name);
    if (old !== now) changes.push({ path, name: name ?? '(whole file)', old, new: now });
    if (old === null && now === null) changes.push({ path, name: name ?? '(whole file)', old, new: now, missing: true });
  }
  return changes;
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

export function report(changes, result) {
  const out = [];
  for (const c of changes) {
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
  else out.push('no locked value changed');
  return out.join('\n');
}

function gitShow(rev, path) {
  try { return execFileSync('git', ['show', `${rev}:${path}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 28 }); } catch { return null; }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const head = process.env.HEAD_SHA || 'HEAD';
  if (!process.env.BASE_SHA) { console.log('BASE_SHA is not set'); process.exit(2); }
  const base = execFileSync('git', ['merge-base', process.env.BASE_SHA, head], { encoding: 'utf8' }).trim();
  const changes = lockedChanges({
    manifestAtBase: gitShow(base, MANIFEST),
    manifestAtHead: gitShow(head, MANIFEST),
    readBase: p => gitShow(base, p),
    readHead: p => gitShow(head, p),
  });
  const result = verdict(changes, {
    labels: JSON.parse(process.env.PR_LABELS || '[]'),
    labelledBy: process.env.LABELLED_BY === undefined ? undefined : process.env.LABELLED_BY,
    owner: process.env.OWNER,
  });
  console.log(report(changes, result));
  process.exit(result.ok ? 0 : 1);
}
