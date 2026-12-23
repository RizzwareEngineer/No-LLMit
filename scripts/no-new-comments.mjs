#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

export const PROMPT_VERSION_INPUTS = ['llm/prompts.py', 'llm/parsing.py', 'llm/decide.py', 'llm/providers/openrouter.py'];

const LANGUAGES = [
  [/(^|\/)(node_modules|vendor)\//, null],
  [/\.go$/, 'go'],
  [/\.([cm]?[jt]s|[jt]sx)$/, 'script'],
  [/\.json$/, 'json'],
  [/\.py$/, 'python'],
  [/\.css$/, 'css'],
  [/\.sql$/, 'sql'],
  [/\.(sh|bash)$/, 'shell'],
  [/\.(toml|conf)$/, 'toml'],
  [/\.ini$/, 'ini'],
  [/(^|\/)go\.mod$/, 'gomod'],
  [/(^|\/)(\.gitignore|\.dockerignore|requirements[^/]*\.txt)$/, 'lines'],
  [/\.ya?ml$|(^|\/)(Makefile|\.env\.example|([^/]+\.)?Dockerfile([.-][^/]*)?)$/, 'hash'],
  [/\.(md|png|svg|ico|jsonl|jsonl\.gz|excalidraw)$|(^|\/)(go\.sum|LICENSE(-\w+\.txt)?|saved_prompts\/[^/]+\.txt)$/i, null],
];

export const ALLOWED = {
  go: [/^\/\/go:[a-z]+\b/, /^\/\/ \+build\b/],
  gomod: [/^\/\/ indirect$/],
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
  hash: [/^#!/],
  shell: [/^#!/],
};
const GENERATED_HEADER = /^\/\/ Code generated .* DO NOT EDIT\.$/;

export const languageOf = path => (LANGUAGES.find(([pattern]) => pattern.test(path)) ?? [null, 'unknown'])[1];

const lineAt = (text, offset) => text.slice(0, offset).split('\n').length;

function parseError(at, reason) {
  return Object.assign(new Error(reason), { at });
}

const GO_TOKENS = /`[^`]*`|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\/\/.*|\/\*[^]*?\*\/|["'`]|\/\*/g;
const TOKENS = {
  go: GO_TOKENS,
  gomod: GO_TOKENS,
  css: /"(?:\\[^]|[^"\\\n])*"|'(?:\\[^]|[^'\\\n])*'|\/\*[^]*?\*\/|["']|\/\*/g,
  sql: /'(?:''|[^'])*'|"[^"]*"|--.*|\/\*[^]*?\*\/|["']|\/\*/g,
  toml: /"""(?:\\[^]|[^\\])*?"{3,5}|'''[^]*?'{3,5}|"(?:\\.|[^"\\\n])*"|'[^'\n]*'|#.*|["']/g,
  hash: /(?<=^|[\s:[,(=])(?:"(?:\\.|[^"\\\n])*"|'[^'\n]*')|(?<=^|\s)#.*/g,
  lines: /(?<=^|\s)#.*/g,
  ini: /(?<=^|\s)#.*|(?<=(?:^|\n)[ \t]*(?:\[[^\]\n]*\][ \t]*)?);.*/g,
};

function tokenComments(text, tokens) {
  const found = [];
  for (const { 0: token, index: at } of text.matchAll(tokens)) {
    if (/^(["'`]|\/\*)$/.test(token)) throw parseError(at, `unclosed ${token}`);
    if (/^(#|;|--|\/[/*])/.test(token)) found.push({ at, text: token });
  }
  return found;
}

const SHELL_IN_QUOTES = /\\[^]|\$\(\(?|\$\{|["`}]/g;
const SHELL_IN_BRACES = /\\[^]|\$'(?:\\[^]|[^'\\])*'|'[^']*'|\$\(\(?|\$\{|["'`}]/g;
const SHELL_CODE = /\\[^]|\$'(?:\\[^]|[^'\\])*'|'[^']*'|<<<|<<-?[ \t]*(?:\\.|'[^']*'|"[^"]*"|[^\s;&|()<>'"\\])+|\$?\(\(?|\$\{|["'`)\n]|(?<=^|[\s;&|()`])#|(?<=(?:^|[;&|()\n`{!]|\b(?:do|then|else|if|elif|while|until))\s*)\b(?:case|esac)(?=[\s;&|)`]|$)/g;
const SHELL_CLOSES = { ')': ['(', '$('], '}': ['${'], esac: ['case'] };

function shellComments(text) {
  const found = [];
  const open = [];
  let hereDocuments = [];
  let wordContinuesAt = -1;
  const skipHereDocument = (from, { at, delimiter, tabs }) => {
    for (let start = from; start < text.length;) {
      const end = text.indexOf('\n', start) < 0 ? text.length : text.indexOf('\n', start);
      const line = text.slice(start, end);
      if ((tabs ? line.replace(/^\t+/, '') : line) === delimiter) return end;
      start = end + 1;
    }
    throw parseError(at, `unclosed <<${delimiter}`);
  };
  for (let i = 0; ;) {
    const inside = open.at(-1)?.token;
    const quoted = open.findLast(o => o.token !== '${')?.token === '"';
    const tokens = quoted ? SHELL_IN_QUOTES : inside === '${' ? SHELL_IN_BRACES : SHELL_CODE;
    tokens.lastIndex = i;
    const match = tokens.exec(text);
    if (!match) break;
    const { 0: token, index: at } = match;
    i = at + token.length;
    if (token === '#') {
      if (at === wordContinuesAt) continue;
      const comment = (open.some(o => o.token === '`') ? /[^\n`]*/y : /.*/y);
      comment.lastIndex = at;
      found.push({ at, text: comment.exec(text)[0] });
      i = comment.lastIndex;
    } else if (token === '\n') {
      for (const hereDocument of hereDocuments) i = skipHereDocument(i, hereDocument) + 1;
      if (hereDocuments.length) i--;
      hereDocuments = [];
    } else if (/^<<-?[^<-]/.test(token)) {
      if (open.some(o => o.arithmetic)) continue;
      const [, dash, word] = /^<<(-?)[ \t]*([^]*)$/.exec(token);
      hereDocuments.push({ at, tabs: dash === '-', delimiter: word.replace(/\\(.)|["']/g, '$1') });
    } else if (token === "'") {
      throw parseError(at, "unclosed '");
    } else if ((token === '"' || token === '`') && inside === token || SHELL_CLOSES[token]?.includes(inside)) {
      open.pop();
      if (token === '`' || inside === '$(') wordContinuesAt = i;
    } else if (/^\$?\(\($/.test(token)) {
      open.push({ at, token: token.slice(0, -1), arithmetic: true }, { at, token: '(' });
    } else if (/^(\$?\(|\$\{|["`]|case)$/.test(token)) {
      open.push({ at, token });
    }
  }
  const unclosed = open[0] ?? hereDocuments[0];
  if (unclosed) throw parseError(unclosed.at, `unclosed ${unclosed.token ?? `<<${unclosed.delimiter}`}`);
  return found;
}

let typescript;
function loadTypeScript() {
  typescript ??= createRequire(join(ROOT, 'web', 'package.json'))('typescript');
  return typescript;
}

function scriptComments(text, path) {
  const ts = loadTypeScript();
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  for (const { start, messageText } of file.parseDiagnostics) throw parseError(start, ts.flattenDiagnosticMessageText(messageText, ' '));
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

const PYTHON_COMMENTS = `
import ast, io, json, sys, tokenize

def comments(text):
    try:
        strings = [n.value for n in ast.walk(ast.parse(text)) if isinstance(n, ast.Expr) and (
            isinstance(n.value, ast.JoinedStr) or isinstance(n.value, ast.Constant) and isinstance(n.value.value, (str, bytes)))]
        found = [(s.lineno, s.col_offset, ast.get_source_segment(text, s)) for s in strings]
        found += [(*t.start, t.string) for t in tokenize.generate_tokens(io.StringIO(text, None).readline) if t.type == tokenize.COMMENT]
        return [{"line": line, "text": source} for line, _, source in sorted(found)]
    except Exception as error:
        return [{"line": getattr(error, "lineno", None) or 1, "text": f"does not parse: {error}"}]

json.dump([comments(text) for text in json.load(sys.stdin.buffer)], sys.stdout)
`;

function pythonComments(texts) {
  if (!texts.length) return [];
  const python = ['run', '--quiet', '--python', '3.11', '--no-project', 'python', '-I', '-c', PYTHON_COMMENTS];
  return JSON.parse(execFileSync('uv', python, { cwd: ROOT, input: JSON.stringify(texts), encoding: 'utf8', maxBuffer: 1 << 28 }));
}

function commentsIn(path, language, text) {
  try {
    const found = language === 'script' || language === 'json' ? scriptComments(text, path) : language === 'shell' ? shellComments(text) : tokenComments(text, TOKENS[language]);
    return found.map(c => ({ line: lineAt(text, c.at), text: c.text }));
  } catch (error) {
    if (error.at === undefined) throw error;
    return [{ line: lineAt(text, error.at), text: `does not parse: ${error.message}` }];
  }
}

function allowedComment(language, comment) {
  const first = comment.text.trim();
  if (comment.line === 1 && (language === 'go' || language === 'script') && GENERATED_HEADER.test(first)) return true;
  if (comment.line === 1 && language === 'script' && first.startsWith('#!')) return true;
  return (ALLOWED[language] ?? []).some(rule => rule.test(first));
}

function commentsOf(files, read) {
  const sources = files.filter(path => languageOf(path) && !PROMPT_VERSION_INPUTS.includes(path)).map(path => {
    const language = languageOf(path);
    if (language === 'unknown') return { path, language, comments: [{ line: 1, text: 'no reader for this file type' }] };
    try {
      return { path, language, text: read(path) };
    } catch (error) {
      return { path, language, comments: [{ line: 1, text: `cannot be read: ${error.message}` }] };
    }
  });
  const python = sources.filter(source => source.language === 'python' && !source.comments);
  pythonComments(python.map(source => source.text)).forEach((comments, i) => { python[i].comments = comments; });
  return sources.flatMap(({ path, language, text, comments }) =>
    (comments ?? commentsIn(path, language, text)).map(comment => ({ path, comment, allowed: allowedComment(language, comment) })));
}

const forbidden = comments => comments.filter(c => !c.allowed).map(({ path, comment }) => ({ path, line: comment.line, text: comment.text.split('\n')[0] }));

export const findComments = (files, read) => forbidden(commentsOf(files, read));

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

function suppressions(comments) {
  const found = Object.fromEntries(Object.keys(SUPPRESSIONS).map(kind => [kind, []]));
  for (const { path, comment, allowed } of comments) {
    const kind = allowed && Object.keys(SUPPRESSIONS).find(k => SUPPRESSIONS[k].pattern.test(comment.text.trim()));
    if (kind) found[kind].push(`${path}:${comment.line}`);
  }
  return found;
}

export const findSuppressions = (files, read) => suppressions(commentsOf(files, read));

export function ceilingProblems(found) {
  return Object.entries(found)
    .filter(([kind, at]) => at.length > SUPPRESSIONS[kind].ceiling)
    .map(([kind, at]) => `${kind}: ${at.length} found, ceiling ${SUPPRESSIONS[kind].ceiling}; ${SUPPRESSIONS[kind].fix}\n  ${at.join('\n  ')}`);
}

function trackedFiles() {
  const list = (...options) => execFileSync('git', ['ls-files', '-z', ...options], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28 }).split('\0').filter(Boolean);
  const deleted = new Set(list('--deleted'));
  return list().filter(path => !deleted.has(path));
}

const readTracked = path => new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(join(ROOT, path)));

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const files = trackedFiles();
  const comments = commentsOf(files, readTracked);
  const found = forbidden(comments);
  const suppressed = suppressions(comments);
  const problems = [
    ...found.map(f => `${f.path}:${f.line}: ${f.text}`),
    ...(found.length ? [`${found.length} comment(s) or unread file(s) in tracked source: intent belongs in names, types and tests`] : []),
    ...markdownProblems(files),
    ...ceilingProblems(suppressed),
  ];
  for (const problem of problems) console.log(problem);
  if (problems.length) process.exit(1);
  console.log(`no comments in ${files.filter(languageOf).length} tracked source files; ${MARKDOWN_FILES.length} Markdown files as listed`);
  for (const [kind, at] of Object.entries(suppressed)) console.log(`${kind}: ${at.length} of ceiling ${SUPPRESSIONS[kind].ceiling}`);
}
