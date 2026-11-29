#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const SLASH_LANGUAGES = /\.(go|ts|tsx|js|jsx|mjs|cjs|css)$/;
const HASH_LANGUAGES = /\.(py|sh|bash|ya?ml|toml)$|(^|\/)(Makefile|Dockerfile)$/;
const ALLOWED_SLASH = [
  /^\/\/go:/,
  /^\/\/\s*\+build\b/,
  /^\/\/\s*nolint\b/,
  /^\/\/\s*Code generated .* DO NOT EDIT\.$/,
  /^\/\/\s*eslint-(disable|enable)/,
  /^\/\*\s*eslint-(disable|enable)/,
  /^\{?\/\*\s*eslint-(disable|enable)/,
  /^\/\/\s*@ts-(expect-error|ignore|nocheck)/,
  /^\/\/\s*@vitest-environment\b/,
  /^\/\/\s*SPDX-License-Identifier:/,
  /^\/\*\s*SPDX-License-Identifier:/,
  /^\/\/\/\s*<reference /,
  /^\/\*\s*@vite-ignore\s*\*\//,
];
const ALLOWED_HASH = [/^#!/, /^#\s*noqa\b/, /^#\s*type:\s*ignore/, /^#\s*pragma\b/, /^#\s*SPDX-License-Identifier:/, /^#\s*shellcheck\s/, /^#\s*syntax=/];

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 28 });

function withoutStrings(line, quotes) {
  let out = '';
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === '\\') { i++; continue; }
      if (c === quote) quote = null;
      out += ' ';
      continue;
    }
    if (quotes.includes(c)) { quote = c; out += ' '; continue; }
    out += c;
  }
  return out;
}

function commentIn(file, line) {
  if (SLASH_LANGUAGES.test(file)) {
    const code = withoutStrings(line, file.endsWith('.css') ? `'"` : `'"\``);
    const at = [...code.matchAll(/\/[\/*]/g)].map(m => m.index).filter(i => code[i - 1] !== '\\' && !/[a-z]:$/i.test(code.slice(Math.max(0, i - 6), i)));
    if (!at.length) return null;
    const start = Math.min(...at);
    const text = line.slice(start).trim();
    const braced = line.slice(Math.max(0, start - 1)).trim();
    return ALLOWED_SLASH.some(r => r.test(text) || r.test(braced)) ? null : text;
  }
  if (HASH_LANGUAGES.test(file)) {
    const code = withoutStrings(line, `'"`);
    const at = code.search(/(^|\s)#/);
    if (at < 0) return null;
    const text = line.slice(at).trim();
    return ALLOWED_HASH.some(r => r.test(text)) ? null : text;
  }
  return null;
}

function addedLines(base) {
  const added = [];
  const diff = git('diff', '-U0', '--no-color', '--diff-filter=AM', base, '--');
  let file = null;
  let next = 0;
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ ')) { file = line.startsWith('+++ b/') ? line.slice(6) : null; continue; }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) { next = Number(hunk[1]); continue; }
    if (file && line.startsWith('+')) { added.push({ file, number: next, text: line.slice(1) }); next++; }
  }
  for (const file of git('ls-files', '--others', '--exclude-standard').split('\n').filter(Boolean)) {
    let text;
    try { text = readFileSync(file, 'utf8'); } catch { continue; }
    text.split('\n').forEach((line, i) => added.push({ file, number: i + 1, text: line }));
  }
  return added;
}

const target = process.env.BASE_REF || process.argv[2] || 'origin/main';
const base = git('merge-base', target, 'HEAD').trim();
const exempt = (process.env.COMMENT_CHECK_EXEMPT || '').split(',').filter(Boolean);
const found = addedLines(base)
  .filter(l => !exempt.some(prefix => l.file.startsWith(prefix)))
  .map(l => ({ ...l, comment: commentIn(l.file, l.text) }))
  .filter(l => l.comment !== null);
for (const l of found) console.log(`${l.file}:${l.number}: ${l.comment}`);
if (found.length) {
  console.log(`${found.length} added comment line(s) against ${target} (${base.slice(0, 7)}): intent belongs in names, types and tests`);
  process.exit(1);
}
console.log(`no added comments against ${target} (${base.slice(0, 7)})`);
