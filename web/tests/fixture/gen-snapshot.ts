import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';

const USAGE = 'node --experimental-strip-types web/tests/fixture/gen-snapshot.ts OUT.jsonl.gz SEED SIZE [SIZE ...]';
const [out, seedArg, ...sizeArgs] = process.argv.slice(2);
if (!out || !seedArg || !sizeArgs.length) throw new Error(USAGE);
const seed = Number(seedArg), sizes = sizeArgs.map(Number);
const repo = path.resolve(import.meta.dirname, '../../..');
const work = mkdtempSync(path.join(tmpdir(), 'nollmit-snapshot-'));
const engineBin = path.join(work, 'engine-bin');
const modelPort = Number(process.env.LLM_PORT ?? 5102), enginePort = Number(process.env.ENGINE_PORT ?? 8102);
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

async function until(ok: () => Promise<boolean> | boolean, what: string, child: ChildProcess) {
  for (;;) {
    if (child.exitCode !== null) throw new Error(`${what}: the process ended (${child.exitCode})`);
    if (await ok()) return;
    await wait(200);
  }
}

const healthy = (url: string) => fetch(url).then(r => r.ok, () => false);
const stop = (child: ChildProcess) => new Promise<void>(resolve => { child.once('exit', () => resolve()); child.kill(); });

execFileSync('go', ['build', '-o', engineBin, '.'], { cwd: path.join(repo, 'engine'), stdio: 'inherit' });
const hands = path.join(work, 'hands');
const log = path.join(hands, 'hands.jsonl');
mkdirSync(hands);
writeFileSync(log, '');
const lines = () => readFileSync(log, 'utf8').split('\n').filter(Boolean);
for (const [i, size] of sizes.entries()) {
  const sessionSeed = String(seed * 100 + i + 1);
  const goal = lines().length + size;
  const model = spawn('uv', ['run', '--quiet', '--python', '3.11', '--no-project', '--with-requirements', 'requirements.txt', 'python', '-m', 'uvicorn', 'app:app', '--host', '127.0.0.1', '--port', String(modelPort), '--log-level', 'warning'],
    { cwd: path.join(repo, 'llm'), env: { ...process.env, LLM_PROVIDER: 'mock', MOCK_SEED: sessionSeed }, stdio: 'ignore' });
  await until(() => healthy(`http://127.0.0.1:${modelPort}/health`), 'mock model', model);
  const env = { ...process.env, PORT: String(enginePort), HAND_LOG_DIR: hands, LLM_SERVICE_URL: `http://127.0.0.1:${modelPort}`, TABLE_PACE: '0.001',
    DAILY_CALL_CAP: '1000000000', FIXTURE_SEED: sessionSeed, TABLES: '5/10:200', SUPABASE_URL: '', SUPABASE_SERVICE_KEY: '', TABLE_TIMEZONE: '' };
  const engine = spawn(engineBin, [], { env, stdio: 'ignore' });
  await until(() => lines().length >= goal, `session ${i + 1}`, engine);
  await Promise.all([stop(engine), stop(model)]);
  writeFileSync(log, lines().slice(0, goal).join('\n') + '\n');
  console.log(`session ${i + 1}: ${size} hands (seed ${sessionSeed})`);
}
const all = lines();
writeFileSync(out, gzipSync(all.join('\n') + '\n'));
rmSync(work, { recursive: true, force: true });
console.log(`${out}: ${all.length} hands`);
