export type UnitPart =
  | 'table' | 'profits' | 'usage' | 'caption'
  | 'hand' | 'stakes' | 'clock'
  | 'dpad' | 'title' | 'play' | 'about'
  | 'live' | 'units' | 'sound' | 'stats';

export const SLIDING_UNIT = {
  stage: ['table', 'profits', 'usage', 'caption'],
  status: ['hand', 'stakes', 'clock'],
} as const satisfies Record<string, readonly UnitPart[]>;

export const FIXED_PARTS = ['dpad', 'title', 'play', 'about', 'live', 'units', 'sound', 'stats'] as const satisfies readonly UnitPart[];

export type UnitBox = keyof typeof SLIDING_UNIT;
export const UNIT_BOXES = Object.keys(SLIDING_UNIT) as UnitBox[];
export const unitBoxAttr = (box: UnitBox) => `data-unit-${box}`;
export const unitBoxOf = (part: UnitPart): UnitBox | null => UNIT_BOXES.find(b => (SLIDING_UNIT[b] as readonly UnitPart[]).includes(part)) ?? null;
export const slides = (part: UnitPart) => unitBoxOf(part) !== null;
export const CLIP_BLEED: Record<UnitBox, number> = { stage: 8, status: 4 };
export const clipOf = (box: UnitBox) => `inset(-${CLIP_BLEED[box]}px 0px)`;

export const SLIDE_MS = 380;
export const SLIDE_GAP: Record<UnitBox, number> = { stage: 48, status: 16 };
export const SLIDE_EASE = 'cubic-bezier(0.65, 0, 0.35, 1)';

export type Push = { out: [string, string]; in: [string, string] };
export function pushOf(v: readonly [number, number], box: { w: number; h: number }, gap = SLIDE_GAP.stage): Push {
  const x = v[0] * (box.w + gap), y = v[1] * (box.h + gap);
  const at = (a: number, b: number) => (a === 0 && b === 0 ? 'none' : `translate(${a}px, ${b}px)`);
  return { out: ['none', at(-x, -y)], in: [at(x, y), 'none'] };
}

export const slideKind = (reduced: boolean): 'push' | 'swap' => (reduced ? 'swap' : 'push');
