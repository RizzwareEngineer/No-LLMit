import type { CSSProperties } from "react";

export const SEATS_AT = { top: [0, 1, 2], left: [8, 7], right: [3, 4], bottom: [6, 5] } as const;

const across = (seats: readonly number[], edge: CSSProperties) => seats.map((seat, i) => ({ seat, style: { ...edge, left: `${((i + 0.5) / seats.length) * 100}%`, transform: 'translateX(-50%)' } }));
const down = (seats: readonly number[], edge: CSSProperties) => seats.map((seat, i) => ({ seat, style: { ...edge, top: `${((i + 0.5) / seats.length) * 100}%`, transform: 'translateY(-50%)' } }));

export const BETS_AT: readonly { seat: number; style: CSSProperties }[] = [
  ...across(SEATS_AT.top, { top: 8 }), ...across(SEATS_AT.bottom, { bottom: 8 }),
  ...down(SEATS_AT.left, { left: 10 }), ...down(SEATS_AT.right, { right: 10 }),
];
