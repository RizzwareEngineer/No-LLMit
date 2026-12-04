export const BOARD_MS = { settle: 80, flight: 240, stagger: 160, hold: 260, flip: 280, street: 600 } as const;
export const BOARD_DROP = 16;
export const CARD_LOD = 1.3;
export const CARD_LOD_VARS = { '--lod-f': CARD_LOD, '--lod-b': CARD_LOD } as const;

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
