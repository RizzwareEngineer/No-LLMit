export type Scrolled = { from: number; width: number; whole: number; edge: number; columns: { left: number; right: number }[] };

const WIDEST = 32, NARROWEST = 8;

export function fadeWidth({ from, width, whole, edge, columns }: Scrolled) {
  if (from + width >= whole - 1) return 0;
  const cut = columns.find(c => c.right > edge + 1);
  return cut ? Math.min(WIDEST, Math.max(NARROWEST, edge - cut.left)) : WIDEST;
}
