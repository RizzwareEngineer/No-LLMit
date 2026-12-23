import { END_SCREEN } from '@/lib/statsScreens';

export const SNAP = { deliberate: 0.2, reach: 0.8 } as const;

export function snapTop(tops: number[], y: number, from: number | null, h: number): number | null {
  if (!tops.length) return null;
  const nearest = tops.reduce((a, t) => (Math.abs(t - y) < Math.abs(a - y) ? t : a));
  if (from === null || Math.abs(y - from) <= SNAP.deliberate * h) return nearest;
  const ahead = y > from ? tops.filter(t => t >= y - 1) : tops.filter(t => t <= y + 1);
  if (!ahead.length) return nearest;
  const next = y > from ? Math.min(...ahead) : Math.max(...ahead);
  return Math.abs(next - y) <= SNAP.reach * h ? next : nearest;
}

export type Screen = { id: string; top: number; height: number };
export type Stop = { id: string; top: number };
type PageStep = Stop | 'close tile' | null;

const screenAt = (screens: Screen[], y: number) => screens.find(s => Math.abs(s.top - y) < 2);

export function pageStep(screens: Screen[], y: number, h: number, dir: 1 | -1, tileOpen: boolean): PageStep {
  const here = screenAt(screens, y)?.id;
  if (tileOpen && here === 'stats') return 'close tile';
  if (dir > 0 && here === END_SCREEN) return null;
  const next = dir > 0 ? screens.find(s => s.top > y + 1) : screens.findLast(s => s.top < y - 1);
  if (!next) return null;
  const top = dir > 0 ? Math.min(next.top, y + h) : Math.max(next.top, y - h);
  return { id: screenAt(screens, top)?.id ?? '', top };
}

export function restingStop(screens: Screen[], y: number, h: number, min: number, from: number | null): Stop | null {
  const around = screens.find(s => s.top <= y + 1 && y + h <= s.top + s.height + 1);
  if (around && around.top >= min) return { id: around.id, top: y };
  const shown = screens.filter(s => s.top >= min - 1);
  const top = snapTop(shown.map(s => s.top), y, from, h);
  return shown.find(s => s.top === top) ?? null;
}
