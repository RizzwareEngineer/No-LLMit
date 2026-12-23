export const BOARD_MS = { settle: 80, flight: 240, stagger: 160, hold: 260, flip: 280, street: 600 } as const;
export const BOARD_DROP = 16;

export type SlotPhase = 'hidden' | 'flying' | 'down' | 'up';
export type DealStep = { at: number; kind: 'card' | 'flip'; slots: number[]; land: number };
export type BoardFrame = { slots: SlotPhase[]; flipping: boolean; turning: number[] };

export function streetsBetween(from: number, to: number): [number, number][] {
  const out: [number, number][] = [];
  for (let n = from; n < to; ) {
    const next = n < 3 ? 3 : n + 1;
    if (next > to) break;
    out.push([n, next]);
    n = next;
  }
  return out;
}

export function streetSteps(from: number, to: number, start: number): DealStep[] {
  const slots = Array.from({ length: to - from }, (_, k) => from + k);
  const first = start + BOARD_MS.settle;
  const cards = slots.map((slot, k) => ({ at: first + k * BOARD_MS.stagger, kind: 'card' as const, slots: [slot], land: first + k * BOARD_MS.stagger + BOARD_MS.flight }));
  const flipAt = cards[cards.length - 1].land + BOARD_MS.hold;
  return [...cards, { at: flipAt, kind: 'flip', slots, land: flipAt + BOARD_MS.flip }];
}

export function dealSteps(from: number, to: number, start: number): DealStep[] {
  const out: DealStep[] = [];
  let at = start;
  for (const [a, b] of streetsBetween(from, to)) {
    const steps = streetSteps(a, b, at);
    out.push(...steps);
    at = steps[steps.length - 1].land + BOARD_MS.street;
  }
  return out;
}

export const stepsEnd = (steps: readonly DealStep[]) => (steps.length ? steps[steps.length - 1].land : -Infinity);

export function boardAt(cards: number, settled: number, steps: readonly DealStep[], now: number): BoardFrame {
  const slots: SlotPhase[] = Array.from({ length: 5 }, (_, i) => (i < Math.min(cards, settled) ? 'up' : 'hidden'));
  let flipping = false;
  const turning: number[] = [];
  for (const s of steps) {
    if (now < s.at) continue;
    for (const i of s.slots) if (i < cards) slots[i] = s.kind === 'flip' ? 'up' : now < s.land ? 'flying' : 'down';
    if (s.kind === 'flip' && now < s.land) {
      flipping = true;
      turning.push(...s.slots.filter(i => i < cards));
    }
  }
  for (let i = 0; i < cards; i++) if (slots[i] === 'hidden' && !steps.some(s => s.slots.includes(i))) slots[i] = 'up';
  return { slots, flipping, turning };
}

export const nextChange = (steps: readonly DealStep[], now: number) => {
  let next = Infinity;
  for (const s of steps) for (const t of [s.at, s.land]) if (t > now && t < next) next = t;
  return next;
};

export const stepTo = (from: number, wall: number, at: number, unseen = false) => Math.max(from, unseen ? wall : Math.min(wall, at));

export type BoardRun = { hand: string; cards: string[]; settled: number; steps: DealStep[]; queued: [from: number, to: number] | null; now: number; instantDeals: number };
export type BoardChange =
  | { kind: 'cards'; hand: string; cards: string[]; animate: boolean; ended: boolean }
  | { kind: 'start'; at: number }
  | { kind: 'tick'; at: number };

export const settledBoard = (hand: string, cards: string[], instantDeals = 0): BoardRun => ({ hand, cards, settled: cards.length, steps: [], queued: null, now: 0, instantDeals });

const dealing = (run: BoardRun) => run.steps.length > 0 || run.queued !== null;
const cardsUnderway = (run: BoardRun) => Math.max(run.settled, run.queued?.[1] ?? 0, ...run.steps.flatMap(s => s.slots.map(i => i + 1)));

function cardsArrive(run: BoardRun, { hand, cards, animate, ended }: Extract<BoardChange, { kind: 'cards' }>): BoardRun {
  const changed = cards !== run.cards || hand !== run.hand;
  if (ended) return changed || dealing(run) ? settledBoard(hand, cards, run.instantDeals) : run;
  if (!changed) return run;
  const goesOn = hand === run.hand && run.cards.every((c, i) => cards[i] === c);
  if (!goesOn || !animate) return settledBoard(hand, cards, run.instantDeals + (goesOn && cards.length > run.cards.length ? 1 : 0));
  const underway = cardsUnderway(run);
  return { ...run, cards, queued: cards.length > underway ? [run.queued?.[0] ?? underway, cards.length] : run.queued };
}

export function boardAfter(run: BoardRun, change: BoardChange): BoardRun {
  if (change.kind === 'cards') return cardsArrive(run, change);
  if (change.kind === 'start') {
    if (!run.queued) return run;
    const tail = stepsEnd(run.steps);
    return { ...run, queued: null, now: change.at, steps: [...run.steps, ...dealSteps(...run.queued, tail > change.at ? tail + BOARD_MS.street : change.at)] };
  }
  if (!run.steps.length) return run;
  return nextChange(run.steps, run.now) === Infinity ? { ...run, steps: [], settled: run.cards.length } : { ...run, now: change.at };
}

export function boardFrame(run: BoardRun): BoardFrame & { dealing: boolean } {
  const frame = boardAt(run.cards.length, run.settled, run.steps, run.now);
  const slots = frame.slots.map((phase, i): SlotPhase => (run.queued && i >= run.queued[0] && i < run.queued[1] ? 'hidden' : phase));
  return { ...frame, slots, dealing: frame.flipping || slots.slice(0, run.cards.length).some(phase => phase !== 'up') };
}

export const boardSounds = (steps: readonly DealStep[], from: number, to: number) => steps.flatMap(s => {
  const heardAt = s.kind === 'card' ? s.land : s.at;
  return heardAt > from && heardAt <= to ? [s.kind === 'card' ? 'deal' as const : 'flip' as const] : [];
});
