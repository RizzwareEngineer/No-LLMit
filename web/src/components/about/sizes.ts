import type { CSSProperties } from 'react';
import { CONTROL } from '@/lib/controls';
import { SPACE } from '@/lib/spacing';
import { BAR_H, CAPTION_H, REASON_H } from '@/lib/stageFit';
import { TABLE_W } from '@/lib/tableSizes';

export const ABOUT_ROOM = BAR_H + SPACE.s4 + SPACE.s3;
export const TABLE_CHROME = { above: CONTROL.md.h + SPACE.s1, below: SPACE.s3 + CAPTION_H } as const;
export const FADE_MS = 300;

const TABLE = { w: TABLE_W, h: 535 }, STEPS_MIN_W = 400, MARGIN = 2 * SPACE.s4;
const TABS_H = CONTROL.md.h + SPACE.s6;
const FRAME_CHROME = TABS_H + TABLE_CHROME.above + TABLE_CHROME.below;
const WHY_EXTRA = CONTROL.md.h + SPACE.s3 + REASON_H - CAPTION_H;

export function aboutSizes(room: number) {
  const roomBesideSteps = `var(--col-w, 1328px) / var(--k, 1) - ${STEPS_MIN_W + SPACE.s8 + MARGIN}px`;
  return {
    '--fade-ms': `${FADE_MS}ms`,
    '--about-room': `calc(100svh / var(--k, 1) - ${room}px)`,
    '--about-fw': `calc((var(--about-room) - ${FRAME_CHROME + MARGIN}px) * ${TABLE.w / TABLE.h})`,
    '--about-frame-w': `min(var(--about-fw), ${roomBesideSteps})`,
    '--about-h': `min(var(--about-room) - ${MARGIN}px, ${FRAME_CHROME}px + var(--about-frame-w) * ${TABLE.h / TABLE.w})`,
    '--about-why-h': `min(var(--about-room), var(--about-h) + ${WHY_EXTRA}px)`,
    '--about-panel-h': `calc(var(--about-h) - ${TABS_H}px)`,
  } as CSSProperties;
}
