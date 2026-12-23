export type Pass = { over: string; under: string; lead: boolean };
export function rerank(was: string[], ends: { name: string; v: number }[], gap: number): { order: string[]; passes: Pass[] } {
  const v = new Map(ends.map(e => [e.name, e.v]));
  const kept = new Set(was.filter(n => v.has(n)));
  const order = [...kept, ...ends.filter(e => !kept.has(e.name)).sort((a, b) => b.v - a.v).map(e => e.name)];
  const passes: Pass[] = [], first = order[0];
  for (let i = 1; i < order.length; i++) {
    for (let j = i; j > 0 && v.get(order[j])! > v.get(order[j - 1])! + (kept.has(order[j]) ? gap : 0); j--) {
      const [over, under] = [order[j], order[j - 1]];
      if (kept.has(over) && kept.has(under)) passes.push({ over, under, lead: j === 1 });
      [order[j - 1], order[j]] = [over, under];
    }
  }
  return { order, passes: passes.map(p => ({ ...p, lead: p.lead && p.over === order[0] && p.over !== first })) };
}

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
