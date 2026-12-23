import { useState } from 'react';
import type { Frame } from './frame';
import type { Drawn } from './glide';
import { type Line, type Span, lerp, valueAt } from './lines';
import type { Pointed } from './PointedHand';

type At = { hand: number; name: string };

const inside = (hand: number, [from, to]: Span) => Math.min(Math.max(hand, from), to);

export function usePointedHand(frame: Frame, [first, last]: Span, shown: Drawn[], won: Map<string, Line>) {
  const [at, setAt] = useState<At | null>(null);
  const seen: Span = [Math.max(first, frame.hands[0]), Math.min(last, frame.hands[1])];
  const valuesAt = (hand: number) => shown.flatMap(({ name }) => {
    const value = valueAt(won.get(name)!, hand);
    return value === null ? [] : [{ name, value }];
  });
  const pointed: Pointed | null = at && { hand: at.hand, values: valuesAt(at.hand).sort((a, b) => b.value - a.value) };
  return {
    pointed,
    name: at?.name,
    leave: () => setAt(null),
    point(share: number, y: number) {
      const hand = Math.round(inside(lerp(...frame.hands, share), seen));
      const nearest = valuesAt(hand).reduce((best, { name, value }) => {
        const away = Math.abs(frame.y(value) - y);
        return away < best.away ? { name, away } : best;
      }, { name: '', away: Infinity });
      setAt({ hand, name: nearest.name });
    },
    step(by: 1 | -1, fallback: string) {
      const ends: Span = [Math.ceil(seen[0]), Math.floor(seen[1])], hands = Math.max(1, Math.round((ends[1] - ends[0]) / 40));
      setAt({ hand: at ? inside(at.hand + by * hands, ends) : by < 0 ? ends[1] : ends[0], name: at?.name || fallback });
    },
  };
}
