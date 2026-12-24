import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { replaySpeed } from '@/components/replay/replayPlayer';
import { playSound } from '@/lib/sound';
import { EASE } from '@/lib/tokens';
import { createBursts } from './bursts';
import type { End, PlacedEnd } from './frame';
import type { Overtake, Race } from './race';

const SHAKE = { ms: 600, em: 0.23 }, LEAD_SHAKE = { ms: 760, em: 0.46 };
const SWINGS = [0, -1, 0.8, -0.55, 0.3, -0.1, 0];
const POP_MS = 640, SWAP_MS = 600;

type Ref = React.RefObject<HTMLElement | null>;
const labelsIn = (plot: Ref) => [...plot.current!.querySelectorAll<HTMLElement>('[data-pill]')];

function shake(label: HTMLElement, lead: boolean) {
  const { ms, em } = lead ? LEAD_SHAKE : SHAKE;
  label.getAnimations().forEach(a => a.id.startsWith('pill-shake') && a.cancel());
  label.animate(SWINGS.map(swing => ({ translate: `${swing * em}em 0`, easing: 'ease-out' })), { duration: ms / replaySpeed(), id: lead ? 'pill-shake-lead' : 'pill-shake' });
}

const pop = (tip: Element) => tip.animate(
  [{ transform: 'none' }, { transform: 'scale(1.6)', offset: 0.35 }, { transform: 'none' }],
  { duration: POP_MS / replaySpeed(), easing: EASE, id: 'tip-pop' },
);

export function useShakeAndPop(plot: Ref, { order, overtakes }: Race) {
  const show = useEffectEvent((overtakes: Overtake[]) => {
    const labels = labelsIn(plot);
    const shakeLabel = (name: string, lead: boolean) => { const label = labels[order.indexOf(name)]; if (label) shake(label, lead); };
    for (const { winner, loser, lead } of overtakes) {
      shakeLabel(winner, lead);
      shakeLabel(loser, false);
      const tip = plot.current!.querySelector(`[data-tip="${CSS.escape(winner)}"]`);
      if (tip) pop(tip);
    }
  });
  useEffect(() => show(overtakes), [overtakes]);
}

export function useBurstAndSound(layer: Ref, overtakes: Overtake[], ends: End[], racers: string) {
  const [bursts] = useState(createBursts);
  useLayoutEffect(() => bursts.follow(layer.current, new Map(ends.map(e => [e.name, e]))));
  useEffect(() => {
    const winners = new Map<string, boolean>();
    for (const { winner, lead, visible } of overtakes) if (visible) winners.set(winner, winners.get(winner) || lead);
    if (!winners.size) return;
    bursts.add(winners);
    if (replaySpeed() === 1) playSound([...winners.values()].some(Boolean) ? 'lead' : 'overtake');
  }, [bursts, overtakes]);
  useEffect(() => {
    bursts.clear();
    return bursts.clear;
  }, [bursts, racers]);
}

export function useLabelSwaps(plot: Ref, ends: PlacedEnd[], height: number, still: boolean) {
  const last = useRef(new Map<string, { place: number; top: number }>());
  useLayoutEffect(() => {
    const labels = labelsIn(plot);
    ends.forEach(({ name, labelY: top }, place) => {
      const was = last.current.get(name);
      if (still || !was || was.place === place || Math.abs(was.top - top) <= height / 2) return;
      const start = { transform: `translateY(${was.top - top}px)` }, end = { transform: 'none' };
      labels[place].animate(was.top < top ? [start, { opacity: 0.2, offset: 0.5 }, end] : [start, end], { duration: SWAP_MS / replaySpeed(), easing: EASE, id: 'pill-swap' });
    });
    last.current = new Map(ends.map(({ name, labelY }, place) => [name, { place, top: labelY }]));
  });
}
