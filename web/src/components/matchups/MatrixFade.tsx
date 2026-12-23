import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { GLIDE_MS } from '@/lib/glide';
import { prefersReducedMotion } from '@/lib/layout';

const LAYER = 'col-start-1 row-start-1 isolate flex flex-col min-h-0 min-w-0';
type Layer = { value: string; key: number };
export type TileFigures = [fit: boolean, setFit: (fit: boolean) => void];

function useFadeIn(over: Layer | null, landed: () => void) {
  const top = useRef<HTMLDivElement>(null), under = useRef<HTMLDivElement>(null), land = useRef(landed);
  useLayoutEffect(() => { land.current = landed; });
  useLayoutEffect(() => {
    const el = top.current;
    if (!over || !el) return;
    let start = 0, frame = 0;
    const tick = (now: number) => {
      start ||= now;
      const shown = 1 - (1 - Math.min(1, (now - start) / GLIDE_MS)) ** 2;
      if (shown < 0.999) {
        el.style.opacity = String(shown);
        frame = requestAnimationFrame(tick);
        return;
      }
      if (under.current) under.current.style.visibility = 'hidden';
      el.style.opacity = '';
      land.current();
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [over]);
  return { top, under };
}

export default function MatrixFade({ value, glides, tile, render }: { value: string; glides: (from: string, to: string) => boolean; tile: boolean; render: (value: string, tileFigures: TileFigures) => React.ReactNode }) {
  const [now, setNow] = useState({ value, key: 0, tile }), [old, setOld] = useState<Layer | null>(null);
  const [fits, setFits] = useState(false), tileFigures = useMemo<TileFigures>(() => [fits, setFits], [fits]);
  const { top, under } = useFadeIn(old, () => setOld(null));
  if (value !== now.value || tile !== now.tile) {
    const swaps = tile === now.tile && !glides(now.value, value);
    setNow({ value, key: swaps ? now.key + 1 : now.key, tile });
    if (swaps) setOld(tile || prefersReducedMotion() ? null : { value: now.value, key: now.key });
  }
  return (
    <div className="grid flex-1 min-h-0 min-w-0">
      {old && <div key={old.key} ref={under} aria-hidden inert className={LAYER}>{render(old.value, tileFigures)}</div>}
      <div key={now.key} ref={top} className={`${LAYER} ${old ? 'bg-white' : ''}`} style={old ? { opacity: 0 } : undefined}>{render(now.value, tileFigures)}</div>
    </div>
  );
}
