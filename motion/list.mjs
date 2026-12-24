import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
const [newStream, liveStream, dir] = process.argv.slice(2);
const [{ applyTables }, { applyMessage }] = await Promise.all([newStream, liveStream].map(p => import(pathToFileURL(p).href)));
const read = l => JSON.parse(fs.readFileSync(`${dir}/${l}.raw.json`, 'utf8'));
const now = read('new'), live = read('live');
console.log('streams', now.streams.length, live.streams.length, 'first', now.streams.map(s => s[0]?.at), live.streams.map(s => s[0]?.at));
const mark = v => { const g = v.gameState, d = v.display, b = v.buttonDetermination; return [g?.handNumber, g?.street, g?.communityCards?.length ?? 0, g?.pot, d?.turn, d?.phase, d?.action, b?.cards.length ?? 0, !!b?.isComplete, g?.winners?.length ?? 0].join('|'); };
const run = (stream, apply, label) => {
  const out = new Map(); let view = {}; const zero = stream[0].at;
  for (const m of stream) {
    const parsed = JSON.parse(m.data); const was = view;
    view = apply(view, parsed, m.at);
    for (const k of Object.keys(view)) if (view[k] !== was[k]) {
      const s = mark(view[k]); const list = out.get(k) ?? []; if (!list.length || list.at(-1).s !== s) list.push({ s, at: m.at - zero, type: parsed.type ?? 'frame' }); out.set(k, list);
    }
  }
  return out;
};
const a = run(now.streams[0], (v, f, at) => applyTables(v, f, at), 'new'), b = run(live.streams[0], (v, m, at) => applyMessage(v, m, at), 'live');
for (const k of new Set([...a.keys(), ...b.keys()])) {
  const x = a.get(k) ?? [], y = b.get(k) ?? [];
  console.log(`table ${k}: ${x.length} states new, ${y.length} live`);
  const used = new Set();
  let shown = 0;
  for (const e of y) {
    const all = x.map((f, i) => ({ f, i })).filter(({ f, i }) => f.s === e.s && !used.has(i));
    const best = all.sort((p, q) => Math.abs(p.f.at - e.at) - Math.abs(q.f.at - e.at))[0];
    if (best) used.add(best.i);
    if (shown++ < 45) console.log(String(e.at).padStart(7), String(best ? best.f.at : '-').padStart(7), String(best ? best.f.at - e.at : '').padStart(7), e.type.padEnd(16), e.s);
  }
}
