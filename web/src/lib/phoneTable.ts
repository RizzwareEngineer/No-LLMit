import { PHONE_CARD } from './sizes';

export type Lin = readonly [frac: number, px: number];
export const at = (l: Lin, size: number) => l[0] * size + l[1];
export const css = (l: Lin) => `calc(${+(l[0] * 100).toFixed(4)}% + ${+l[1].toFixed(2)}px)`;

export const FELT = { side: 30, top: 40, bottom: 60 } as const;
export const LOGO = 48;
export const POT_TOP = -36;
export const DECK = { w: PHONE_CARD.w, h: PHONE_CARD.h, top: 2 } as const;

export interface Spot {
  x: Lin; y: Lin;
  cards: readonly [number, number]; bet: readonly [number, number];
  bubble?: Bubble;
}
export type Bubble = { x: number; top: number; align: 'center' | 'left' };

function onRim(deg: number): Pick<Spot, 'x' | 'y'> {
  const s = Math.sin((deg * Math.PI) / 180), c = Math.cos((deg * Math.PI) / 180);
  return { x: [0.5 + s / 2, -FELT.side * s], y: [(1 - c) / 2, FELT.top - ((1 - c) / 2) * (FELT.top + FELT.bottom)] };
}
type Hands = Pick<Spot, 'cards' | 'bet' | 'bubble'>;
const H = (cards: readonly [number, number], bet: readonly [number, number], bubble?: Bubble): Hands => ({ cards, bet, ...(bubble && { bubble }) });
const NINE: [Pick<Spot, 'x' | 'y'>, Hands][] = [
  [onRim(0), H([0, 86], [0, 133])],
  [onRim(37.94), H([-14, 82], [-9, 112])],
  [onRim(72.56), H([-24, 83], [-60, 48], { x: 5, top: LOGO / 2 + 18, align: 'center' })],
  [onRim(126.92), H([-18, -34], [-86, -45], { x: 12, top: LOGO / 2 + 18, align: 'center' })],
  [onRim(158.9), H([-18, -36], [-21, -80])],
];
const MIRROR: Record<number, number> = { 0: 2, 8: 3, 7: 4, 6: 5 };
const flip = (p: Pick<Spot, 'x' | 'y'>): Pick<Spot, 'x' | 'y'> => ({ x: [1 - p.x[0], -p.x[1]], y: p.y });

const REF = { w: 374, h: 600 };
const meets = (a: number[], b: number[], gap = 0) => Math.min(a[2], b[2]) - Math.max(a[0], b[0]) > -gap && Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > -gap;
const around = (x: number, y: number, hw: number, hh: number) => [x - hw, y - hh, x + hw, y + hh];
function toward(x: number, y: number): Pick<Spot, 'cards' | 'bet'> {
  const mx = REF.w / 2, my = at(MIDDLE, REF.h), d = Math.hypot(mx - x, my - y), ux = (mx - x) / d, uy = (my - y) / d;
  const logo = around(0, 0, LOGO / 2 + 2, LOGO / 2 + 2), text = [-28, LOGO / 2 + 4, 28, LOGO / 2 + 4 + TEXT_H];
  let t = 30;
  while (meets(around(ux * t, uy * t, 32, 26), text, 2) || meets(around(ux * t, uy * t, 30, 20), logo)) t++;
  const cards = around(ux * t, uy * t, 30, 20);
  let u = t;
  while (meets(around(ux * u, uy * u, 24, 9), cards, 4) || meets(around(ux * u, uy * u, 24, 9), text, 4) || meets(around(ux * u, uy * u, 24, 9), logo, 4)) u++;
  return { cards: [Math.round(ux * t), Math.round(uy * t)], bet: [Math.round(ux * u), Math.round(uy * u)] };
}
const withHands = (p: Pick<Spot, 'x' | 'y'>): Spot => ({ ...p, ...toward(at(p.x, REF.w), at(p.y, REF.h)) });

export function seatSpots(n: number): Spot[] {
  if (n !== 9) {
    return Array.from({ length: n }, (_, i) => withHands(onRim((360 / n) * i - (n % 2 ? 0 : 180 / n))));
  }
  return Array.from({ length: 9 }, (_, i) => {
    const m = MIRROR[i], [p, h] = NINE[(m ?? i) - 1];
    return m === undefined ? { ...p, ...h } : { ...flip(p), cards: [-h.cards[0], h.cards[1]], bet: [-h.bet[0], h.bet[1]], ...(h.bubble && { bubble: { ...h.bubble, x: -h.bubble.x } }) };
  });
}

export const MIDDLE: Lin = [0.5, (FELT.top - FELT.bottom) / 2 + 6];

export const TEXT_H = 28;
export function seatBox(spot: Spot) {
  const c = spot.cards, half = LOGO / 2, x = TEXT_BOX;
  const l = Math.min(-36, c[0] - 33, x[0]), r = Math.max(36, c[0] + 33, x[2]), t = Math.min(-half - 4, c[1] - 27, x[1]), b = Math.max(half + 4, c[1] + 27, x[3]);
  return { left: l, top: t, width: r - l, height: b - t };
}
export const TEXT_BOX = [-28, LOGO / 2 + 4, 28, LOGO / 2 + 4 + TEXT_H] as const;
export const CHIP = { w: 44, h: 16 } as const;
export const CHIP_TOP = LOGO / 2 - 13;
export function bubbleAt(spot: Spot): Bubble {
  if (spot.bubble) return spot.bubble;
  if (spot.y[0] === 0 && spot.y[1] < LOGO) return { x: LOGO / 2 + 6, top: -20, align: 'left' };
  if (spot.cards[1] >= 0) return { x: 0, top: -LOGO / 2 - 24, align: 'center' };
  return { x: 0, top: LOGO / 2 + 18, align: 'center' };
}

export function seatLabel(name: string): string {
  const words = name.split(' ');
  const size = words.find(w => /^[A-Z]?\d+(\.\d+)?B$/.test(w));
  if (size) return size;
  const rest = words.slice(1).filter(w => !/^\d+(\.\d+)*$/.test(w));
  return rest.length ? rest.join(' ') : name;
}

export function seatPlace(spot: Spot) {
  const b = seatBox(spot);
  return {
    style: { left: css([spot.x[0], spot.x[1] + b.left]), top: css([spot.y[0], spot.y[1] + b.top]), width: b.width, height: b.height },
    logo: [-b.left, -b.top] as const,
  };
}
