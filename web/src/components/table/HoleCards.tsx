"use client";

import { motion } from "motion/react";
import Card from "@/components/Card";
import { CARD_CLASS } from "@/lib/sizes";

const FACE_DOWN = ['', ''];

export default function HoleCards({ cards, hand, landAt, size }: { cards: string[] | undefined; hand: number; landAt: number[] | undefined; size: 'phone' | 'desk' }) {
  const cardClass = CARD_CLASS[size];
  return (
    <div data-hole className="flex flex-row items-center shrink-0 gap-s1">
      {cards?.length ? cards.map((card, i) => (
        <motion.div key={`${hand}-${card}-${i}`} initial={landAt ? { opacity: 0 } : false} animate={{ opacity: 1 }} transition={{ duration: 0.1, delay: landAt?.[i] ?? 0 }}>
          <Card value={card} className={cardClass} />
        </motion.div>
      )) : FACE_DOWN.map((card, i) => <Card key={i} value={card} className={cardClass} />)}
    </div>
  );
}
