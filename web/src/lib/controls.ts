import { TYPE } from './type';

export const CONTROL = {
  sm: { h: 24, icon: TYPE.body },
  md: { h: 32, icon: TYPE.lead },
  lg: { h: 40, icon: TYPE.lead },
} as const;
export const CONTROL_BORDER = 1;
export const DPAD_CELL = 28;
export const DPAD_RADIUS = CONTROL.sm.h;

const RING = 'outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-link';
export const PILL = {
  sm: `flex items-center justify-center gap-s1 rounded-full border h-ctl-sm px-s2 text-body leading-5 font-semibold whitespace-nowrap ${RING}`,
  md: `flex items-center justify-center gap-s2 rounded-full border h-ctl px-s3 text-body leading-5 font-semibold whitespace-nowrap shadow-sm ${RING}`,
  lg: `flex items-center justify-center gap-s2 rounded-full border h-ctl-lg px-s4 text-body leading-5 font-semibold whitespace-nowrap shadow-sm ${RING}`,
} as const;
export const SEG_BOX = 'flex shrink-0 w-fit max-w-full h-ctl rounded-ctl p-s1 text-body bg-ink/6';
export const SEG_ITEM = 'h-ctl-sm rounded-ctl px-s3 font-semibold';
export const NEXT_BUTTON = `${PILL.lg} border-edge bg-white text-ink hover:bg-wash`;
export const PILL_MIN = 'min-w-28';
