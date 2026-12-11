#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

export const PROMPT_VERSION_INPUTS = ['llm/prompts.py', 'llm/parsing.py', 'llm/decide.py', 'llm/providers/openrouter.py'];

const GO = /\.go$/;
const SCRIPT = /\.(ts|tsx|js|jsx|mjs|cjs)$/;
const PYTHON = /\.py$/;
const CSS = /\.css$/;
const SQL = /\.sql$/;
const SHELL = /\.(sh|bash)$/;
const HASH_LINES = /\.(ya?ml)$|(^|\/)(Makefile|Dockerfile|\.env\.example|\.dockerignore)$/;
const IGNORED_PATHS = /(^|\/)(node_modules|vendor)\//;

export const ALLOWED = {
  go: [/^\/\/go:[a-z]+\b/, /^\/\/ \+build\b/],
  script: [
    /^\/\/ eslint-(disable|enable)(-next-line|-line)?( (?!.* -- )[@\w/,\- ]+)?$/,
    /^\/\* eslint-(disable|enable)(-next-line|-line)?( (?!.* -- )[@\w/,\- ]+)? \*\/$/,
    /^\/\/ @ts-(expect-error|ignore)$/,
    /^\/\/\/ <reference (types|path|lib)="[^"]+" \/>$/,
    /^\/\* webpack[A-Z]\w*: [^*]+ \*\/$/,
    /^\/\* [@#]__PURE__ \*\/$/,
    /^\/\* @vite-ignore \*\/$/,
  ],
  python: [/^#!/, /^# noqa(: [A-Z0-9, ]+)?$/, /^# type: ignore(\[[\w, -]+\])?$/, /^# pragma: [\w ]+$/, /^# -\*- coding: [\w-]+ -\*-$/],
  css: [],
  sql: [],
  hash: [/^#!/],
};
const GENERATED_HEADER = /^\/\/ Code generated .* DO NOT EDIT\.$/;

export function languageOf(path) {
  if (IGNORED_PATHS.test(path)) return null;
  if (GO.test(path)) return 'go';
  if (SCRIPT.test(path)) return 'script';
  if (PYTHON.test(path)) return 'python';
  if (CSS.test(path)) return 'css';
  if (SQL.test(path)) return 'sql';
  if (SHELL.test(path)) return 'shell';
  if (HASH_LINES.test(path)) return 'hash';
  return null;
}

const lineAt = (text, offset) => text.slice(0, offset).split('\n').length;

function quoted(text, i, quote, escapes = true) {
  for (let j = i + 1; j < text.length; j++) {
    if (escapes && text[j] === '\\') { j++; continue; }
    if (text[j] === quote) return j + 1;
    if (quote !== '`' && text[j] === '\n') return j;
  }
  return text.length;
}

function cLike(text, { strings, lineComment = '//' }) {
  const found = [];
  for (let i = 0; i < text.length;) {
    const c = text[i];
    if (text.startsWith(lineComment, i)) {
      const end = text.indexOf('\n', i);
      const stop = end < 0 ? text.length : end;
      found.push({ at: i, text: text.slice(i, stop) });
      i = stop;
    } else if (text.startsWith('/*', i)) {
      const end = text.indexOf('*/', i + 2);
      const stop = end < 0 ? text.length : end + 2;
      found.push({ at: i, text: text.slice(i, stop) });
      i = stop;
    } else if (strings[c] !== undefined) {
      i = c === "'" && lineComment === '--' ? sqlQuoted(text, i) : quoted(text, i, c, strings[c]);
    } else i++;
  }
  return found;
}

function sqlQuoted(text, i) {
  for (let j = i + 1; j < text.length; j++) {
    if (text[j] === "'") {
      if (text[j + 1] === "'") { j++; continue; }
      return j + 1;
    }
  }
  return text.length;
}

function goComments(text) {
  return cLike(text, { strings: { '"': true, "'": true, '`': false } });
}

function cssComments(text) {
  return cLike(text, { strings: { '"': true, "'": true }, lineComment: '\u0000' });
}

function sqlComments(text) {
  return cLike(text, { strings: { "'": false, '"': false }, lineComment: '--' });
}

let typescript;
function loadTypeScript() {
  typescript ??= createRequire(join(ROOT, 'web', 'package.json'))('typescript');
  return typescript;
}

function scriptComments(text, path) {
  const ts = loadTypeScript();
  const kind = path.endsWith('.tsx') ? ts.ScriptKind.TSX : path.endsWith('.jsx') ? ts.ScriptKind.JSX : path.endsWith('.ts') ? ts.ScriptKind.TS : ts.ScriptKind.JS;
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, kind);
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, false, ts.LanguageVariant.Standard);
  const found = [];
  const seen = new Set();
  const trivia = (from, to) => {
    scanner.setText(text, from, to - from);
    for (let k = scanner.scan(); k !== ts.SyntaxKind.EndOfFileToken; k = scanner.scan()) {
      if (k !== ts.SyntaxKind.SingleLineCommentTrivia && k !== ts.SyntaxKind.MultiLineCommentTrivia) continue;
      const at = scanner.getTokenStart();
      if (seen.has(at)) continue;
      seen.add(at);
      found.push({ at, text: text.slice(at, scanner.getTokenEnd()) });
    }
  };
  const visit = node => {
    if (node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode) return;
    if (node.kind === ts.SyntaxKind.JsxText) return;
    const children = node.getChildren(file);
    if (children.length === 0) {
      trivia(node.pos, node.kind === ts.SyntaxKind.EndOfFileToken ? node.end : node.getStart(file));
      return;
    }
    children.forEach(visit);
  };
  visit(file);
  return found.sort((a, b) => a.at - b.at);
}

const PY_PREFIX = /^[rRbBuUfF]{1,2}(?=["'])/;

function pythonComments(text) {
  const found = [];
  let depth = 0;
  let lineHasCode = false;
  let lastSignificant = null;
  let previousLineEnd = null;
  let prefixAt = -1;
  for (let i = 0; i < text.length;) {
    const c = text[i];
    if (c === '#') {
      const end = text.indexOf('\n', i);
      const stop = end < 0 ? text.length : end;
      found.push({ at: i, text: text.slice(i, stop) });
      i = stop;
    } else if (c === '"' || c === "'") {
      const begin = prefixAt >= 0 ? prefixAt : i;
      prefixAt = -1;
      const triple = text.startsWith(c.repeat(3), i);
      const quote = triple ? c.repeat(3) : c;
      let j = i + quote.length;
      while (j < text.length && !text.startsWith(quote, j)) {
        if (text[j] === '\\') j++;
        else if (!triple && text[j] === '\n') break;
        j++;
      }
      const stop = Math.min(text.length, j + quote.length);
      const lineEnd = text.indexOf('\n', stop);
      const after = text.slice(stop, lineEnd < 0 ? text.length : lineEnd).replace(/#.*$/, '');
      if (depth === 0 && !lineHasCode && /^\s*$/.test(after) && (previousLineEnd === null || previousLineEnd === ':')) {
        found.push({ at: begin, text: text.slice(begin, stop), docstring: true });
      }
      lineHasCode = true;
      lastSignificant = c;
      i = stop;
    } else if (c === '\n') {
      if (depth === 0 && lineHasCode && lastSignificant !== '\\') {
        previousLineEnd = lastSignificant;
        lineHasCode = false;
      }
      i++;
    } else if (c === ' ' || c === '\t' || c === '\r') {
      i++;
    } else {
      const prefix = PY_PREFIX.exec(text.slice(i, i + 3));
      if (prefix && !/\w/.test(text[i - 1] ?? '')) {
        prefixAt = i;
        i += prefix[0].length;
        continue;
      }
      if ('([{'.includes(c)) depth++;
      if (')]}'.includes(c)) depth = Math.max(0, depth - 1);
      lineHasCode = true;
      lastSignificant = c;
      i++;
    }
  }
  return found;
}

const OPENS_SCALAR = /[\s:[,(=]/;

function hashComments(text, { multilineQuotes }) {
  const found = [];
  let quote = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === '\\' && quote === '"') { i++; continue; }
      if (c === quote || (c === '\n' && !multilineQuotes)) quote = null;
      continue;
    }
    const prev = i === 0 ? '\n' : text[i - 1];
    if ((c === '"' || c === "'") && prev !== '\\' && (multilineQuotes || OPENS_SCALAR.test(prev))) { quote = c; continue; }
    if (c === '#' && /\s/.test(prev)) {
      const end = text.indexOf('\n', i);
      const stop = end < 0 ? text.length : end;
      found.push({ at: i, text: text.slice(i, stop) });
      i = stop - 1;
    }
  }
  return found;
}

export function commentsIn(path, text) {
  const language = languageOf(path);
  const raw =
    language === 'go' ? goComments(text) :
    language === 'script' ? scriptComments(text, path) :
    language === 'python' ? pythonComments(text) :
    language === 'css' ? cssComments(text) :
    language === 'sql' ? sqlComments(text) :
    language === 'shell' ? hashComments(text, { multilineQuotes: true }) :
    language === 'hash' ? hashComments(text, { multilineQuotes: false }) : [];
  return raw.map(c => ({ line: lineAt(text, c.at), text: c.text, docstring: !!c.docstring }));
}

export function allowedComment(path, comment) {
  const language = languageOf(path);
  if (comment.docstring) return false;
  const first = comment.text.trim();
  if (comment.line === 1 && (language === 'go' || language === 'script') && GENERATED_HEADER.test(first)) return true;
  if (comment.line === 1 && (language === 'shell' || language === 'script' || language === 'python') && first.startsWith('#!')) return true;
  const rules = language === 'shell' ? ALLOWED.hash : ALLOWED[language] ?? [];
  return rules.some(r => r.test(first));
}

function* commentsOf(files, read) {
  for (const path of files) {
    if (!languageOf(path) || PROMPT_VERSION_INPUTS.includes(path)) continue;
    const text = read(path);
    if (text === null) continue;
    for (const comment of commentsIn(path, text)) yield { path, comment, allowed: allowedComment(path, comment) };
  }
}

export function findComments(files, read) {
  const found = [];
  for (const { path, comment, allowed } of commentsOf(files, read)) {
    if (!allowed) found.push({ path, line: comment.line, text: comment.text.split('\n')[0] });
  }
  return found;
}

export const MARKDOWN_FILES = ['.github/pull_request_template.md', 'AGENTS.md', 'README.md', 'dataset/README.md', 'engine/README.md', 'llm/README.md', 'web/README.md'];

export function markdownProblems(files) {
  const tracked = files.filter(path => /\.md$/i.test(path));
  return [
    ...tracked.filter(path => !MARKDOWN_FILES.includes(path)).map(path => `${path}: new Markdown file; put the text in code, a test or an existing README`),
    ...MARKDOWN_FILES.filter(path => !tracked.includes(path)).map(path => `${path} is no longer tracked; remove it from the Markdown list in scripts/no-new-comments.mjs`),
  ];
}

export const SUPPRESSIONS = {
  'eslint-disable': { ceiling: 14, pattern: /^(\/\/|\/\*) eslint-disable\b/, fix: 'fix the code the rule flags instead of disabling the rule' },
  '@ts-ignore': { ceiling: 0, pattern: /^\/\/ @ts-ignore$/, fix: 'fix the type error instead of ignoring it' },
  '@ts-expect-error': { ceiling: 0, pattern: /^\/\/ @ts-expect-error$/, fix: 'fix the type error instead of expecting it' },
  noqa: { ceiling: 1, pattern: /^# noqa\b/, fix: 'fix the code the linter flags instead of silencing it with noqa' },
  'type: ignore': { ceiling: 0, pattern: /^# type: ignore\b/, fix: 'fix the type error instead of ignoring it' },
};

export function findSuppressions(files, read) {
  const found = Object.fromEntries(Object.keys(SUPPRESSIONS).map(kind => [kind, []]));
  for (const { path, comment, allowed } of commentsOf(files, read)) {
    const kind = allowed && Object.keys(SUPPRESSIONS).find(k => SUPPRESSIONS[k].pattern.test(comment.text.trim()));
    if (kind) found[kind].push(`${path}:${comment.line}`);
  }
  return found;
}

export function ceilingProblems(found) {
  return Object.entries(found)
    .filter(([kind, at]) => at.length > SUPPRESSIONS[kind].ceiling)
    .map(([kind, at]) => `${kind}: ${at.length} found, ceiling ${SUPPRESSIONS[kind].ceiling}; ${SUPPRESSIONS[kind].fix}\n  ${at.join('\n  ')}`);
}

function trackedFiles() {
  return execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28 }).split('\0').filter(Boolean);
}

function readTracked(path) {
  try { return readFileSync(join(ROOT, path), 'utf8'); } catch { return null; }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const files = trackedFiles();
  const found = findComments(files, readTracked);
  const suppressions = findSuppressions(files, readTracked);
  const problems = [
    ...found.map(f => `${f.path}:${f.line}: ${f.text}`),
    ...(found.length ? [`${found.length} comment(s) in tracked source: intent belongs in names, types and tests`] : []),
    ...markdownProblems(files),
    ...ceilingProblems(suppressions),
  ];
  for (const problem of problems) console.log(problem);
  if (problems.length) process.exit(1);
  console.log(`no comments in ${files.filter(languageOf).length} tracked source files; ${MARKDOWN_FILES.length} Markdown files as listed`);
  for (const [kind, at] of Object.entries(suppressions)) console.log(`${kind}: ${at.length} of ceiling ${SUPPRESSIONS[kind].ceiling}`);
}
