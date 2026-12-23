import { PHONE_CARD } from '@/lib/tableSizes';

export type Lin = readonly [frac: number, px: number];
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
const SEAT_1: Spot = { ...onRim(0), cards: [0, 86], bet: [0, 133] };
const SEAT_2: Spot = { ...onRim(37.94), cards: [-14, 82], bet: [-9, 112] };
const SEAT_3: Spot = { ...onRim(72.56), cards: [-24, 83], bet: [-60, 48], bubble: { x: 5, top: LOGO / 2 + 18, align: 'center' } };
const SEAT_4: Spot = { ...onRim(126.92), cards: [-18, -34], bet: [-86, -45], bubble: { x: 12, top: LOGO / 2 + 18, align: 'center' } };
const SEAT_5: Spot = { ...onRim(158.9), cards: [-18, -36], bet: [-21, -80] };
const mirrored = ({ x, y, cards, bet, bubble }: Spot): Spot => ({ x: [1 - x[0], -x[1]], y, cards: [-cards[0], cards[1]], bet: [-bet[0], bet[1]], ...(bubble && { bubble: { ...bubble, x: -bubble.x } }) });
export const SEAT_SPOTS: readonly Spot[] = [mirrored(SEAT_2), SEAT_1, SEAT_2, SEAT_3, SEAT_4, SEAT_5, mirrored(SEAT_5), mirrored(SEAT_4), mirrored(SEAT_3)];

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
