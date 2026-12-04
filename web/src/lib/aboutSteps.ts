export type Step = 1 | 2 | 3 | 4;
export type Picture = 'table' | 'dataset' | 'stats';
export type Cover = 'side' | 'whole';

export type StepInfo = { n: Step; title: string; picture: Picture; detail: string | null; sheet: string | null; cover: Cover };

export const STEPS: readonly StepInfo[] = [
  { n: 1, title: 'Same prompts for every model.', picture: 'table', detail: 'See the prompts', sheet: 'The prompts', cover: 'side' },
  { n: 2, title: 'One standard reply from each model.', picture: 'table', detail: 'See the reply', sheet: 'The reply', cover: 'side' },
  { n: 3, title: 'Every hand goes into an open dataset.', picture: 'dataset', detail: null, sheet: 'One row of the dataset', cover: 'whole' },
  { n: 4, title: 'Every hand benchmarks each model.', picture: 'stats', detail: null, sheet: null, cover: 'whole' },
];

export const stepInfo = (n: Step): StepInfo => STEPS[n - 1];

export type DetailEvent = { kind: 'toggle' | 'close' | 'escape' | 'step'; step: Step };

export function detailAfter(open: Step | null, e: DetailEvent): Step | null {
  switch (e.kind) {
    case 'toggle': return open === e.step ? null : e.step;
    case 'close': case 'escape': return open === e.step ? null : open;
    case 'step': return open === e.step ? open : null;
  }
}

export type Side = 'left' | 'right';
export const sheetSide = (seatX: number | null, frameW: number): Side => (seatX !== null && frameW > 0 && seatX < frameW / 2 ? 'right' : 'left');

export const WAITLIST_STEP: Step = 3;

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
