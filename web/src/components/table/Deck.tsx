"use client";

import { memo } from "react";
import { motion } from "motion/react";
import { RIFFLE } from "@/lib/sound";
import { HOLE_CARD, PHONE_CARD } from "@/lib/sizes";
import type { DeckPhase } from "@/lib/tableMotion";
import { CARD_BACK } from "@/lib/tokens";

const SIZE = { phone: PHONE_CARD, desk: HOLE_CARD } as const;

export default function Deck({ phase, size }: { phase: DeckPhase; size: 'phone' | 'desk' }) {
  const { w, h } = SIZE[size];
  return (
    <motion.div data-deck={phase} className="relative" style={{ width: w, height: h }} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.2 }}>
      {Array.from({ length: RIFFLE.cards }, (_, k) => <RiffleCard key={k} k={k} spread={Math.round((34 * w) / 44)} />)}
    </motion.div>
  );
}

const RiffleCard = memo(function RiffleCard({ k, spread }: { k: number; spread: number }) {
  const side = k % 2 ? 1 : -1;
  const at = (s: number) => s / RIFFLE.length;
  const fall = RIFFLE.start + k * RIFFLE.gap;
  const lean = (((k * 7) % 5) - 2) * 1.5;
  return (
    <motion.div
      className={`absolute inset-0 ${CARD_BACK}`}
      style={{ zIndex: k, y: -k * 0.5 }}
      animate={{ x: [0, side * spread, side * spread, 0, 0, 0], rotate: [0, side * 8, side * 8, lean, lean, 0] }}
      transition={{ duration: RIFFLE.length, times: [0, at(RIFFLE.start - 0.04), at(fall), at(fall + RIFFLE.land), at(RIFFLE.square), 1], ease: 'easeInOut' }}
    />
  );
});
