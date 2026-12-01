import { type Dir, neighbourKey } from './tableGrid';

export const DPAD_DIRS: readonly Dir[] = ['up', 'left', 'right', 'down'];
export type DpadTarget = { dir: Dir; key: string | null };

export function dpadOf(rows: readonly (readonly string[])[] | null, key: string | null): DpadTarget[] {
  return DPAD_DIRS.map(dir => ({ dir, key: rows && key ? neighbourKey(rows, key, dir) : null }));
}

const AWAY: Record<Dir, string> = { up: 'above', down: 'below', left: 'to the left', right: 'to the right' };
export const noTableName = (dir: Dir) => `No table ${AWAY[dir]}`;

export const CENTRE = 'All tables';
export type DpadHot = Dir | 'centre' | null;
export const dpadOn = (tables: number, table: boolean) => tables > 1 && table;
export const dpadLabelOf = (targets: readonly { dir: Dir; label: string | null }[], hot: DpadHot) =>
  hot === 'centre' ? CENTRE : targets.find(t => t.dir === hot)?.label ?? null;
export const dpadLabels = (targets: readonly { label: string | null }[]) => [...new Set([CENTRE, ...targets.flatMap(t => (t.label ? [t.label] : []))])];

export const DPAD_CELL = 28;
export const DPAD_BORDER = 1;
export const dpadCell = (zoom = 1, cell = DPAD_CELL) => Math.max(cell, cell / zoom);
export const dpadBox = (cell = DPAD_CELL, border = DPAD_BORDER) => ({ w: 3 * cell + 2 * border, h: 3 * cell + 2 * border });
export const dpadTop = (band: number, h: number) => (band - h) / 2;
export const DPAD_VARS = {
  '--dpad-cell': `max(${DPAD_CELL}px, ${DPAD_CELL}px / var(--zk, 1))`,
  '--dpad-box': `calc(3 * var(--dpad-cell) + ${2 * DPAD_BORDER}px)`,
} as const;
export const dpadTopCss = (band: number) => `calc((${band}px - var(--dpad-box)) / 2)`;

export const DPAD_INK = { on: 'rgb(55, 53, 47)', off: 'rgba(55, 53, 47, 0.22)', face: 'rgb(255, 255, 255)' } as const;
type Rgb = [number, number, number];
const rgba = (c: string): [number, number, number, number] => {
  const [r, g, b, a = 1] = c.match(/[\d.]+/g)!.map(Number);
  return [r, g, b, a];
};
const over = (fg: string, bg: string): Rgb => {
  const [r, g, b, a] = rgba(fg), [R, G, B] = rgba(bg);
  return [r * a + R * (1 - a), g * a + G * (1 - a), b * a + B * (1 - a)];
};
const lum = (c: Rgb) => {
  const [r, g, b] = c.map(v => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export function contrast(fg: string, bg: string) {
  const a = lum(over(fg, bg)), b = lum(over(bg, bg));
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}
