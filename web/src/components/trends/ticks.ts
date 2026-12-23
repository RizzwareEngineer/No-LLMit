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

export type ValueTicks = { step: number; shown: number[]; leaving: number[] };

export function nextValueTicks(was: ValueTicks, [low, high]: [number, number], apart: number): ValueTicks {
  const count = (step: number) => Math.floor(high / step + 1e-9) - Math.ceil(low / step - 1e-9) + 1;
  const fresh = count(was.step) >= 6 && count(was.step) <= 8 ? null : gridTicks(low, high);
  const step = !fresh ? was.step : fresh.length > 1 ? +(fresh[1] - fresh[0]).toPrecision(12) : 1;
  const shown = Array.from({ length: Math.max(0, count(step)) }, (_, i) => +((Math.ceil(low / step - 1e-9) + i) * step).toPrecision(12));
  const leaving: number[] = [];
  for (const t of new Set([...(step === was.step ? was.leaving : []), ...was.shown])) {
    if (!shown.includes(t) && t >= low && t <= high && ![...shown, ...leaving].some(other => Math.abs(other - t) < apart)) leaving.push(t);
  }
  return step === was.step && shown.join() === was.shown.join() && leaving.join() === was.leaving.join() ? was : { step, shown, leaving };
}

export type HandTick = { hand: number; opacity: number };

function handSteps(hands: number, count: number) {
  const exact = hands / count || 1, magnitude = 10 ** Math.floor(Math.log10(exact));
  const ladder = (magnitude < 10 ? [0.5, 1, 2, 5, 10] : [0.5, 1, 2, 2.5, 5, 10]).map(f => Math.max(1, Math.round(f * magnitude)));
  const i = Math.max(1, ladder.findIndex(step => step >= exact));
  return { exact, step: ladder[i], finer: ladder[i - 1] };
}

export function movingHandTicks([from, to]: [number, number], first: number, count: number, finerFadeIn: boolean): HandTick[] {
  const { exact, step, finer } = handSteps(to - from, count);
  const fade = step * 0.35, start = Math.ceil(Math.max(from, first) / finer);
  return Array.from({ length: Math.floor(to / finer) - start + 1 }, (_, i) => (start + i) * finer).map(hand => ({
    hand,
    opacity: Math.min(hand % step ? (finerFadeIn ? (step - exact) / (step - finer) : 0) : 1, (to - hand) / fade, from > first ? (hand - from) / fade : 1),
  }));
}

export function glidingHandTicks(was: [number, number], is: [number, number], [from, to]: [number, number], first: number, count: number, mix: number): HandTick[] {
  const [before, after] = [was, is].map(([a, b]) => niceTicks(a, b, count, true).filter(t => t >= Math.max(a, first) && t <= b));
  return [...new Set([...before, ...after])]
    .filter(hand => hand >= from - 1e-6 && hand <= to + 1e-6)
    .map(hand => ({ hand, opacity: !after.includes(hand) ? 1 - mix : before.includes(hand) ? 1 : mix }));
}

export const tickText = (t: number) => t.toLocaleString('en-US').replace('-', '−');
