import { useEffectEvent, useLayoutEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { prefersReducedMotion } from '@/lib/layout';
import { type Move, directionOf } from '@/lib/overviewMachine';
import { type Copy, dropCopies, pushOut, takeCopies } from './copies';
import type { Overview } from './useWay';
import { playZoom } from './zoom';

export function useMoves({ way: { move }, change }: Overview, rows: readonly (readonly string[])[], stage: React.RefObject<HTMLElement | null>, overview: React.RefObject<HTMLElement | null>) {
  const copies = useRef<Copy[]>([]);
  const play = useEffectEvent(({ phase, from, to }: Move, on: HTMLElement) => {
    if (prefersReducedMotion()) return [];
    if (phase === 'push') return pushOut(copies.current, directionOf(rows, from!, to!));
    return phase === 'leave' ? [] : playZoom(phase, (from ?? to)!, on, overview.current);
  });
  useLayoutEffect(() => {
    if (!move || !stage.current) return;
    if (move.phase === 'leave') {
      copies.current = prefersReducedMotion() ? [] : takeCopies();
      change({ kind: 'done' });
      return;
    }
    const running = play(move, stage.current);
    if (!running.length) { change({ kind: 'land' }); return; }
    let live = true;
    const end = (kind: 'done' | 'land') => () => { if (live) flushSync(() => change({ kind })); };
    Promise.all(running.map(a => a.finished)).then(end('done'), end('land'));
    return () => {
      live = false;
      running.forEach(a => a.cancel());
      dropCopies(copies.current);
      copies.current = [];
    };
  }, [move, change, stage]);
}
