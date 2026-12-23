import { useLayoutEffect, useRef } from 'react';
import { modelColor } from '@/lib/families';
import { netColor } from '@/lib/stats';
import { TEXT, TIP_SHADOW } from '@/lib/tokens';
import { type Frame, inFrame } from './frame';
import type { Units } from './units';

const BESIDE = 12;

export type Pointed = { hand: number; values: { name: string; value: number }[] };

export function Crosshair({ frame, pointed: { hand, values }, hot }: { frame: Frame; pointed: Pointed; hot?: string }) {
  const x = frame.x(hand);
  return (
    <g pointerEvents="none">
      <line x1={x} x2={x} y1={frame.top} y2={frame.bottom} stroke="rgba(55, 53, 47, 0.55)" strokeDasharray="3 3" />
      {values.map(({ name, value }) => (
        <circle key={name} cx={x} cy={inFrame(frame, frame.y(value))} r={name === hot ? 4.5 : 3} fill={modelColor(name)} stroke="white" strokeWidth={1} />
      ))}
    </g>
  );
}

export function Tooltip({ frame, pointed: { hand, values }, hot, units }: { frame: Frame; pointed: Pointed; hot?: string; units: Units }) {
  const ref = useRef<HTMLDivElement>(null);
  const x = frame.x(hand), { full, unit, text } = frame;
  useLayoutEffect(() => {
    const el = ref.current!, width = el.offsetWidth;
    const left = x + BESIDE + width <= full.width - frame.rightAir ? x + BESIDE : x - BESIDE - width;
    el.style.left = `${Math.max(frame.left, Math.min(left, full.width - width - 4))}px`;
  });
  return (
    <div
      ref={ref}
      aria-hidden
      className="absolute z-10 pointer-events-none rounded bg-white tabular-nums"
      style={{ fontSize: text, padding: `${8 * unit}px ${10 * unit}px`, top: frame.top, left: Math.min(x + BESIDE, full.width - 4), boxShadow: TIP_SHADOW }}
    >
      <div className="font-bold mb-s1" style={{ color: TEXT }}>Hand {hand.toLocaleString('en-US')}</div>
      {values.map(({ name, value }) => (
        <div key={name} className={`flex items-center gap-s2 whitespace-nowrap ${name === hot ? 'font-bold' : ''}`} style={{ color: TEXT, lineHeight: `${20 * unit}px` }}>
          <span aria-hidden className="inline-block w-2.5 h-2.5 rounded-full" style={{ background: modelColor(name) }} />
          <span className="flex-1 min-w-0">{name}</span>
          <span className="pl-s4" style={{ color: netColor(value) }}>{units.text(value)} {units.name}</span>
        </div>
      ))}
    </div>
  );
}

export function spokenHand({ hand, values: [leader, ...rest] }: Pointed, hot: string | undefined, { text, name }: Units) {
  if (!leader) return '';
  const also = hot && hot !== leader.name ? `; ${hot} ${text(rest.find(r => r.name === hot)?.value ?? 0)} ${name}` : '';
  return `Hand ${hand}: ${leader.name} leads at ${text(leader.value)} ${name}${also}.`;
}
