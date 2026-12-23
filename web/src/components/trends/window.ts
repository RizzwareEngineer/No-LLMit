import type { Line, Span } from './lines';

const LEAST_HANDS = 20;

export function zoomAround([first, last]: Span, hand: number, share: number, width: number): Span | null {
  const all = last - first, shown = Math.min(Math.max(width, Math.min(LEAST_HANDS, all)), all);
  if (shown >= all - 1e-9) return null;
  const from = Math.min(Math.max(hand - share * shown, first), last - shown);
  return [from, from + shown];
}

export const moveWindow = (hands: Span, [from, to]: Span, by: number) => zoomAround(hands, from + by, 0, to - from);

export function handsToShow(lines: Line[], lastHands: number, replaying: boolean) {
  const last = Math.max(1, ...lines.map(l => l.at(-1)![0]));
  const every = !(lastHands && lastHands < last);
  const from = Math.max(every || replaying ? 0 : last - lastHands, Math.min(last - 1, ...lines.map(l => l[0][0])));
  return { hands: [from, last] as Span, last: every ? 0 : lastHands };
}

export const replaySpan = ([first, last]: Span, lastHands: number) => lastHands || Math.max(100, Math.round((last - first) * 0.4));
export const replayStart = ([first, last]: Span, span: number) => Math.min(span, Math.max(10, Math.round((last - first) / 15)));

export function replayWindow(lines: Line[], first: number, now: number, span: number, start: number): Span {
  const reached = Math.max(first, ...lines.map(l => Math.min(now, l.at(-1)![0])));
  const least = Math.min(start, span), to = Math.max(reached, first + least);
  return [to - Math.min(span, least + Math.max(0, to - first - least) * 0.75), to];
}
