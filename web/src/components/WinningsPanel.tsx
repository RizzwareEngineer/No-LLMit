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
  // No state yet: a blank box at its size (a phone's is as tall as its rows: remembered).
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
          {/* Phones: a Stats window's title, as Trends, Profiles and Matchups (the desktop sidebar keeps its small label). */}
          <h2 className="text-body leading-4 font-medium uppercase tracking-wider max-md:text-title max-md:leading-8 max-md:font-bold max-md:normal-case max-md:tracking-normal" style={{ color: 'rgb(55, 53, 47)' }}>Profits & Losses</h2>
        </div>
        {/* In big blinds the column's unit sits here, so the rows stay as narrow as in chips and no name is cut shorter. */}
        {bb && <span data-unit className="text-body leading-4 font-medium uppercase tracking-wider" style={{ color: MUTED }}>BB</span>}
      </div>
      {/* The desktop's never scrolls (its nine rows fit the table's height at every fit), so a row re-ranking (motion's
          layout slide, a table change) never gives it a scrollbar for the slide's length (owner, round 9). */}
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
    // The name takes all the row the rank, logo and number leave it (owner's audit: names were cut while there was room).
    // 4px between them: at 6px a five-digit figure left "DeepSeek Flash", the shortest form of "DeepSeek V4 Flash",
    // 100px of the 102 it needs (desktop-table-text), and it was cut.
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

// Sorted by winnings. motion's layout animation slides rows to their new rank; not draggable.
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
