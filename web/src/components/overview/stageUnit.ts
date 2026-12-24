export const UNIT_BOXES = ['stage', 'status'] as const;
export type UnitBox = (typeof UNIT_BOXES)[number];
export const unitBoxAttr = (box: UnitBox) => `data-unit-${box}`;
const CLIP_BLEED: Record<UnitBox, number> = { stage: 8, status: 4 };
export const clipOf = (box: UnitBox) => `inset(-${CLIP_BLEED[box]}px 0px)`;

export const ZOOM_MS = 360, TEXT_IN_MS = 300, TEXT_OUT_MS = 120, PAUSE_MS = 120;
export const SLIDE_MS = 380;
const SLIDE_GAP: Record<UnitBox, number> = { stage: 48, status: 16 };
export const SLIDE_EASE = 'cubic-bezier(0.65, 0, 0.35, 1)';

type Push = { out: [string, string]; in: [string, string] };
export function pushOf([right, down]: readonly [number, number], box: UnitBox, w: number, h: number): Push {
  const x = right * (w + SLIDE_GAP[box]), y = down * (h + SLIDE_GAP[box]);
  const at = (a: number, b: number) => (a === 0 && b === 0 ? 'none' : `translate(${a}px, ${b}px)`);
  return { out: ['none', at(-x, -y)], in: [at(x, y), 'none'] };
}
