import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const [name, out, webDir, ...pairs] = process.argv.slice(2);
const { PNG } = createRequire(path.resolve(webDir, 'package.json'))(path.resolve(webDir, 'node_modules/playwright-core/lib/utilsBundle.js'));
const OFF = 16, SPOT = 30, MOST = 400, GAP = 2;
const side = label => JSON.parse(fs.readFileSync(path.join(out, `${label}.json`), 'utf8')).frames.filter(f => f.at > 0);
const file = hash => path.join(out, 'pictures', `${hash}.png`);
const read = hash => PNG.sync.read(fs.readFileSync(file(hash)));
const seen = new Map();

function between(a, b) {
  const key = `${a} ${b}`;
  if (seen.has(key)) return seen.get(key);
  const p = read(a), q = read(b);
  const d = { pixels: 0, strong: 0, most: 0, x0: Infinity, y0: Infinity, x1: -1, y1: -1, size: p.width !== q.width || p.height !== q.height };
  if (!d.size) for (let i = 0; i < p.data.length; i += 4) {
    const c = Math.max(Math.abs(p.data[i] - q.data[i]), Math.abs(p.data[i + 1] - q.data[i + 1]), Math.abs(p.data[i + 2] - q.data[i + 2]));
    if (!c) continue;
    d.pixels++;
    d.most = Math.max(d.most, c);
    if (c <= OFF) continue;
    const x = (i / 4) % p.width, y = Math.floor(i / 4 / p.width);
    d.strong++;
    d.x0 = Math.min(d.x0, x); d.y0 = Math.min(d.y0, y); d.x1 = Math.max(d.x1, x); d.y1 = Math.max(d.y1, y);
  }
  d.seen = d.size || d.strong > SPOT;
  seen.set(key, d);
  return d;
}

const lines = [], keep = (folder, hash, as) => { fs.mkdirSync(path.join(out, folder), { recursive: true }); fs.copyFileSync(file(hash), path.join(out, folder, as)); };
for (const pair of pairs) {
  const [a, b] = pair.split('-'), A = side(a), B = side(b), n = Math.min(A.length, B.length);
  const moving = A.filter((f, i) => i && f.hash !== A[i - 1].hash).length;
  const differ = [];
  for (let i = 0; i < n; i++) if (A[i].hash !== B[i].hash) differ.push(i);
  const step = Math.max(1, Math.ceil(differ.length / MOST));
  const looked = differ.filter((_, k) => k % step === 0).map(i => ({ i, at: A[i].at, ...between(A[i].hash, B[i].hash) }));
  const plain = looked.filter(d => d.seen), faint = looked.filter(d => !d.seen);
  lines.push(`${name} ${pair}: ${n} pictures${A.length === B.length ? '' : ` (${A.length} and ${B.length})`}, ${moving} move, ${differ.length} differ at all, ${plain.length}${step > 1 ? ` of ${looked.length} looked at` : ''} so that it can be seen`);
  if (faint.length) lines.push(`  the ${faint.length} others: at most ${Math.max(...faint.map(d => d.strong))} pixels off by more than ${OFF} of 255, at most ${Math.max(...faint.map(d => d.pixels))} pixels off at all`);
  const runs = [];
  for (const d of plain) {
    const last = runs.at(-1);
    if (last && d.i - last.at(-1).i <= GAP * step) last.push(d); else runs.push([d]);
  }
  for (const [k, run] of runs.slice(0, 30).entries()) {
    const worst = run.reduce((m, d) => (d.strong > m.strong ? d : m));
    lines.push(`  ${run[0].at}–${run.at(-1).at} ms: ${run.length} pictures, at most ${worst.strong} pixels (at ${worst.at} ms), off by up to ${Math.max(...run.map(d => d.most))}, box ${[Math.min(...run.map(d => d.x0)), Math.min(...run.map(d => d.y0)), Math.max(...run.map(d => d.x1)), Math.max(...run.map(d => d.y1))]}${worst.size ? ', other size' : ''}`);
    if (b === 'late' || k >= 12) continue;
    for (const d of new Set([run[0], run[Math.floor(run.length / 4)], worst, run[Math.floor(run.length * 3 / 4)], run.at(-1)])) for (const [label, S] of [[a, A], [b, B]]) keep(`differ/${pair}-${String(run[0].at).padStart(6, '0')}`, S[d.i].hash, `${String(d.at).padStart(6, '0')}-${label}.png`);
  }
  if (runs.length > 30) lines.push(`  and ${runs.length - 30} more stretches`);
}
const A = side(pairs[0].split('-')[0]);
let t = 0;
for (const { at, hash } of A) if (at >= t) { keep('look', hash, `${String(at).padStart(6, '0')}.png`); t += 2000; }
console.log(lines.join('\n'));
fs.writeFileSync(path.join(out, 'report.txt'), lines.join('\n') + '\n');
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, '```\n' + lines.join('\n') + '\n```\n');
