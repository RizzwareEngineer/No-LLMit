"use client";

import { motion } from "motion/react";
import Card from "@/components/Card";
import { BOARD_DROP, BOARD_MS, type BoardFrame, type SlotPhase } from "@/lib/boardDeal";
import { CARD_CLASS } from "@/lib/sizes";
import { CARD_BACK } from "@/lib/tokens";

const HALF = BOARD_MS.flip / 2000;

function BoardSlot({ i, card, phase, turning, cardClass }: { i: number; card?: string; phase: SlotPhase; turning: boolean; cardClass: string }) {
  const face = phase === 'up' ? 'up' : phase === 'hidden' || !card ? undefined : 'down';
  return (
    <div data-board-slot={i} data-face={face} className={`relative shrink-0 ${cardClass}`} style={{ perspective: 600 }}>
      {phase === 'flying' && <motion.div className={`absolute inset-0 ${CARD_BACK}`} initial={{ y: -BOARD_DROP, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ duration: BOARD_MS.flight / 1000, ease: [0.2, 0.7, 0.3, 1] }} />}
      {phase === 'down' && <div className={`absolute inset-0 ${CARD_BACK}`} />}
      {phase === 'up' && card && (turning ? <>
        <motion.div className={`absolute inset-0 ${CARD_BACK}`} initial={{ rotateY: 0 }} animate={{ rotateY: 90 }} transition={{ duration: HALF, ease: 'easeIn' }} />
        <motion.div className="absolute inset-0" initial={{ rotateY: -90 }} animate={{ rotateY: 0 }} transition={{ duration: HALF, delay: HALF, ease: 'easeOut' }}>
          <Card value={card} className={cardClass} />
        </motion.div>
      </> : <div className="absolute inset-0"><Card value={card} className={cardClass} /></div>)}
    </div>
  );
}

export default function Board({ cards, deal, rises, size }: { cards: string[]; deal: BoardFrame | undefined; rises: (card: string) => boolean; size: 'phone' | 'desk' }) {
  const cardClass = CARD_CLASS[size];
  if (!deal) return cards.map((card, i) => <Card key={`${card}-${i}`} value={card} className={cardClass} rise={rises(card)} />);
  return (
    <div className={`relative flex items-center ${size === 'phone' ? 'gap-s1' : 'gap-s2'}`}>
      {deal.slots.map((phase, i) => <BoardSlot key={`${i}-${cards[i] ?? ''}`} i={i} card={cards[i]} phase={phase} turning={deal.turning.includes(i)} cardClass={cardClass} />)}
    </div>
  );
}
