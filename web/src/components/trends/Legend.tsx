import { useLayoutEffect, useRef } from 'react';
import { motion } from 'motion/react';
import { modelColor } from '@/lib/families';
import { MUTED, TEXT } from '@/lib/tokens';
import { LEGEND_HEIGHT } from './frame';
import { LAYOUT_GLIDE } from './glide';

const GAP = 4;

export function Legend({ lines, onToggle, onPoint, onHeight }: {
  lines: { name: string; on: boolean; inView: boolean }[];
  onToggle: (name: string) => void;
  onPoint: (name?: string) => void;
  onHeight?: React.Dispatch<React.SetStateAction<number>>;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!onHeight || !el) return;
    const observer = new ResizeObserver(() => onHeight(was => (Math.abs(was - el.offsetHeight - GAP) < 1 ? was : el.offsetHeight + GAP)));
    observer.observe(el);
    return () => observer.disconnect();
  }, [onHeight]);
  return (
    <motion.div layout="position" transition={LAYOUT_GLIDE} ref={ref} role="group" aria-label="Lines shown" className="added mt-s1 flex shrink-0 flex-wrap content-center items-center gap-x-s3 gap-y-s1 text-body" style={{ minHeight: LEGEND_HEIGHT - GAP }}>
      {lines.map(({ name, on, inView }) => (
        <button
          key={name}
          onClick={() => onToggle(name)}
          onPointerEnter={() => on && onPoint(name)}
          onPointerLeave={() => onPoint()}
          aria-pressed={on}
          className="flex items-center gap-s2 rounded px-s1 max-md:min-h-6 transition-opacity duration-300 hover:bg-[rgba(55,53,47,0.06)]"
          style={{ color: on ? TEXT : MUTED, textDecoration: on ? undefined : 'line-through', opacity: on && !inView ? 0.4 : 1 }}
        >
          <span aria-hidden className="inline-block w-3 h-[3px] rounded-full" style={{ background: on ? modelColor(name) : 'rgba(55, 53, 47, 0.25)' }} />
          {name}
        </button>
      ))}
    </motion.div>
  );
}
