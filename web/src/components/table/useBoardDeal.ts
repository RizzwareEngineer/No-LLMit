"use client";

import { useEffect, useLayoutEffect, useReducer } from "react";
import { boardAfter, boardFrame, boardSounds, nextChange, settledBoard, stepTo } from "@/lib/boardDeal";
import { playSound } from "@/lib/sound";
import { onScreen, rootOf } from "@/components/table/onScreen";

export function useBoardDeal(cards: string[], hand: string, { animate, ended }: { animate: boolean; ended: boolean }, anchor: React.RefObject<HTMLElement | null>) {
  const [last, change] = useReducer(boardAfter, null, () => settledBoard(hand, cards));
  const arrival = { kind: 'cards', hand, cards, animate, ended } as const;
  const run = boardAfter(last, arrival);
  if (run !== last) change(arrival);
  const { steps, now, queued, instantDeals } = run, frame = boardFrame(run);
  useEffect(() => {
    if (instantDeals && onScreen(rootOf(anchor))) playSound('deal');
  }, [instantDeals, anchor]);
  useLayoutEffect(() => {
    if (queued) change({ kind: 'start', at: performance.now() });
  }, [queued]);
  useEffect(() => {
    if (!steps.length) return;
    const next = nextChange(steps, now), wait = next === Infinity ? 0 : Math.max(0, next - performance.now());
    const timer = setTimeout(() => {
      const at = stepTo(now, performance.now(), next, document.hidden);
      if (onScreen(rootOf(anchor))) boardSounds(steps, now, at).forEach(playSound);
      change({ kind: 'tick', at });
    }, wait);
    return () => clearTimeout(timer);
  }, [steps, now, anchor]);
  return frame;
}
