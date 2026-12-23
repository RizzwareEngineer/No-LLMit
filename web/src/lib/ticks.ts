export function niceTicks(min: number, max: number, count: number, integer = false) {
  const step0 = (max - min) / count || 1;
  const mag = 10 ** Math.floor(Math.log10(step0));
  let step = [1, 2, 2.5, 5, 10].map(f => f * mag).find(s => s >= step0) ?? step0;
  if (integer) step = Math.max(1, Math.ceil(step));
  const ticks = [];
  for (let t = Math.floor(min / step) * step; t < max + step; t += step) {
    ticks.push(+t.toFixed(6) || 0);
    if (t >= max) break;
  }
  return ticks;
}

const ROUND = [1, 2, 2.5, 5], LADDER = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8];
export function gridTicks(a: number, b: number) {
  const mag = 10 ** Math.floor(Math.log10((b - a) / 7 || 1));
  let best: number[] = [], score = Infinity;
  for (const m of [mag / 10, mag, mag * 10]) {
    for (const f of LADDER) {
      const s = f * m, ts: number[] = [];
      for (let i = Math.ceil(a / s - 1e-9); i * s <= b + 1e-9 && ts.length < 40; i++) ts.push(+(i * s).toPrecision(12));
      const sc = (ts.length >= 6 && ts.length <= 8 ? 0 : 10) + Math.abs(ts.length - 7) * 0.1 + (ROUND.includes(f) ? 0 : 1);
      if (sc < score) [best, score] = [ts, sc];
    }
  }
  return best;
}

export const tickText = (t: number) => t.toLocaleString('en-US').replace('-', '−');
