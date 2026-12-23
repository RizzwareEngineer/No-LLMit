export type ZoomTail = { last: number; abs: number };

const ZOOM_TAIL_MS = 150;

export const zoomed = (t: number): ZoomTail => ({ last: t, abs: Infinity });

export function zoomTail(z: ZoomTail, t: number, dy: number): [ZoomTail, boolean] {
  const abs = Math.abs(dy);
  if (t - z.last >= ZOOM_TAIL_MS || abs > z.abs) return [{ last: -Infinity, abs: 0 }, false];
  return [{ last: t, abs }, true];
}
