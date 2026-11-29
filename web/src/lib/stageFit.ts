export function stageScale(W: number, H: number, chrome: number, sw: number, sh: number): [number, number] {
  const FLOOR = 0.75, CAP = 1.25;
  let s = Math.min(W / sw, (H - chrome) / sh), k = 1;
  if (s < FLOOR) {
    k = Math.floor(Math.min(W / (FLOOR * sw), H / (chrome + FLOOR * sh)) * 10000) / 10000;
    s = FLOOR;
  }
  return [Math.floor(Math.min(CAP, s) * 1000) / 1000, k];
}
