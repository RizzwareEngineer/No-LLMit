import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const [newTree, liveTree, work, out] = process.argv.slice(2).map(p => path.resolve(p));
const [SECONDS, GAP] = [240, 30], HANDS = 110, SESSIONS = [0, 5, 10, 12, 3];
const here = import.meta.dirname, wait = ms => new Promise(done => setTimeout(done, ms));
const sides = { new: { tree: newTree, llm: 5295, engine: 8190, stream: '/live' }, live: { tree: liveTree, llm: 5296, engine: 8191, stream: '/stream' } };
const names = [...fs.readFileSync(path.join(liveTree, 'llm/registry.py'), 'utf8').matchAll(/^ {4}"([^"]+)": "[^"]+",$/gm)].map(m => m[1]);
const nine = start => Array.from({ length: 9 }, (_, k) => names[(start + k) % names.length]).join(',');
fs.mkdirSync(out, { recursive: true });
for (const [label, s] of Object.entries(sides)) {
  s.dir = path.join(work, label);
  fs.mkdirSync(path.join(s.dir, 'deal'), { recursive: true });
  fs.mkdirSync(path.join(s.dir, 'crowd'), { recursive: true });
  execFileSync('go', ['build', '-o', path.join(s.dir, 'engine'), '.'], { cwd: path.join(s.tree, 'engine'), stdio: 'inherit' });
}

async function until(ok, what, seconds = 120) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await wait(100)) if (await ok()) return;
  throw new Error(`${what} took over ${seconds} seconds`);
}
const healthy = port => fetch(`http://127.0.0.1:${port}/health`).then(r => r.ok, () => false);
const ended = child => new Promise(done => { child.once('exit', done); child.kill(); });

async function serve(lineup) {
  for (const s of Object.values(sides)) {
    s.model = spawn('uv', ['run', '--quiet', '--python', '3.11', '--no-project', '--with-requirements', 'requirements.txt', 'python', path.join(here, 'service.py'), String(s.llm)],
      { cwd: path.join(s.tree, 'llm'), env: { ...process.env, LLM_PROVIDER: 'mock', LINEUP: lineup }, stdio: ['ignore', 'ignore', 'inherit'] });
  }
  await until(async () => (await Promise.all(Object.values(sides).map(s => healthy(s.llm)))).every(Boolean), 'the model services');
}

function deal(s, hands, pace, seed) {
  const log = fs.openSync(path.join(s.dir, 'engine.log'), 'a');
  s.game = spawn(path.join(s.dir, 'engine'), [], {
    stdio: ['ignore', log, log],
    env: { ...process.env, PORT: String(s.engine), HAND_LOG_DIR: hands, LLM_SERVICE_URL: `http://127.0.0.1:${s.llm}`, FIXTURE_SEED: seed, TABLES: '5/10:200, 10/20:200', DAILY_CALL_CAP: '1000000000', TABLE_PACE: pace, SUPABASE_URL: '', SUPABASE_SERVICE_KEY: '', DEV_CONTROLS: '', TABLE_TIMEZONE: '' },
  });
}

const facts = h => JSON.stringify([
  h.hand_number, h.button_seat, h.seats.map(s => [s.name, s.position, s.stack_start, s.hole_cards]), h.blinds, h.board,
  h.actions.map(a => [a.seat, a.street, a.pot_before, a.to_call, a.stack_before, a.applied.type.replace('-', '_'), a.applied.amount ?? 0]), h.seats.map(s => h.result.net[s.seat] ?? 0),
]);
const kept = { new: [], live: [] };
for (const [n, start] of SESSIONS.entries()) {
  await serve(nine(start));
  const found = {};
  for (const [label, s] of Object.entries(sides)) {
    s.hands = path.join(s.dir, 'deal', String(n));
    fs.mkdirSync(s.hands);
    fs.writeFileSync(path.join(s.hands, 'hands.jsonl'), '');
    deal(s, s.hands, '0.001', String(700 + n));
  }
  const tables = s => Object.values(Object.groupBy(fs.readFileSync(path.join(s.hands, 'hands.jsonl'), 'utf8').split('\n').slice(0, -1), line => JSON.parse(line).table_key)).filter(t => t.length >= HANDS);
  await until(() => Object.values(sides).every(s => tables(s).length === 2), `session ${n}`);
  for (const [label, s] of Object.entries(sides)) {
    await Promise.all([ended(s.game), ended(s.model)]);
    found[label] = tables(s).sort((x, y) => JSON.parse(x[0]).config.small_blind - JSON.parse(y[0]).config.small_blind);
  }
  for (let i = 0; i < HANDS; i++) for (const t of [0, 1]) {
    const pair = {};
    for (const label of ['new', 'live']) {
      const line = found[label][t][i], id = JSON.parse(line).table_id, at = Date.UTC(2026, 11, 20) + kept[label].length * 60_000;
      const h = pair[label] = JSON.parse(line.replaceAll(id, `tbl_${String(n * 2 + t).padStart(16, '0')}`));
      h.started_at = new Date(at).toISOString();
      h.ended_at = new Date(at + 45_000).toISOString();
      kept[label].push(JSON.stringify(h));
    }
    if (facts(pair.new) !== facts(pair.live)) throw new Error(`session ${n}, table ${t}, hand ${i + 1} differs\n${facts(pair.new)}\n${facts(pair.live)}`);
  }
  console.log(`session ${n}: ${HANDS} hands on each of 2 tables, the same on both sides`);
}
for (const [label, s] of Object.entries(sides)) fs.writeFileSync(path.join(s.dir, 'crowd', 'hands.jsonl'), kept[label].join('\n') + '\n');

await serve(nine(7));
for (const s of Object.values(sides)) deal(s, path.join(s.dir, 'crowd'), '0.6', '7');
await Promise.all(Object.entries(sides).map(([label, s]) => new Promise((ok, no) => {
  spawn('node', [path.join(here, 'record.mjs'), `http://127.0.0.1:${s.engine}`, path.join(out, `${label}.raw.json`), String(SECONDS), String(GAP), s.stream], { stdio: 'inherit' }).once('exit', code => (code ? no(new Error(`${label}: the recorder ended with ${code}`)) : ok()));
})));
for (const s of Object.values(sides)) await Promise.all([ended(s.game), ended(s.model)]);
process.exit(0);
