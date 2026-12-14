#!/usr/bin/env node
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, normalize, relative } from 'node:path';
import { pathToFileURL } from 'node:url';

const RUNNERS = {
  go: /^engine\/(.+\/)?[^/]+_test\.go$/,
  pytest: /^(llm|dataset)\/tests\/(.+\/)?test_[^/]*\.py$/,
  vitest: /^web\/src\/(.+\/)?[^/]+\.test\.tsx?$/,
  playwright: /^web\/tests\/(.+\/)?[^/]+\.spec\.ts$/,
  node: /^scripts\/(.+\/)?[^/]+\.test\.mjs$/,
};
const SUPPORT = /^(llm\/tests|dataset\/tests|web\/tests)\/|^engine\/(.+\/)?testdata\//;
const CODE = /^(engine|llm|dataset|web\/src|scripts)\//;

const runnerOf = path => Object.keys(RUNNERS).find(r => RUNNERS[r].test(path)) ?? null;

function* nameStatusEntries(nameStatusZ) {
  const fields = nameStatusZ.split('\0');
  for (let i = 0; i < fields.length && fields[i];) {
    const status = fields[i];
    const pathCount = /^[RC]/.test(status) ? 2 : 1;
    yield { status, paths: fields.slice(i + 1, i + 1 + pathCount) };
    i += 1 + pathCount;
  }
}

export function selectTests(nameStatusZ) {
  const tests = Object.fromEntries(Object.keys(RUNNERS).map(r => [r, []]));
  const support = [];
  const code = [];
  const deleted = [];
  const otherAdded = [];
  for (const { status, paths } of nameStatusEntries(nameStatusZ)) {
    if (status === 'R100') continue;
    const path = paths[paths.length - 1];
    const runner = runnerOf(path);
    const kind = runner ? 'test' : SUPPORT.test(path) ? 'support' : CODE.test(path) && !path.endsWith('.md') ? 'code' : null;
    if (status === 'D') {
      if (kind === 'test') deleted.push(path);
      if (kind !== 'code') continue;
    }
    if (kind === 'test') tests[runner].push(path);
    else if (kind === 'support') support.push(path);
    else if (kind === 'code') code.push(path);
    else if (status !== 'M') otherAdded.push(path);
  }
  return { tests, support, code, deleted, otherAdded };
}

const FENCE = /^ {0,3}(`{3,}|~{3,})/;

function visibleLines(body) {
  const lines = [];
  let fence = null;
  let inComment = false;
  for (let line of body.split('\n')) {
    if (inComment) {
      const end = line.indexOf('-->');
      if (end < 0) continue;
      inComment = false;
      line = line.slice(end + 3);
    } else if (fence) {
      const close = FENCE.exec(line);
      if (close && close[1][0] === fence[0] && close[1].length >= fence.length && !line.slice(close[0].length).trim()) fence = null;
      continue;
    } else {
      const open = FENCE.exec(line);
      if (open) { fence = open[1]; continue; }
    }
    line = line.replace(/<!--[\s\S]*?-->/g, '');
    const open = line.indexOf('<!--');
    if (open >= 0) { inComment = true; line = line.slice(0, open); }
    lines.push(line.replace(/\s+$/, ''));
  }
  return lines;
}

export function readPrText(body) {
  const lines = visibleLines(body ?? '');
  const noNewTest = lines.map(l => /^No new test: (\S.*)$/.exec(l)).find(Boolean)?.[1] ?? null;
  const noBehaviourChange = lines.includes('No behaviour change');
  const passesOnOld = lines.map(l => /^Passes on the old code: (\S+): (\S.*)$/.exec(l)).filter(Boolean).map(m => ({ file: m[1], reason: m[2] }));
  return { noNewTest, noBehaviourChange, passesOnOld };
}

export function decide(selection, text) {
  const problems = [];
  const tests = Object.values(selection.tests).flat();
  if (selection.code.length && !tests.length && text.noNewTest === null && !text.noBehaviourChange) {
    problems.push(`this pull request changes code (${selection.code.join(', ')}) and adds or changes no test file: add one, or a line "No new test: <reason>" or "No behaviour change" in its text`);
  }
  for (const { file } of text.passesOnOld) {
    if (!tests.includes(file)) problems.push(`"Passes on the old code" names ${file}, which is not a test file this pull request adds or changes`);
  }
  return { ok: problems.length === 0, skipBase: text.noBehaviourChange, problems };
}

export function goTestNames(source) {
  return [...source.matchAll(/^func ((?:Test|Fuzz|Example)([\p{L}\p{N}_]*))\s*\(/gmu)]
    .filter(m => m[1] !== 'TestMain' && !/^\p{Ll}/u.test(m[2]))
    .map(m => m[1]);
}

const GO_ERROR_AT = /^(\S[^\n]*?\.go):\d+(?::\d+)?: /gm;

export function helpersToBlame(output, engineDir, judged, helpers) {
  const files = new Set([...output.matchAll(GO_ERROR_AT)].map(m => {
    const name = m[1];
    return isAbsolute(name) ? join('engine', relative(engineDir, name)) : normalize(join('engine', name));
  }));
  if (!files.size || files.has(judged) || [...files].some(f => !helpers.includes(f))) return [];
  return helpers.filter(h => files.has(h));
}

const DOES_NOT_LOAD = /SyntaxError|does not provide an export named|Cannot find module|ERR_MODULE_NOT_FOUND/;

export function verdictOf(runner, code, output) {
  if (runner === 'go') {
    if (/\[(build|setup) failed\]/.test(output)) return 'fails-compile';
    if (code === 0) return /no tests to run/.test(output) ? 'error' : 'passes';
    return 'fails';
  }
  if (runner === 'pytest') {
    if (code === 0) return 'passes';
    if (code === 1) return 'fails';
    if (code === 2 && /errors? during collection/.test(output)) return 'fails-compile';
    return 'error';
  }
  if (runner === 'vitest') {
    if (/No test files found/.test(output)) return 'error';
    if (code === 0) return 'passes';
    return /Tests\s+no tests/.test(output) ? 'fails-compile' : 'fails';
  }
  if (runner === 'playwright' && /No tests found|config\.webServer/.test(output)) return 'error';
  if (code === 0) return 'passes';
  return DOES_NOT_LOAD.test(output) ? 'fails-compile' : 'fails';
}

export function judge(results, allowed) {
  const problems = [];
  for (const { file, verdict } of results) {
    if (verdict === 'error') problems.push(`${file} could not be run on the old code: an error of the check, not a result`);
    else if (verdict === 'passes' && !allowed.some(a => a.file === file)) problems.push(`${file} passes on the old code`);
  }
  return { ok: problems.length === 0, problems };
}

const LABELS = {
  fails: 'FAILS ON BASE',
  'fails-compile': 'FAILS ON BASE (does not compile)',
  passes: 'PASSES ON BASE',
  error: 'ERROR OF THE CHECK',
};
const labelOf = r => r.verdict === 'fails-helper' ? `FAILS ON BASE (helper does not compile: ${r.helpers.join(', ')})` : LABELS[r.verdict];

export function summary({ base, head, results, allowed, problems, skipped, seconds, deleted = [], otherAdded = [] }) {
  const out = [
    '## Fail then pass',
    '',
    `Base commit (merge base): \`${base}\``,
    `Head commit: \`${head}\``,
    'Head run: the gate job of CI runs every test on the pull request.',
    '',
  ];
  if (skipped) out.push(`Base run skipped: ${skipped}`, '');
  if (results.length || deleted.length) {
    out.push('| Test file | On the old code | Time |', '|---|---|---|');
    for (const r of results) {
      const allow = r.verdict === 'passes' && allowed.find(a => a.file === r.file);
      out.push(`| \`${r.file}\` | ${labelOf(r)}${allow ? ` (allowed: ${allow.reason})` : ''} | ${r.seconds}s |`);
    }
    for (const file of deleted) out.push(`| \`${file}\` | DELETED | - |`);
    out.push('');
  }
  if (otherAdded.length) out.push(`Added files that are neither code, a test nor a support file: ${otherAdded.map(f => `\`${f}\``).join(', ')}`, '');
  if (problems.length) out.push('Problems:', ...problems.map(p => `- ${p}`), '');
  out.push(`Result: ${problems.length ? 'FAIL' : 'PASS'}, took ${seconds}s`);
  return out.join('\n');
}

const git = (args, options = {}) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 28, ...options });

function blob(rev, path) {
  try { return git(['show', `${rev}:${path}`], { encoding: 'buffer', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return null; }
}

function run(command, args, cwd, env = {}) {
  const t0 = Date.now();
  const r = spawnSync(command, args, { cwd, encoding: 'utf8', maxBuffer: 1 << 28, env: { ...process.env, ...env } });
  const output = `${r.stdout ?? ''}${r.stderr ?? ''}${r.error ? String(r.error) : ''}`;
  return { code: r.status ?? 1, output, seconds: Math.round((Date.now() - t0) / 1000) };
}

function baseRun(base, head, selection) {
  const tree = mkdtempSync(join(process.env.RUNNER_TEMP || tmpdir(), 'fail-then-pass-'));
  git(['worktree', 'add', '--detach', tree, base], { stdio: 'ignore' });
  const write = (path, bytes) => {
    const target = join(tree, path);
    if (bytes === null) { rmSync(target, { force: true }); return; }
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes);
  };
  const put = path => write(path, blob(head, path));
  const restore = path => write(path, blob(base, path));
  const results = [];
  const record = (runner, file, step, judged = { verdict: step.failedSetup ? 'error' : verdictOf(runner, step.code, step.output) }) => {
    const result = { file, ...judged, seconds: step.seconds };
    console.log(`--- ${file}: ${labelOf(result)} (${step.seconds}s, exit ${step.code})\n${step.output.split('\n').slice(-25).join('\n')}`);
    results.push(result);
  };
  const setup = (label, step) => {
    console.log(`--- ${label}: exit ${step.code} (${step.seconds}s)`);
    if (step.code !== 0) console.log(step.output.split('\n').slice(-40).join('\n'));
    return step.code === 0 ? null : { code: step.code, output: `${label} failed`, seconds: 0, failedSetup: true };
  };
  try {
    selection.support.forEach(put);
    for (const runner of ['pytest', 'vitest', 'playwright', 'node']) selection.tests[runner].forEach(put);

    const named = selection.tests.go.map(file => ({ file, names: goTestNames(blob(head, file)?.toString('utf8') ?? '') }));
    const helpers = named.filter(g => !g.names.length).map(g => g.file);
    helpers.forEach(put);
    const engine = join(tree, 'engine');
    for (const { file, names } of named.filter(g => g.names.length)) {
      put(file);
      const goTest = () => run('go', ['test', '-count=1', '-run', `^(${names.join('|')})$`, `./${relative('engine', dirname(file))}`], engine);
      const step = goTest();
      const blamed = verdictOf('go', step.code, step.output) === 'fails-compile' ? helpersToBlame(step.output, engine, file, helpers) : [];
      if (blamed.length) {
        console.log(`--- ${file}: does not compile at the base because of ${blamed.join(', ')}; run again without the helpers`);
        helpers.forEach(restore);
        const alone = goTest();
        helpers.forEach(put);
        const verdict = verdictOf('go', alone.code, alone.output);
        record('go', file, alone, verdict === 'fails-compile' ? { verdict: 'fails-helper', helpers: blamed } : { verdict });
      } else {
        record('go', file, step);
      }
      restore(file);
    }

    for (const file of selection.tests.pytest) {
      const project = file.split('/')[0];
      const marks = project === 'llm' ? ['-m', 'not network'] : [];
      record('pytest', file, run('uv', ['run', '--quiet', '--python', '3.11', '--no-project', '--with-requirements', 'requirements-dev.txt', 'pytest', '-q', '-p', 'no:cacheprovider', ...marks, relative(project, file)], join(tree, project)));
    }

    const webFiles = [...selection.tests.vitest, ...selection.tests.playwright];
    const web = join(tree, 'web');
    const webBroken = webFiles.length ? setup('npm ci at the base', run('npm', ['ci'], web)) : null;
    for (const file of selection.tests.vitest) {
      record('vitest', file, webBroken ?? run('npx', ['vitest', 'run', relative('web', file)], web));
    }
    if (selection.tests.playwright.length) {
      const broken = webBroken
        ?? setup('playwright browser', run('npx', ['playwright', 'install', '--with-deps', 'chromium'], web))
        ?? setup('next build at the base', run('npx', ['next', 'build'], web, { NEXT_DIST_DIR: '.next-e2e', NEXT_PUBLIC_API_URL: 'http://localhost:8190', NEXT_TELEMETRY_DISABLED: '1' }));
      for (const file of selection.tests.playwright) {
        record('playwright', file, broken ?? run('npx', ['playwright', 'test', relative('web', file)], web));
      }
    }

    for (const file of selection.tests.node) record('node', file, run('node', ['--test', file], tree));
  } finally {
    git(['worktree', 'remove', '--force', tree], { stdio: 'ignore' });
  }
  return results;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const t0 = Date.now();
  if (!process.env.BASE_SHA) { console.log('BASE_SHA is not set'); process.exit(2); }
  const head = git(['rev-parse', process.env.HEAD_SHA || 'HEAD']).trim();
  const base = git(['merge-base', process.env.BASE_SHA, head]).trim();
  const selection = selectTests(git(['diff', '--name-status', '-z', '-M', base, head]));
  const text = readPrText(process.env.PR_BODY);
  const decision = decide(selection, text);
  const hasTests = Object.values(selection.tests).some(f => f.length);
  const skipped = decision.skipBase ? 'the text holds the line "No behaviour change"' : !hasTests ? 'this pull request adds or changes no test file' : null;
  const results = skipped ? [] : baseRun(base, head, selection);
  const problems = [...decision.problems, ...judge(results, text.passesOnOld).problems];
  const report = summary({ base, head, results, allowed: text.passesOnOld, problems, skipped, seconds: Math.round((Date.now() - t0) / 1000), deleted: selection.deleted, otherAdded: selection.otherAdded });
  console.log(report);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${report}\n`);
  process.exit(problems.length ? 1 : 0);
}
