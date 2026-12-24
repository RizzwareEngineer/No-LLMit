import fs from 'node:fs';
import path from 'node:path';

const [newTree, liveTree, dir] = process.argv.slice(2).map(p => path.resolve(p));
const [{ applyTables }, { applyMessage }] = await Promise.all([newTree, liveTree].map(t => import(path.join(t, 'web/src/lib/stream.ts'))));
const read = label => JSON.parse(fs.readFileSync(path.join(dir, `${label}.raw.json`), 'utf8'));
const now = read('new'), live = read('live');
const state = (key, v) => {
  const g = v.gameState, d = v.display, b = v.buttonDetermination;
  return [key, g?.handNumber, g?.street, g?.communityCards?.length ?? 0, g?.pot, g?.players?.map(p => `${p.stack}/${p.currentBet}/${p.status}`).join(','), d?.turn, d?.phase, d?.action, b?.cards.length ?? 0, !!b?.isComplete, g?.winners?.length ?? 0].join('|');
};
const handsOf = stats => stats && `stats ${stats.scope?.hands ?? stats.hands ?? JSON.stringify(stats).length}`;

const shifts = [];
live.streams = live.streams.map((stream, n) => {
  const events = new Map(), other = now.streams[n], zero = other[0].at - stream[0].at;
  const note = (key, at) => { if (!events.has(key)) events.set(key, at); };
  let tables = {};
  for (const m of other) {
    const frame = JSON.parse(m.data);
    tables = applyTables(tables, frame, m.at);
    for (const key of Object.keys(frame.tables ?? {})) note(state(key, tables[key]), m.at);
    if (frame.stats) note(handsOf(frame.stats), m.at);
  }
  let seen = 0, met = 0, view = {};
  const offset = {}, missed = new Map(), all = [];
  const moved = stream.map((m, i) => {
    const message = JSON.parse(m.data), was = view;
    view = applyMessage(view, message, m.at);
    const key = message.table ?? '', mark = key && view[key] !== was[key] ? state(key, view[key]) : message.type === 'stats' ? handsOf(message.payload) : null;
    if (i === 0) { for (const k of Object.keys(view)) offset[k] = zero; offset[''] = zero; return { ...m, at: other[0].at }; }
    if (mark) {
      seen++;
      const at = events.get(mark);
      if (at !== undefined) { met++; offset[key] = at - m.at; all.push(offset[key] - zero); shifts.push(Math.abs(offset[key] - zero)); }
      else { const kind = `${message.type}${message.type === 'stats' ? '' : ` ${view[key].display?.phase ?? '-'}`}`; missed.set(kind, (missed.get(kind) ?? 0) + 1); }
    }
    return { ...m, at: Math.max(other[0].at, m.at + (offset[key] ?? zero)) };
  });
  const order = moved.map((m, i) => ({ m, i })).sort((x, y) => x.m.at - y.m.at || x.i - y.i).map(x => x.m);
  const kinds = Object.entries(Object.groupBy(stream, m => JSON.parse(m.data).type)).map(([k, v]) => `${k} ${v.length}`).join(', ');
  console.log(`stream ${n}: ${seen} changes on the live side, ${met} found on the new side; drift from ${Math.min(...all)} to ${Math.max(...all)} ms; not found: ${[...missed].map(([k, c]) => `${k} ${c}`).join(', ') || 'none'}; messages: ${kinds}`);
  return order;
});
const start = now.streams[0][0].at - live.streams[0][0].at;
for (const answers of Object.values(live.answers)) for (const a of answers) a.at += start;
fs.writeFileSync(path.join(dir, 'new.json'), JSON.stringify(now));
fs.writeFileSync(path.join(dir, 'live.json'), JSON.stringify(live));
shifts.sort((x, y) => x - y);
console.log(`half of the ${shifts.length} events were moved by at most ${shifts[shifts.length >> 1]} ms, the most by ${shifts.at(-1)} ms`);
