import type { AboutScreen } from './statsScreens';

export type Step = 1 | 2 | 3 | 4;
export type Picture = 'table' | 'dataset' | 'stats';
export type Cover = 'side' | 'whole';

export type StepInfo = { n: Step; title: string; picture: Picture; detail: string; sheet: string; cover: Cover };

export const STEPS: readonly StepInfo[] = [
  { n: 1, title: 'Every model gets the same system prompt and user prompt.', picture: 'table', detail: 'See the prompts', sheet: 'The prompts', cover: 'side' },
  { n: 2, title: 'Every model sends back one standard reply.', picture: 'table', detail: 'See the reply', sheet: 'The reply', cover: 'side' },
  { n: 3, title: 'Every hand is recorded in an open-source dataset.', picture: 'dataset', detail: 'See one row', sheet: 'One row of the dataset', cover: 'whole' },
  { n: 4, title: 'Every hand is used to benchmark each model.', picture: 'stats', detail: 'How to read this', sheet: 'How to read this', cover: 'whole' },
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

export const GOOD_TO_KNOW: AboutScreen = 'about-good-to-know';
export const WAITLIST_STEP: Step = 3;
