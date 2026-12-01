export type WheelState = {
  lockUntil: number;
  lockDir: number;
  insideUntil: number;
  lastAbs: number;
  lastT: number;
  rises: number;
  riseAt: number;
  armedAt: number;
  acc: number;
  accDir: number;
};

export type WheelInput = {
  t: number;
  dx: number;
  dy: number;
  px: number;
  inside: () => boolean;
  room: () => { room: number; ahead: number | null };
};

export type WheelAction =
  | { kind: 'native' }
  | { kind: 'hold' }
  | { kind: 'scroll'; by: number }
  | { kind: 'snap'; by: number }
  | { kind: 'page'; dir: 1 | -1 };

export const WHEEL = { lockMs: 700, tailMs: 200, pauseMs: 120, accMs: 300, pageAt: 12, freshRises: 3, freshAbs: 8, reverseAbs: 10, sideways: 3 } as const;

export const wheelStart = (): WheelState => ({ lockUntil: 0, lockDir: 0, insideUntil: 0, lastAbs: 0, lastT: 0, rises: 0, riseAt: -1, armedAt: 0, acc: 0, accDir: 0 });

export function wheelStep(s: WheelState, e: WheelInput): [WheelState, WheelAction] {
  const { t, dx, dy } = e;
  if (Math.abs(dy) <= Math.abs(dx)) return [s, Math.abs(dx) < WHEEL.sideways || t < s.lockUntil ? { kind: 'hold' } : { kind: 'native' }];
  const dir: 1 | -1 = dy > 0 ? 1 : -1, abs = Math.abs(dy);
  let { rises, riseAt } = s;
  if (abs > s.lastAbs) {
    if (!rises) riseAt = t - s.lastT > WHEEL.pauseMs || s.lastAbs <= 2 ? t : -1;
    rises++;
  } else rises = 0;
  const acc = (t - s.lastT > WHEEL.accMs || dir !== s.accDir ? 0 : s.acc) + e.px;
  let n: WheelState = { ...s, rises, riseAt, lastAbs: abs, lastT: t, acc, accDir: dir };
  const fresh = rises >= WHEEL.freshRises && abs >= WHEEL.freshAbs && riseAt > s.armedAt;
  if (t < n.lockUntil && !fresh && (dir === n.lockDir || abs < WHEEL.reverseAbs)) {
    return [{ ...n, lockUntil: Math.max(n.lockUntil, t + WHEEL.tailMs), acc: 0 }, { kind: 'hold' }];
  }
  if (e.inside()) return [{ ...n, acc: 0 }, { kind: 'native' }];
  const { room, ahead } = e.room();
  if (room > 1) {
    n = { ...n, armedAt: t >= n.insideUntil ? t : n.armedAt, insideUntil: t + WHEEL.tailMs, acc: 0 };
    return [n, { kind: 'scroll', by: dir * Math.min(e.px, room) }];
  }
  if (ahead !== null && (t >= n.insideUntil || fresh) && acc >= WHEEL.pageAt) {
    return [{ ...n, lockUntil: t + WHEEL.lockMs, armedAt: t, lockDir: dir, acc: 0 }, { kind: 'snap', by: ahead }];
  }
  if (t < n.insideUntil && !fresh) return [{ ...n, insideUntil: t + WHEEL.tailMs, acc: 0 }, { kind: 'hold' }];
  if (acc < WHEEL.pageAt) return [n, { kind: 'hold' }];
  return [{ ...n, armedAt: t, lockDir: dir, acc: 0 }, { kind: 'page', dir }];
}

export const wheelPaged = (s: WheelState, t: number, moved: boolean): WheelState => ({ ...s, lockUntil: moved ? t + WHEEL.lockMs : 0 });

export type ZoomTail = { last: number; abs: number };
export const ZOOM_TAIL_MS = 150;
export const zoomed = (t: number): ZoomTail => ({ last: t, abs: Infinity });
export function zoomTail(z: ZoomTail, t: number, dy: number): [ZoomTail, boolean] {
  const abs = Math.abs(dy);
  if (t - z.last >= ZOOM_TAIL_MS || abs > z.abs) return [{ last: -Infinity, abs: 0 }, false];
  return [{ last: t, abs }, true];
}
