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
