export const digitsAs = (text: string) => text.replace(/\d/g, '8');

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
