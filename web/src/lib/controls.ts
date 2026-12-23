import { TEXT } from './tokens';
import { TYPE } from './type';

export const CONTROL_BASE = 32;
export const CONTROL_STEP = { sm: 0.75, md: 1, lg: 1.25 } as const;
export type ControlSize = keyof typeof CONTROL_STEP;
export const DPAD_STEP = 0.875;

export const controlHeight = (size: ControlSize) => CONTROL_BASE * CONTROL_STEP[size];
export const CONTROL = {
  sm: { h: controlHeight('sm'), icon: TYPE.body },
  md: { h: controlHeight('md'), icon: TYPE.lead },
  lg: { h: controlHeight('lg'), icon: TYPE.lead },
} as const;
export const CONTROL_BORDER = 1;
export const DPAD_CELL = CONTROL_BASE * DPAD_STEP;
export const DPAD_RADIUS = controlHeight('sm');

const RING = 'outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[rgb(31,111,196)]';
export const PILL = {
  sm: `flex items-center justify-center gap-s1 rounded-full border h-ctl-sm px-s2 text-body leading-5 font-semibold whitespace-nowrap ${RING}`,
  md: `flex items-center justify-center gap-s2 rounded-full border h-ctl px-s3 text-body leading-5 font-semibold whitespace-nowrap shadow-sm ${RING}`,
  lg: `flex items-center justify-center gap-s2 rounded-full border h-ctl-lg px-s4 text-body leading-5 font-semibold whitespace-nowrap shadow-sm ${RING}`,
} as const;
export const SEG_BOX = 'flex shrink-0 w-fit max-w-full h-ctl rounded-ctl p-s1 text-body';
export const SEG_ITEM = 'h-ctl-sm rounded-ctl px-s3 font-semibold';
export const ICON = { sm: CONTROL.sm.icon, md: CONTROL.md.icon, lg: CONTROL.lg.icon } as const;
export const NEXT_BUTTON = `${PILL.lg} bg-white hover:bg-[rgba(55,53,47,0.04)]`;
export const PILL_MIN = 'min-w-28';
export const NEXT_STYLE = { color: TEXT, borderColor: 'rgba(55, 53, 47, 0.2)' };


