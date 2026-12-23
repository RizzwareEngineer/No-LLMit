'use client';

import { useEffect, useRef, useState } from 'react';
import type { TableUsage } from '@/lib/contract';
import { formatLocalTime } from '@/lib/time';
import { useFillIn } from '@/lib/boxes';
import { MUTED } from '@/lib/tokens';

export default function SessionProgress({ table }: { table?: TableUsage }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    tick();
    const i = setInterval(tick, 30_000);
    return () => clearInterval(i);
  }, []);

  let fill: number | null = null;
  let closes = '';
  if (now && table?.open && table.opensAt && table.closesAt && now >= table.opensAt && now < table.closesAt) {
    fill = (now - table.opensAt) / (table.closesAt - table.opensAt);
    closes = formatLocalTime(new Date(table.closesAt));
  }

  const ref = useRef<HTMLDivElement>(null);
  useFillIn(ref, fill !== null);
  const bar = (
    <div
      className="h-[2px] w-full rounded-full overflow-hidden"
      style={{ background: 'rgba(55, 53, 47, 0.09)' }}
      role="progressbar"
      aria-label="Today's session"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round((fill ?? 0) * 100)}
    >
      <div
        className="h-full w-full origin-left transition-transform duration-700 ease-out motion-reduce:transition-none"
        style={{ transform: `scaleX(${fill ?? 0})`, background: 'rgb(35, 131, 226)' }}
      />
    </div>
  );
  return (
    <div ref={ref} className="flex items-center gap-s2 min-w-0" style={{ visibility: fill === null ? 'hidden' : undefined }} aria-hidden={fill === null}>
      <div className="w-12 shrink-0">{bar}</div>
      <p className="text-body tabular-nums whitespace-nowrap truncate" style={{ color: MUTED }}>Today&apos;s session · closes {closes}</p>
    </div>
  );
}
