import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { brotliCompressSync } from 'node:zlib';

const SEED = 7;
const SESSION_SIZES = [150, 150, 300, 325, 325];
const DATASET_HANDS = 20;
const SEATS = 9;
const repo = path.resolve(import.meta.dirname, '../../..');
const out = path.resolve(process.argv[2] ?? repo);
const snapshotFile = path.join(out, 'web/tests/fixture/snapshot.jsonl.br');
const datasetDir = path.join(out, 'dataset/tests/fixtures/mock');
const work = mkdtempSync(path.join(tmpdir(), 'nollmit-snapshot-'));
const engineBin = path.join(work, 'engine-bin');
const { ALL_LLMS }: typeof import('../../src/lib/families') = await import(path.join(repo, 'web/src/lib/families.ts'));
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
const log = path.join(hands, 'hands.jsonl'), promptLog = path.join(hands, 'prompts.jsonl');
mkdirSync(hands);
writeFileSync(log, '');
const linesOf = (file: string) => readFileSync(file, 'utf8').split('\n').filter(Boolean);
const lines = () => linesOf(log);
const promptsOf = (kept: string[]) => {
  const ids = new Set(kept.map(hand => (JSON.parse(hand) as { hand_id: string }).hand_id));
  return linesOf(promptLog).filter(prompt => ids.has(/^{"prompt_id":"([^"]+)-\d+"/.exec(prompt)?.[1] ?? ''));
};
const jsonl = (rows: string[]) => rows.join('\n') + '\n';
for (const [i, size] of SESSION_SIZES.entries()) {
  const sessionSeed = String(SEED * 100 + i + 1);
  const goal = lines().length + size;
  const lineup = Array.from({ length: SEATS }, (_, k) => ALL_LLMS[(i * SEATS + k) % ALL_LLMS.length]).join(',');
  const model = spawn('uv', ['run', '--quiet', '--python', '3.11', '--no-project', '--with-requirements', 'requirements.txt', 'python', '-m', 'uvicorn', 'app:app', '--host', '127.0.0.1', '--port', String(modelPort), '--log-level', 'warning'],
    { cwd: path.join(repo, 'llm'), env: { ...process.env, LLM_PROVIDER: 'mock', MOCK_SEED: sessionSeed, LINEUP: lineup }, stdio: 'ignore' });
  await until(() => healthy(`http://127.0.0.1:${modelPort}/health`), 'mock model', model);
  const env = { ...process.env, PORT: String(enginePort), HAND_LOG_DIR: hands, LLM_SERVICE_URL: `http://127.0.0.1:${modelPort}`, TABLE_PACE: '0.001',
    DAILY_CALL_CAP: '1000000000', ENGINE_COMMIT: 'fixture', FIXTURE_SEED: sessionSeed, TABLES: '5/10:200', SUPABASE_URL: '', SUPABASE_SERVICE_KEY: '', TABLE_OPEN_HOUR: '', TABLE_CLOSE_HOUR: '', TABLE_TIMEZONE: '' };
  const engine = spawn(engineBin, [], { env, stdio: 'ignore' });
  await until(() => lines().length >= goal, `session ${i + 1}`, engine);
  await Promise.all([stop(engine), stop(model)]);
  const kept = lines().slice(0, goal);
  writeFileSync(promptLog, jsonl(promptsOf(kept)));
  writeFileSync(log, jsonl(kept));
  console.log(`session ${i + 1}: ${size} hands (seed ${sessionSeed})`);
}
const all = lines();
const datasetHands = all.slice(0, DATASET_HANDS);
mkdirSync(path.dirname(snapshotFile), { recursive: true });
mkdirSync(datasetDir, { recursive: true });
writeFileSync(snapshotFile, brotliCompressSync(jsonl(all)));
writeFileSync(path.join(datasetDir, 'hands.jsonl'), jsonl(datasetHands));
writeFileSync(path.join(datasetDir, 'prompts.jsonl'), jsonl(promptsOf(datasetHands)));
rmSync(work, { recursive: true, force: true });
console.log(`${snapshotFile}: ${all.length} hands; ${datasetDir}: ${datasetHands.length} hands`);
