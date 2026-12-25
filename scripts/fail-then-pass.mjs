#!/usr/bin/env node
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const RUN_BY = {
  go: /^engine\/(?!(.*\/)?(testdata|vendor|[._][^/]*)\/)(.*\/)?[^/._][^/]*_test\.go$/,
  pytest: /^(llm\/(?!(.*\/)?(\.[^/]*|build|dist|node_modules|venv)\/)|dataset\/tests\/)(.*\/)?(test_[^/]*|[^/]*_test)\.py$/,
  vitest: /^web\/src\/(.*\/)?[^/]*\.test\.ts$/,
  playwright: /^web\/tests\/(.*\/)?[^/]*\.(spec|test)\.[cm]?[jt]sx?$/,
  node: /^scripts\/[^/.][^/]*\.test\.mjs$/,
};
const NAMED_LIKE_A_TEST = /(_test\.(go|py)|(^|\/)test_[^/]*\.py|\.(test|spec)\.[cm]?[jt]sx?)$/;
const ONLY_TESTS_USE = /(^|\/)(testdata|fixtures)\/|^(llm|dataset|web)\/tests\/|(^|\/)conftest\.py$|^web\/playwright\.config\.ts$/;
const CODE = /\.(go|py|[cm]?[jt]sx?|css|sql|sh)$/;
const PRODUCT_DATA = /^(engine|llm|dataset|web|scripts|supabase)\/(?!.*\.md$)/;

const runnerOf = path => Object.keys(RUN_BY).find(runner => RUN_BY[runner].test(path));
const isTestSide = path => NAMED_LIKE_A_TEST.test(path) || ONLY_TESTS_USE.test(path);
const isCode = path => CODE.test(path) && !isTestSide(path);

export function sortChanges(nameStatusZ) {
  const sorted = { judged: [], deletedTests: [], unjudged: [], restore: [], remove: [], code: [] };
  const fields = nameStatusZ.split('\0').slice(0, -1);
  while (fields.length) {
    const status = fields.shift();
    const before = status === 'A' ? null : fields.shift();
    const after = status === 'D' ? null : status.startsWith('R') || status === 'A' ? fields.shift() : before;
    const moved = before !== after;
    if (after && runnerOf(after)) {
      if (status !== 'R100' || runnerOf(before) !== runnerOf(after)) sorted.judged.push(after);
    }
    if (before && moved && runnerOf(before) && !(after && runnerOf(after))) sorted.deletedTests.push(before);
    const path = after ?? before;
    if (CODE.test(path) && isTestSide(path) && !runnerOf(path)) sorted.unjudged.push(path);
    if (before && !isTestSide(before)) sorted.restore.push(before);
    if (after && moved && isCode(after)) sorted.remove.push(after);
  }
  sorted.code = [...new Set([...sorted.restore, ...sorted.remove])].filter(isCode);
  sorted.hasOldCode = sorted.code.length > 0 || sorted.restore.some(path => PRODUCT_DATA.test(path));
  return sorted;
}

const HIDING_STARTS = /```|~~~|<[!?]|<(pre|script|style|textarea)\b/i;
const LINE = /^(No new test: *\S.*|No behaviour change|Passes on the old code: *\S.*)$/;

export function linesOf(text) {
  const lines = (text ?? '').split(/\r\n|\r|\n/).map(line => line.trimEnd());
  const hidden = lines.findIndex(line => HIDING_STARTS.test(line));
  return lines.slice(0, hidden < 0 ? lines.length : hidden).filter(line => LINE.test(line));
}

const allows = (lines, file) => lines.some(line => line.startsWith(`Passes on the old code: ${file}: `));

export function goTestNames(source) {
  return [...source.matchAll(/^func ((?:Test|Fuzz|Example)(?!\p{Ll})[\p{L}\p{N}_]*)\s*\(/gmu)].map(m => m[1]).filter(name => name !== 'TestMain');
}

const GO_ERROR = /^(\S.*?\.go):\d+(?::\d+)?: (?:.*(?:redeclared in this block\n\s+|already declared at )(.+?\.go):\d+)?/gm;

export const READ = {
  go({ output, file, tree }) {
    const events = output.split('\n').filter(line => line.startsWith('{')).map(line => JSON.parse(line));
    const count = action => events.filter(e => e.Test && e.Action === action).length;
    const written = events.map(e => e.Output ?? '').join('');
    const built = events.filter(e => e.Action === 'build-output').map(e => e.Output).join('');
    const inTree = path => path && relative(tree, resolve(tree, 'engine', path));
    const emptied = [...built.matchAll(/: no non-test Go files in (.+)$/gm)].flatMap(([, folder]) =>
      readdirSync(folder).filter(name => name.endsWith('_test.go')).map(name => inTree(join(folder, name))));
    const cycle = /import cycle not allowed in test/.test(built) && / from (.+_test\.go)$/m.exec(built);
    const errorsIn = [...built.matchAll(GO_ERROR)].map(m => [inTree(m[1]), inTree(m[2])])
      .map(places => places.find(p => p && p !== file && isTestSide(p)) ?? places.find(p => p === file)).filter(Boolean);
    const startFailed = !built && !count('run') && events.some(e => e.Action === 'fail') && /^panic: /m.test(written);
    const [passed, skipped] = [count('pass'), count('skip')];
    return { passed, failed: count('run') - passed - skipped, skipped, errorsIn: startFailed ? [file] : [...errorsIn, ...emptied, ...(cycle ? [`${dirname(file)}/${cycle[1]}`] : [])], written };
  },
  pytest({ output, code, file }) {
    const totals = output.trimEnd().split('\n').findLast(line => / in \d+\.\d+s/.test(line)) ?? '';
    const count = word => Number(new RegExp(`(\\d+) ${word}`).exec(totals)?.[1] ?? 0);
    const part = file.split('/')[0];
    const places = [...output.matchAll(/^(tests\/.*?\.py|[^/\s]+\.py):\d+: in /gm)].map(m => `${part}/${m[1]}`).filter(isTestSide);
    const broken = count('error') > 0 || /^ImportError while loading conftest /m.test(output);
    return { passed: count('passed'), failed: count('failed'), skipped: count('skipped'), errorsIn: broken ? [places.at(-1) ?? file] : [], nothingRan: code === 5 };
  },
  vitest({ report, file, tree }) {
    const result = report && JSON.parse(report).testResults.find(r => r.name === join(tree, file));
    if (!result) return { passed: 0, failed: 0, skipped: 0, errorsIn: [] };
    const count = status => result.assertionResults.filter(a => a.status === status).length;
    const total = result.assertionResults.length;
    return { passed: count('passed'), failed: count('failed'), skipped: total - count('passed') - count('failed'), errorsIn: result.status === 'failed' && !total ? [file] : [] };
  },
  playwright({ report, output, file }) {
    const configBroke = !report && /^( +at |- ).*\/web\/(tests\/|playwright\.config\.ts)/m.test(output);
    const { stats, errors } = report ? JSON.parse(report) : { stats: {}, errors: [] };
    return {
      passed: stats.expected ?? 0, failed: stats.unexpected ?? 0, skipped: stats.skipped ?? 0,
      errorsIn: configBroke || errors.some(e => e.location) ? [file] : [],
      nothingRan: errors.some(e => /config\.webServer/.test(e.message)),
    };
  },
  node({ output, code, file }) {
    const count = word => Number(new RegExp(`^# ${word} (\\d+)$`, 'm').exec(output)?.[1] ?? 0);
    const crashed = code === 1 && !/^# tests /m.test(output) && /^Node\.js v/m.test(output);
    return { passed: count('pass'), failed: count('fail') + count('cancelled'), skipped: count('skipped') + count('todo'), errorsIn: crashed ? [file] : [] };
  },
};

export function verdictOf({ passed, failed, errorsIn, nothingRan }, { code, cutOff }) {
  if (cutOff) return 'error';
  if (failed) return 'fails';
  if (errorsIn.length) return 'does not compile';
  if (nothingRan) return 'not checked';
  if (code !== 0) return 'error';
  return passed ? 'passes' : 'not checked';
}

const MEANING = {
  fails: 'fails',
  'does not compile': 'does not compile: read what it asserts',
  passes: 'PASSES',
  'not checked': 'not checked, no proof: none of its tests ran',
  error: 'ERROR OF THE CHECK: the run broke off or gave no result',
};

const firstOf = files => files.slice(0, 3).join(', ') + (files.length > 3 ? ` and ${files.length - 3} more` : '');

export function problemsOf({ results, lines, code }) {
  const problems = results.filter(r => r.verdict === 'error').map(r => `${r.file} could not be judged; the log of this job shows why`);
  for (const { file } of results.filter(r => r.verdict === 'passes' && !allows(lines, r.file))) {
    problems.push(`${file} passes on the old code, so it proves nothing about this change. Make it fail there, or write "Passes on the old code: ${file}: reason"`);
  }
  if (code.length && results.every(r => r.verdict === 'not checked') && !lines.some(line => line.startsWith('No '))) {
    problems.push(`product code changes (${firstOf(code)}) and no test proves it. Add one, or write "No new test: reason" or "No behaviour change"`);
  }
  return problems;
}

const plain = text => text.replace(/[&<>|`*[\]\\~@\p{C}]/gu, c => `&#${c.codePointAt(0)};`);

export function summaryOf({ base, head, changes, results, lines, problems }) {
  const list = (title, items) => items.length ? [title, '', ...items.map(item => `- ${plain(item)}`), ''] : [];
  const row = r => `| ${plain(r.file)} | ${MEANING[r.verdict]}${r.without.length ? `; run without ${plain(firstOf(r.without))}` : ''} | ${r.passed} / ${r.failed} / ${r.skipped} | ${r.seconds} |`;
  return [
    '## New tests on the old code', '',
    `Old code: merge base ${base}. Tests: ${head}.`, '',
    ...(changes.hasOldCode ? [] : ['No product file changes, so there is no old code to run tests on.', '']),
    ...(results.length ? ['| Test file | On the old code | Passed / failed / skipped | Seconds |', '|---|---|---|---|', ...results.map(row), ''] : []),
    ...list('Lines in the pull request text, for the reviewer to judge:', lines),
    ...list('Deleted test files:', changes.deletedTests),
    ...list('Changed code that is neither product nor a judged test:', changes.unjudged),
    ...list('Problems:', problems),
    ...(problems.length ? ['A line in the pull request text counts only when it stands alone, above the first code block or HTML comment.', ''] : []),
    `Result: ${problems.length ? 'FAIL' : 'PASS'}`,
  ].join('\n');
}

const git = (cwd, ...args) => execFileSync('git', ['--literal-pathspecs', ...args], { cwd, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] });

function oldText(repo, base, file) {
  try { return execFileSync('git', ['show', `${base}:${file}`], { cwd: repo, maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return null; }
}

const LIMIT_SECONDS = Number(process.env.RUN_LIMIT_SECONDS || 600);

let running = null;

function killRunning() {
  const processes = execFileSync('ps', ['-Ao', 'pid=,ppid='], { encoding: 'utf8' }).trim().split('\n').map(line => line.trim().split(/\s+/).map(Number));
  const family = [running.pid];
  for (const parent of family) family.push(...processes.filter(p => p[1] === parent).map(p => p[0]));
  for (const pid of [-running.pid, ...family]) try { process.kill(pid, 'SIGKILL'); } catch { continue; }
}

function run(cwd, [command, ...args], env = {}) {
  return new Promise(done => {
    const started = Date.now();
    const child = spawn(command, args, { cwd, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, NODE_TEST_CONTEXT: undefined, ...env } });
    running = child;
    const chunks = [];
    let cutOff = false;
    const timer = setTimeout(() => { cutOff = true; killRunning(); }, LIMIT_SECONDS * 1000);
    child.stdout.on('data', chunk => chunks.push(chunk));
    child.stderr.on('data', chunk => chunks.push(chunk));
    child.on('error', error => chunks.push(Buffer.from(String(error))));
    child.on('close', code => {
      clearTimeout(timer);
      running = null;
      done({ code, cutOff, output: Buffer.concat(chunks).toString('utf8'), seconds: Math.round((Date.now() - started) / 1000) });
    });
  });
}

function oldGo(tree) {
  const version = /^toolchain (\S+)/m.exec(readFileSync(join(tree, 'engine', 'go.mod'), 'utf8'))?.[1];
  return version ? { GOTOOLCHAIN: version } : {};
}

const BUILD_SITE = { NEXT_DIST_DIR: '.next-e2e', NEXT_PUBLIC_API_URL: 'http://localhost:8190', NEXT_TELEMETRY_DISABLED: '1' };

async function prepare(tree, runners) {
  const steps = [];
  const web = join(tree, 'web');
  if (runners.has('go')) steps.push([join(tree, 'engine'), ['go', 'mod', 'download'], oldGo(tree)]);
  if (['vitest', 'playwright', 'node'].some(r => runners.has(r)) && existsSync(join(web, 'package-lock.json'))) steps.push([web, ['npm', 'ci']]);
  if (runners.has('playwright')) {
    if (process.env.CI) steps.push([web, ['npx', 'playwright', 'install', '--with-deps', 'chromium']]);
    steps.push([web, ['npx', 'next', 'build'], BUILD_SITE]);
  }
  for (const [cwd, command, env] of steps) {
    const { code, output, seconds } = await run(cwd, command, env);
    console.log(`${command.join(' ')}: exit ${code}, ${seconds}s`);
    if (code !== 0) throw new Error(`${command.join(' ')} failed on the old code\n${output.slice(-4000)}`);
  }
}

export function commandFor(runner, tree, file, report) {
  const [part] = file.split('/');
  const cwd = runner === 'node' ? tree : join(tree, part);
  const own = relative(cwd, join(tree, file));
  switch (runner) {
    case 'go': {
      const names = goTestNames(readFileSync(join(tree, file), 'utf8'));
      return names.length ? [cwd, ['go', 'test', '-json', '-vet=off', '-count=1', '-timeout=0', '-run', `^(${names.join('|')})$`, `./${dirname(own)}`], oldGo(tree)] : null;
    }
    case 'pytest':
      return [cwd, ['uv', 'run', '--quiet', '--python', '3.11', '--no-project', '--with-requirements', 'requirements-dev.txt', 'pytest', '-q', '-p', 'no:cacheprovider', '-m', 'not network', own], { CI: undefined }];
    case 'vitest':
      return [cwd, ['npx', 'vitest', 'run', '--reporter=default', '--reporter=json', `--outputFile.json=${report}`, own]];
    case 'playwright':
      return [cwd, ['npx', 'playwright', 'test', '--reporter=list,json', `${join(tree, file).replace(/[^\w/-]/gu, '\\$&')}$`], { ...oldGo(tree), PLAYWRIGHT_JSON_OUTPUT_NAME: report }];
    default:
      return [cwd, ['node', '--test-reporter=tap', file]];
  }
}

async function judge({ repo, base, tree, file, report }) {
  const runner = runnerOf(file);
  const without = new Set();
  let seconds = 0;
  for (;;) {
    rmSync(report, { force: true });
    const command = commandFor(runner, tree, file, report);
    if (!command) return { file, verdict: 'not checked', passed: 0, failed: 0, skipped: 0, seconds, without: [] };
    const ran = await run(...command);
    seconds += ran.seconds;
    const seen = READ[runner]({ ...ran, file, tree, report: existsSync(report) ? readFileSync(report, 'utf8') : null });
    const verdict = verdictOf(seen, ran);
    const others = seen.errorsIn.includes(file) ? [] : [...new Set(seen.errorsIn)];
    console.log(`\n--- ${file}: ${verdict}${ran.cutOff ? ` (cut off after ${LIMIT_SECONDS}s)` : ''}\n${(seen.written || ran.output).split('\n').slice(-40).join('\n')}`);
    if (verdict !== 'does not compile' || !others.length) {
      if (without.size) git(tree, 'checkout', 'HEAD', '--', ...without);
      return { file, verdict, passed: seen.passed, failed: seen.failed, skipped: seen.skipped, seconds, without: [...without] };
    }
    for (const other of others) {
      const old = oldText(repo, base, other);
      if (old && !without.has(other) && !old.equals(readFileSync(join(tree, other)))) writeFileSync(join(tree, other), old);
      else rmSync(join(tree, other));
      without.add(other);
    }
  }
}

async function runOnOldCode({ repo, base, head, changes }) {
  const folder = realpathSync(mkdtempSync(join(process.env.RUNNER_TEMP || tmpdir(), 'fail-then-pass-')));
  const tree = join(folder, 'tree');
  const clear = () => {
    rmSync(folder, { recursive: true, force: true, maxRetries: 20 });
    git(repo, 'worktree', 'remove', '--force', tree);
  };
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, (name, number) => {
    if (running) killRunning();
    clear();
    process.exit(128 + number);
  });
  try {
    git(repo, 'worktree', 'add', '--detach', tree, base);
    await prepare(tree, new Set(changes.judged.map(runnerOf)));
    git(tree, 'checkout', '--force', '--detach', head);
    for (const path of changes.remove) rmSync(join(tree, path));
    if (changes.restore.length) git(tree, 'restore', `--source=${base}`, '--worktree', '--', ...changes.restore);
    const results = [];
    for (const file of changes.judged) results.push(await judge({ repo, base, tree, file, report: join(folder, 'report.json') }));
    return results;
  } finally {
    clear();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const repo = git(process.cwd(), 'rev-parse', '--show-toplevel').trim();
  const head = git(repo, 'rev-parse', process.env.HEAD_SHA || 'HEAD').trim();
  const base = git(repo, 'merge-base', process.env.BASE_SHA, head).trim();
  const changes = sortChanges(git(repo, 'diff', '--name-status', '-z', '-M', base, head));
  const lines = linesOf(process.env.PR_TEXT);
  const results = changes.hasOldCode && changes.judged.length ? await runOnOldCode({ repo, base, head, changes }) : [];
  const problems = problemsOf({ results, lines, code: changes.code });
  const summary = summaryOf({ base, head, changes, results, lines, problems });
  console.log(`\n${summary}`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary}\n`);
  process.exitCode = problems.length ? 1 : 0;
}
