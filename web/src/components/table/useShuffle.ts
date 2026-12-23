"use client";

import { useEffect, useEffectEvent, useRef } from "react";
import { RIFFLE, playSound } from "@/lib/sound";
import { type DeckChange, type Moment, type Pause, type WatchedFrom, shuffleOf, shuffleWait } from "@/lib/tableMotion";
import { onScreen, rootOf } from "@/components/table/onScreen";
import { useOnScreenChange } from "@/components/table/useOnScreenChange";

type Due = { at: string; timer: ReturnType<typeof setTimeout> } | null;
const cancel = (due: { current: Due }) => {
  clearTimeout(due.current?.timer);
  due.current = null;
};

export function useShuffle({ view, epoch, hand, players }: Moment, pause: Pause, reduce: boolean, anchor: React.RefObject<HTMLElement | null>, onDeck: (change: DeckChange) => void) {
  const { ended, dealAt, notice, surface } = pause;
  const watched = useRef<WatchedFrom | null>(null);
  const due = useRef<Due>(null);
  const played = useRef('');
  const shuffle = useEffectEvent((at: string) => {
    due.current = null;
    played.current = at;
    if (!onScreen(rootOf(anchor))) return;
    if (reduce) return playSound('shuffle');
    onDeck({ kind: 'shuffle', at: Date.now(), view, epoch, hand, riffleMs: RIFFLE.length * 1000, dealAt });
    requestAnimationFrame(() => playSound('shuffle'));
  });
  useEffect(() => {
    const next = shuffleOf(watched.current, { view, epoch, hand }, { ended, dealAt, notice, surface }, onScreen(rootOf(anchor)));
    watched.current = next.watched;
    if (due.current?.at === next.at) return;
    cancel(due);
    const wait = next.at && next.at !== played.current ? shuffleWait(dealAt, Date.now(), RIFFLE.length) : -1;
    if (wait >= 0) due.current = { at: next.at, timer: setTimeout(() => shuffle(next.at), wait) };
  }, [players, hand, ended, dealAt, notice, view, epoch, surface, reduce, anchor]);
  useOnScreenChange(anchor, here => {
    if (here) return;
    watched.current = null;
    cancel(due);
  });
  useEffect(() => () => cancel(due), []);
}
