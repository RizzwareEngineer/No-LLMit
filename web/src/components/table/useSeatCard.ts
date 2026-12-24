'use client';

import { useCallback, useRef, useState } from 'react';
import { type Point, middleOf } from './onScreen';

export function useSeatCard() {
  const table = useRef<HTMLDivElement>(null);
  const [card, setCard] = useState<{ seat: number; at: Point } | null>(null);
  const open = useCallback((seat: number) => {
    if (table.current) setCard({ seat, at: middleOf(table.current.getBoundingClientRect()) });
  }, []);
  const close = useCallback(() => setCard(null), []);
  return { table, card, open, close };
}
