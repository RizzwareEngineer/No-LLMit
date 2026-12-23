export const digitsAs = (t: string, d = '8') => t.replace(/\d/g, d);
export const widestValue = (values: string[], least = '') =>
  digitsAs([least, ...values].reduce((a, b) => (b.length > a.length ? b : a), ''));
export const labelWidth = ({ rank, logo, name, value, gaps }: { rank: number; logo: number; name: number; value: number; gaps: number }) =>
  rank + logo + name + value + gaps;
export const labelRoom = (widths: number[], gap: number, most: number) => Math.min(most, Math.max(0, ...widths) + gap);

export function stack(ps: { x: number; w: number; y: number }[], gap: number, lo: number, hi: number) {
  const out = ps.map(p => Math.min(Math.max(p.y, lo), hi));
  gap = Math.min(gap, (hi - lo) / Math.max(1, ps.length - 1));
  const near = (a: (typeof ps)[number], b: (typeof ps)[number]) => Math.min(1, Math.max(0, (Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) + 4) / 16));
  for (let it = 0, moved = true; moved && it < 40; it++) {
    moved = false;
    for (let i = 0; i < ps.length; i++) {
      for (let j = i + 1; j < ps.length; j++) {
        const d = (gap - (out[j] - out[i])) * near(ps[i], ps[j]);
        if (d < 0.05) continue;
        const up = Math.min(d / 2 + Math.max(0, out[j] + d / 2 - hi), out[i] - lo);
        out[i] -= up;
        out[j] = Math.min(hi, out[j] + d - up);
        moved = true;
      }
    }
  }
  return out;
}
