import { useEffect, useReducer, useState } from 'react';
import { LOOP_START, STEP_MS, loopAfter, loopRuns, loopShows } from '@/lib/aboutSteps';
import { intersectingNow, useTabVisible } from '@/lib/visible';

export function useOnScreen(ref: React.RefObject<Element | null>) {
  const [onScreen, setOnScreen] = useState(false);
  useEffect(() => {
    const io = new IntersectionObserver(es => setOnScreen(intersectingNow(es)));
    io.observe(ref.current!);
    return () => io.disconnect();
  }, [ref]);
  return onScreen;
}

export function useStepLoop(shown: boolean, onScreen: boolean) {
  const [loop, send] = useReducer(loopAfter, LOOP_START);
  const runs = loopRuns(loop, shown, onScreen, useTabVisible());
  useEffect(() => {
    if (!runs) return;
    const t = setTimeout(() => send({ kind: 'tick' }), STEP_MS);
    return () => clearTimeout(t);
  }, [runs, loop.live]);
  return { step: loopShows(loop), held: loop.pinned, send };
}
export type StepLoop = ReturnType<typeof useStepLoop>;
