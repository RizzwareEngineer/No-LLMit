'use client';

import { motion } from 'motion/react';
import LLMLogo from '@/components/LLMLogo';
import StatsButton from '@/components/StatsButton';
import { Caps } from '@/components/ui';
import { ciTitle, netColor, type ModelStats } from '@/lib/stats';
import { signed } from '@/lib/format';
import { modelColor } from '@/lib/families';
import { RULE } from '@/components/about/content';
import { useLive } from '@/components/about/live';
import { FrameHead } from '@/components/about/dataset';
import { DASH, rankScale } from '@/lib/aboutData';
import { runningTables } from '@/lib/stream';
import { MUTED } from '@/lib/tokens';

const ZERO = 'rgba(55, 53, 47, 0.4)';
const EDGE_FADE = 24;
const NAME_W = 'w-[30%]', VALUE_W = 'w-20', HANDS_W = 'w-24';
const GLIDE = 'motion-safe:transition-[left,width] motion-safe:duration-300 motion-safe:ease-out';
const at = ([lo, hi]: [number, number], v: number) => Math.min(100, Math.max(0, ((v - lo) / (hi - lo)) * 100));
const edgeMask = (l: boolean, r: boolean) => (l || r ? `linear-gradient(to right, ${l ? `transparent, black ${EDGE_FADE}px` : 'black'}, ${r ? `black calc(100% - ${EDGE_FADE}px), transparent` : 'black'})` : undefined);

function RankRow({ name, m, acting, scale, index }: { name: string; m: ModelStats | undefined; acting: boolean; scale: [number, number]; index: number }) {
  const color = modelColor(name);
  const ci = m?.bb100_ci;
  const [l, r] = ci ? [at(scale, ci[0]), at(scale, ci[1])] : [0, 0];
  return (
    <motion.li layout layoutDependency={index} transition={{ duration: 0.3 }} className="flex items-center gap-s2 h-10 text-body tabular-nums">
      <span className={`flex items-center gap-s2 ${NAME_W} shrink-0 min-w-0`}>
        <LLMLogo model={name} size={16} />
        <span translate="no" className="font-bold truncate">{name}</span>
        {acting && <span className="shrink-0" style={{ color: MUTED }}>acting</span>}
      </span>
      <span className="relative flex-1 min-w-0 self-stretch">
        <span aria-hidden className={`absolute inset-y-0 w-px ${GLIDE}`} style={{ left: `${at(scale, 0)}%`, background: ZERO }} />
        {ci && <span aria-hidden className={`absolute top-1/2 -translate-y-1/2 h-1.5 rounded-full ${GLIDE}`}
          style={{ left: `${l}%`, width: `${r - l}%`, background: color, opacity: 0.25, maskImage: edgeMask(ci[0] < scale[0], ci[1] > scale[1]), WebkitMaskImage: edgeMask(ci[0] < scale[0], ci[1] > scale[1]) }} />}
        {m && <span aria-hidden className={`absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ${GLIDE}`} style={{ left: `${at(scale, m.bb100)}%`, background: color }} />}
        {m && ci && <span className="sr-only">{ciTitle(m)}</span>}
      </span>
      <span className={`${VALUE_W} shrink-0 text-right font-bold whitespace-nowrap`} style={{ color: m ? netColor(m.bb100) : MUTED }}>{m ? signed(m.bb100, 1) : DASH}</span>
      <span className={`${HANDS_W} shrink-0 text-right whitespace-nowrap max-md:hidden`} style={{ color: MUTED }}>{m ? `${m.hands.toLocaleString('en-US')} hands` : ''}</span>
    </motion.li>
  );
}

function RankAxis({ scale }: { scale: [number, number] }) {
  const zero = at(scale, 0);
  const far = (v: number) => Math.abs(at(scale, v) - zero) >= 12;
  return (
    <div aria-hidden className="flex gap-s2 h-5 text-small tabular-nums" style={{ color: MUTED }}>
      <span className={`${NAME_W} shrink-0`} />
      <span className="relative flex-1 min-w-0">
        {far(scale[0]) && <span className="absolute left-0">{signed(scale[0], 0)}</span>}
        <span className={`absolute -translate-x-1/2 ${GLIDE}`} style={{ left: `${zero}%` }}>0</span>
        {far(scale[1]) && <span className="absolute right-0">{signed(scale[1], 0)}</span>}
      </span>
      <span className={`${VALUE_W} shrink-0`} />
      <span className={`${HANDS_W} shrink-0 max-md:hidden`} />
    </div>
  );
}

export function StatsView({ acting, seated, onStats }: { acting: string | null; seated: string[]; onStats: () => void }) {
  const { stats, tables } = useLive();
  const running = runningTables(tables).length;
  const byName = new Map(stats?.models.filter(m => m.hands > 0).map(m => [m.name, m]));
  const names = [...new Set(seated)];
  const known = names.flatMap(n => byName.get(n) ?? []).sort((x, y) => y.bb100 - x.bb100);
  const rows = [...known.map(m => m.name), ...names.filter(n => !byName.has(n))];
  const scale = rankScale(known);
  const figures: [string, string][] = [
    ['Hands recorded', stats ? stats.scope.hands.toLocaleString('en-US') : '–'],
    ['Models', stats ? String(stats.models.length) : '–'],
    ['Tables', running ? String(running) : '–'],
  ];
  return (
    <div className="h-full flex flex-col min-h-0">
      <FrameHead>
        <h3 className="caps"><Caps text="bb/100" /></h3>
      </FrameHead>
      <div className="flex-1 min-h-0 flex flex-col justify-center">
        {stats ? rows.length > 0 && <>
          <ol aria-label="bb/100 by seated model, best first" className="flex flex-col shrink-0">
            {rows.map((n, i) => <RankRow key={n} name={n} m={byName.get(n)} acting={n === acting} scale={scale} index={i} />)}
          </ol>
          <RankAxis scale={scale} />
        </> : <div className="flex-1 grid place-items-center text-body" style={{ color: MUTED }}>The stats arrive with the stream.</div>}
      </div>
      <div className="shrink-0 mt-s3 pt-s3 flex flex-wrap items-end justify-between gap-s4" style={{ boxShadow: `inset 0 1px 0 ${RULE}` }}>
        <dl className="flex gap-s8 max-md:gap-s4">
          {figures.map(([k, v]) => (
            <div key={k} className="flex flex-col">
              <dt className="text-body" style={{ color: MUTED }}>{k}</dt>
              <dd className="text-title leading-8 font-bold tabular-nums">{v}</dd>
            </div>
          ))}
        </dl>
        <StatsButton up onClick={onStats} />
      </div>
    </div>
  );
}
