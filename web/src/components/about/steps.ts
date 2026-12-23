export type Step = 1 | 2 | 3 | 4;
export type Picture = 'table' | 'dataset' | 'stats';

export type StepInfo = { title: string } & ({ n: 1 | 2; picture: 'table'; detail: string } | { n: 3; picture: 'dataset'; detail: null } | { n: 4; picture: 'stats'; detail: null });

export const STEPS: readonly StepInfo[] = [
  { n: 1, title: 'Same prompts for every model.', picture: 'table', detail: 'See the prompts' },
  { n: 2, title: 'One standard reply from each model.', picture: 'table', detail: 'See the reply' },
  { n: 3, title: 'Every hand goes into an open dataset.', picture: 'dataset', detail: null },
  { n: 4, title: 'Every hand benchmarks each model.', picture: 'stats', detail: null },
];

export const stepInfo = (n: Step): StepInfo => STEPS[n - 1];

export const STEP_MS = 10_000;
export const nextStep = (s: Step): Step => ((s % STEPS.length) + 1) as Step;

export type Loop = { live: Step; pinned: Step | null };
export const LOOP_START: Loop = { live: 1, pinned: null };
export type LoopEvent = { kind: 'tick' } | { kind: 'click'; step: Step } | { kind: 'pin'; step: Step };

export function loopAfter(l: Loop, e: LoopEvent): Loop {
  switch (e.kind) {
    case 'tick': return l.pinned === null ? { live: nextStep(l.live), pinned: null } : l;
    case 'click': return l.pinned === e.step ? { live: e.step, pinned: null } : { ...l, pinned: e.step };
    case 'pin': return l.pinned === e.step ? l : { ...l, pinned: e.step };
  }
}

export const loopShows = (l: Loop): Step => l.pinned ?? l.live;
export const loopRuns = (l: Loop, how: boolean, onScreen: boolean, visible: boolean) => l.pinned === null && how && onScreen && visible;
