"use client";

import { useCallback, useRef, useState } from "react";

export const middleOf = ({ left, top, width, height }: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>) => ({ x: left + width / 2, y: top + height / 2 });

export function useSeatCard() {
  const table = useRef<HTMLDivElement>(null);
  const [card, setCard] = useState<{ seat: number; at: { x: number; y: number } } | null>(null);
  const open = useCallback((seat: number) => {
    if (table.current) setCard({ seat, at: middleOf(table.current.getBoundingClientRect()) });
  }, []);
  const close = useCallback(() => setCard(null), []);
  return { table, card, open, close };
}
