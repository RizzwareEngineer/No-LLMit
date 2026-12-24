import { useLayoutEffect } from 'react';
import { MINI_CHROME } from '@/components/profiles/Profiles';
import { useTiles } from '@/components/paging/tileMoves';
import { remember, remembered } from '@/lib/boxes';

const NAMES = [
  { width: '--prof-w', names: '#stats-panel tbody th [translate=no]', beside: MINI_CHROME },
  { width: '--mu-names', names: '#pairwise-panel [data-row-name] [translate=no]', beside: 5 },
];

export function useNameWidths(room: React.RefObject<HTMLElement | null>, stats: unknown, drawn: boolean) {
  const small = useTiles(s => s.tile === null);
  useLayoutEffect(() => {
    if (!small) return;
    let live = true;
    const measure = () => {
      if (!live) return;
      for (const { width, names, beside } of NAMES) {
        const found = drawn ? [...document.querySelectorAll<HTMLElement>(names)] : [];
        const px = found.length ? Math.max(...found.map(e => e.scrollWidth)) + beside : remembered(width)?.[0];
        if (found.length) remember(width, px!, 0);
        if (px) room.current?.style.setProperty(width, `${px}px`);
      }
    };
    measure();
    document.fonts?.ready.then(measure);
    return () => { live = false; };
  }, [room, stats, drawn, small]);
}
