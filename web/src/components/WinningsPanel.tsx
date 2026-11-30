"use client";

import { motion } from "motion/react";
import { CaretDown, CaretUp } from "@phosphor-icons/react";
import LLMLogo from "@/components/LLMLogo";
import { PlayerState } from "@/lib/api";
import { formatAmount, useAmountTexts, useBigBlind } from "@/lib/amounts";
import { Held } from "@/components/ui";
import { useRememberedBox } from "@/lib/boxes";
import { MUTED } from "@/lib/stats";
import FitName from "@/components/FitName";
import { rankByWinnings } from '@/lib/sorting';

interface WinningsPanelProps {
  players: PlayerState[];
}

export default function WinningsPanel({ players }: WinningsPanelProps) {
  const bb = useBigBlind();
  const [box, size, attrs] = useRememberedBox<HTMLDivElement>('pnl', players.length > 0);
  return (
    <div 
      ref={box}
      {...attrs}
      data-pnl={players.length ? 'table' : 'placeholder'}
      className="flex flex-col relative w-full bg-white flex-1 rounded overflow-hidden"
      style={{ boxShadow: 'rgba(15, 15, 15, 0.1) 0px 0px 0px 1px, rgba(15, 15, 15, 0.1) 0px 2px 4px', ...size }}
    >
      <div className="flex items-start justify-between p-3 border-b border-notion">
        <div className="flex flex-col">
          <h2 className="text-body leading-4 font-medium uppercase tracking-wider max-md:text-title max-md:leading-8 max-md:font-bold max-md:normal-case max-md:tracking-normal" style={{ color: 'rgb(55, 53, 47)' }}>Profits & Losses</h2>
        </div>
        {bb && <span data-unit className="text-body leading-4 font-medium uppercase tracking-wider" style={{ color: MUTED }}>BB</span>}
      </div>
      <div className="flex-1 overflow-auto md:overflow-clip">
        {players.length > 0 ? <Rankings players={players} /> : <Placeholder />}
      </div>
    </div>
  );
}

function RankingItem({ player, rank }: { player: PlayerState; rank: number }) {
  const bb = useBigBlind();
  const winnings = player.winnings || 0;
  const color = winnings > 0 ? 'rgb(15, 123, 108)' : winnings < 0 ? 'rgb(200, 50, 50)' : MUTED;
  const sign = winnings > 0 ? '+' : winnings < 0 ? '−' : '';
  const texts = useAmountTexts(Math.abs(winnings), false);

  return (
    <div className="flex flex-row items-center gap-1 p-2 px-2">
      <span className="text-body min-w-3.5 font-bold tabular-nums shrink-0" style={{ color: MUTED }}>{rank}.</span>
      <LLMLogo model={player.name} size={18} />
      <div className="flex-1 min-w-0">
        <FitName name={player.name} className="text-body font-bold" style={{ color: 'rgb(55, 53, 47)' }} />
      </div>
      <div className="flex flex-row items-center gap-0.5 shrink-0 text-body font-bold tabular-nums" style={{ color }}>
        {winnings > 0 && <CaretUp size={10} weight="bold" aria-hidden />}
        {winnings < 0 && <CaretDown size={10} weight="bold" aria-hidden />}
        <Held now={sign + formatAmount(Math.abs(winnings), bb, false)} all={texts.map(t => sign + t)} align="end" nowProps={{ 'data-chips': Math.abs(winnings) }} />
      </div>
    </div>
  );
}

function Placeholder() {
  return (
    <ol aria-hidden className="flex flex-col divide-y divide-black/10">
      {Array.from({ length: 9 }, (_, i) => (
        <li key={i} className="flex flex-row items-center gap-1 p-2 px-2">
          <span className="text-body min-w-3.5 font-bold tabular-nums shrink-0" style={{ color: MUTED }}>{i + 1}.</span>
          <span className="size-[18px] shrink-0 rounded bg-black/5" />
          <span className="flex-1 min-w-0 text-body font-bold"><span className="inline-block w-24 h-3 align-middle rounded bg-black/5" /></span>
          <span className="text-body font-bold tabular-nums" style={{ color: MUTED }}>–</span>
        </li>
      ))}
    </ol>
  );
}

function Rankings({ players }: { players: PlayerState[] }) {
  const ranked = rankByWinnings(players);

  return (
    <ol className="flex flex-col divide-y divide-black/10">
      {ranked.map((player, index) => (
        <motion.li key={player.id} layout transition={{ duration: 0.3 }}>
          <RankingItem player={player} rank={index + 1} />
        </motion.li>
      ))}
    </ol>
  );
}
