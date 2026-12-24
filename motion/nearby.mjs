import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const [name, out, webDir, pair] = process.argv.slice(2), [a, b] = pair.split('-');
const { PNG } = createRequire(path.resolve(webDir, 'package.json'))(path.resolve(webDir, 'node_modules/playwright-core/lib/utilsBundle.js'));
const OFF = 16, SPOT = 30, REACH = 6, STEP = 3, CELL = 32, KEEP = 24, WAY = 14, SAMPLE = 1500;
const side = label => JSON.parse(fs.readFileSync(path.join(out, `${label}.json`), 'utf8')).frames.filter(f => f.at > 0);
const file = hash => path.join(out, 'pictures', `${hash}.png`);
const open = new Map();
function read(hash) {
  const had = open.get(hash);
  if (had) { open.delete(hash); open.set(hash, had); return had; }
  const { width, height, data } = PNG.sync.read(fs.readFileSync(file(hash))), picture = { width, height, data };
  open.set(hash, picture);
  if (open.size > REACH * 2 + 6) open.delete(open.keys().next().value);
  return picture;
}

const A = side(a), B = side(b), n = Math.min(A.length, B.length), left = [];
let differ = 0, seen = 0;
for (let i = 0; i < n; i += STEP) {
  if (A[i].hash === B[i].hash) continue;
  differ++;
  const p = read(A[i].hash), q = read(B[i].hash), d = p.data, e = q.data, off = [];
  if (p.width !== q.width || p.height !== q.height) { left.push({ i, at: A[i].at, count: Infinity, lost: Infinity, cells: new Map(), box: [0, 0, 0, 0] }); continue; }
  for (let k = 0; k < d.length; k += 4) if (Math.abs(d[k] - e[k]) > OFF || Math.abs(d[k + 1] - e[k + 1]) > OFF || Math.abs(d[k + 2] - e[k + 2]) > OFF) off.push(k);
  if (off.length <= SPOT) continue;
  seen++;
  const low = new Uint8Array(off.length * 3).fill(255), high = new Uint8Array(off.length * 3);
  const around = [...new Set(B.slice(Math.max(0, i - REACH), i + REACH + 1).map(f => f.hash))].map(hash => read(hash).data);
  for (const v of around) {
    for (let m = 0; m < off.length; m++) for (let c = 0; c < 3; c++) {
      const x = v[off[m] + c], at = m * 3 + c;
      if (x < low[at]) low[at] = x;
      if (x > high[at]) high[at] = x;
    }
  }
  const cells = new Map(), box = [Infinity, Infinity, -1, -1];
  const alone = [];
  for (let m = 0; m < off.length; m++) {
    let out = false;
    for (let c = 0; c < 3; c++) { const x = d[off[m] + c], at = m * 3 + c; if (x < low[at] - OFF || x > high[at] + OFF) out = true; }
    if (!out) continue;
    const x = (off[m] / 4) % p.width, y = Math.floor(off[m] / 4 / p.width), cell = `${Math.floor(x / CELL) * CELL},${Math.floor(y / CELL) * CELL}`;
    alone.push(off[m]);
    cells.set(cell, (cells.get(cell) ?? 0) + 1);
    box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y);
  }
  if (alone.length <= SPOT) continue;
  const every = Math.max(1, alone.length / SAMPLE);
  let asked = 0, lost = 0;
  for (let m = 0; m < alone.length; m += every) {
    const k = alone[Math.floor(m)], x = (k / 4) % p.width, y = Math.floor(k / 4 / p.width);
    asked++;
    if (!around.some(v => {
      for (let yy = Math.max(0, y - WAY); yy <= Math.min(p.height - 1, y + WAY); yy++) for (let xx = Math.max(0, x - WAY); xx <= Math.min(p.width - 1, x + WAY); xx++) {
        const j = (yy * p.width + xx) * 4;
        if (Math.abs(v[j] - d[k]) <= OFF && Math.abs(v[j + 1] - d[k + 1]) <= OFF && Math.abs(v[j + 2] - d[k + 2]) <= OFF) return true;
      }
      return false;
    })) lost++;
  }
  left.push({ i, at: A[i].at, count: alone.length, lost: Math.round(alone.length * lost / asked), cells, box });
}

const lines = [`${name} ${pair}: ${Math.ceil(n / STEP)} pictures, ${differ} differ at all, ${seen} so that it can be seen, ${left.length} still when ${b} may be up to ${REACH * 16} ms earlier or later, ${left.filter(d => d.lost > SPOT).length} when it may also be ${WAY} pixels away`];
const runs = [];
for (const d of left) { const last = runs.at(-1); if (last && d.i - last.at(-1).i <= STEP * 3) last.push(d); else runs.push([d]); }
for (const [k, run] of runs.slice(0, 40).entries()) {
  const worst = run.reduce((m, d) => (d.count > m.count ? d : m)), cells = new Map();
  for (const d of run) for (const [cell, c] of d.cells) cells.set(cell, Math.max(cells.get(cell) ?? 0, c));
  lines.push(`  ${run[0].at}–${run.at(-1).at} ms: ${run.length} pictures, at most ${worst.count} pixels (at ${worst.at} ms), ${Math.max(...run.map(d => d.lost))} of them nowhere near, box ${[Math.min(...run.map(d => d.box[0])), Math.min(...run.map(d => d.box[1])), Math.max(...run.map(d => d.box[2])), Math.max(...run.map(d => d.box[3]))]}, most in ${[...cells].sort((x, y) => y[1] - x[1]).slice(0, 6).map(([cell, c]) => `${cell}:${c}`).join(' ')}`);
  if (b === 'late' || k >= KEEP) continue;
  const folder = path.join(out, 'nearby', `${pair}-${String(run[0].at).padStart(6, '0')}`);
  fs.mkdirSync(folder, { recursive: true });
  for (const d of new Set([run[0], worst, run[run.length >> 1], run.at(-1)])) for (const [label, S] of [[a, A], [b, B]]) fs.copyFileSync(file(S[d.i].hash), path.join(folder, `${String(d.at).padStart(6, '0')}-${label}.png`));
}
if (runs.length > 40) lines.push(`  and ${runs.length - 40} more stretches`);
console.log(lines.join('\n'));
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, '```\n' + lines.join('\n') + '\n```\n');
