"use client";

import { useEffect, useState } from "react";
import { useBigBlind } from "@/lib/amounts";
import type { DisplayState } from "@/lib/stream";
import { NOTHING_SAID, saidAfter } from "@/components/table/seats";

const BUBBLE_MS = 2000;

export function useSaid(display: DisplayState | null, hand: number) {
  const bb = useBigBlind();
  const [was, setSaid] = useState(NOTHING_SAID);
  const said = saidAfter(was, display, hand, bb), { bubble } = said;
  if (said !== was) setSaid(said);
  useEffect(() => {
    if (!bubble) return;
    const timer = setTimeout(() => setSaid(v => ({ ...v, bubble: null })), BUBBLE_MS);
    return () => clearTimeout(timer);
  }, [bubble]);
  return bubble;
}
