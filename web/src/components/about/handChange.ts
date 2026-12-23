import { useLayoutEffect } from 'react';
import type { WhyChange } from '@/components/about/whyPlay';
import { WHY_SWITCH_MS } from '@/lib/whyReplay';

const FADED = ':scope > :not([data-why-table]), [data-why-table] :is([data-seat], [data-felt] > *, [data-bet], [data-reasoning-panel] > *, [data-caption] > *, [data-why-source])';
const FADE_OUT: Keyframe[] = [{ filter: 'opacity(0)' }];
const FADE_IN: Keyframe[] = [{ filter: 'opacity(0)' }, { filter: 'opacity(1)' }];

type Frame = React.RefObject<HTMLElement | null>;
const fadeAll = (el: HTMLElement, frames: Keyframe[], timing: KeyframeAnimationOptions) => [...el.querySelectorAll(FADED)].map(e => e.animate(frames, timing));

export function useOldHandFadesOut(frame: Frame, leaves: boolean, send: (e: WhyChange) => void) {
  useLayoutEffect(() => {
    if (!leaves || !frame.current) return;
    const anims = fadeAll(frame.current, FADE_OUT, { duration: WHY_SWITCH_MS.out, easing: 'ease-in', fill: 'forwards' });
    Promise.all(anims.map(a => a.finished)).then(() => send({ kind: 'cleared' }), () => {});
    return () => anims.forEach(a => a.cancel());
  }, [frame, leaves, send]);
}

export function useNewHandFadesIn(frame: Frame, arrived: number) {
  useLayoutEffect(() => {
    if (!arrived || !frame.current) return;
    const anims = fadeAll(frame.current, FADE_IN, { duration: WHY_SWITCH_MS.in, easing: 'ease-out' });
    return () => anims.forEach(a => a.cancel());
  }, [frame, arrived]);
}

const fades = ({ effect }: Animation) => effect instanceof KeyframeEffect && effect.getComputedTiming().iterations !== Infinity && effect.getKeyframes().some(k => k.opacity !== undefined);

export function useTableShownAtOnce(frame: Frame, round: number) {
  useLayoutEffect(() => {
    frame.current?.querySelector('[data-why-table]')?.getAnimations({ subtree: true }).filter(fades).forEach(a => a.finish());
  }, [frame, round]);
}
