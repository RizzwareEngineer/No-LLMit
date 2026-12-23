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

export type ScreenRoom = { room: number; ahead: number | null };
export type WheelInput = {
  t: number;
  dx: number;
  dy: number;
  px: number;
  inside: () => boolean;
  room: () => ScreenRoom;
};

export type WheelAction =
  | { kind: 'native' }
  | { kind: 'hold' }
  | { kind: 'scroll'; by: number }
  | { kind: 'snap'; by: number }
  | { kind: 'page'; dir: 1 | -1 };

export const WHEEL = { lockMs: 700, tailMs: 200, pauseMs: 120, accMs: 300, pageAt: 12, freshRises: 3, freshAbs: 8, reverseAbs: 10, sideways: 3 } as const;

export const wheelStart = (): WheelState => ({ lockUntil: 0, lockDir: 0, insideUntil: 0, lastAbs: 0, lastT: 0, rises: 0, riseAt: -1, armedAt: 0, acc: 0, accDir: 0 });

const swept = (s: WheelState, t: number): WheelState => ({ ...s, insideUntil: t + WHEEL.tailMs, acc: 0 });

function wheelFelt(s: WheelState, { t, dy, px }: WheelInput, dir: 1 | -1): WheelState {
  const abs = Math.abs(dy), paused = t - s.lastT;
  const rising = abs > s.lastAbs;
  const riseAt = !rising || s.rises ? s.riseAt : paused > WHEEL.pauseMs || s.lastAbs <= 2 ? t : -1;
  const acc = (paused > WHEEL.accMs || dir !== s.accDir ? 0 : s.acc) + px;
  return { ...s, rises: rising ? s.rises + 1 : 0, riseAt, lastAbs: abs, lastT: t, acc, accDir: dir };
}

const isFresh = ({ rises, lastAbs, riseAt, armedAt }: WheelState) => rises >= WHEEL.freshRises && lastAbs >= WHEEL.freshAbs && riseAt > armedAt;

export function wheelStep(s: WheelState, e: WheelInput): [WheelState, WheelAction] {
  const { t, dx, dy } = e;
  if (Math.abs(dy) <= Math.abs(dx)) return [s, { kind: Math.abs(dx) < WHEEL.sideways || t < s.lockUntil ? 'hold' : 'native' }];
  const dir = dy > 0 ? 1 : -1;
  const n = wheelFelt(s, e, dir);
  const fresh = isFresh(n);
  if (t < n.lockUntil && !fresh && (dir === n.lockDir || n.lastAbs < WHEEL.reverseAbs)) {
    return [{ ...n, lockUntil: Math.max(n.lockUntil, t + WHEEL.tailMs), acc: 0 }, { kind: 'hold' }];
  }
  if (e.inside()) return [{ ...n, acc: 0 }, { kind: 'native' }];
  const { room, ahead } = e.room(), sweeping = t < n.insideUntil;
  if (room > 1) return [{ ...swept(n, t), armedAt: sweeping ? n.armedAt : t }, { kind: 'scroll', by: dir * Math.min(e.px, room) }];
  const enough = n.acc >= WHEEL.pageAt;
  if (ahead !== null && (!sweeping || fresh) && enough) {
    return [{ ...n, lockUntil: t + WHEEL.lockMs, armedAt: t, lockDir: dir, acc: 0 }, { kind: 'snap', by: ahead }];
  }
  if (sweeping && !fresh) return [swept(n, t), { kind: 'hold' }];
  if (!enough) return [n, { kind: 'hold' }];
  return [{ ...n, armedAt: t, lockDir: dir, acc: 0 }, { kind: 'page', dir }];
}

export const wheelPaged = (s: WheelState, t: number, moved: boolean): WheelState => ({ ...s, lockUntil: moved ? t + WHEEL.lockMs : 0 });

export function screenRoom({ top, bottom }: { top: number; bottom: number }, stops: () => number[], h: number, dir: number): ScreenRoom {
  if (bottom - top <= h + 8) return { room: 0, ahead: null };
  let room = dir > 0 ? bottom - h : -top, ahead: number | null = null;
  for (const t of stops()) {
    if (dir > 0 && t > -1) room = Math.min(room, t - h);
    if (dir < 0 && t < h + 1) room = Math.min(room, -t);
    if (dir > 0 && t > 1 && t <= h + 1) ahead = Math.min(ahead ?? t, t);
  }
  return { room: Math.max(0, room), ahead };
}

const LINE_PX = 40;
export const wheelPx = ({ deltaY, deltaMode }: Pick<WheelEvent, 'deltaY' | 'deltaMode'>, h: number) => Math.abs(deltaY) * (deltaMode === 1 ? LINE_PX : deltaMode === 2 ? h : 1);

export type ZoomTail = { last: number; abs: number };
export const ZOOM_TAIL_MS = 150;
export const zoomed = (t: number): ZoomTail => ({ last: t, abs: Infinity });
export function zoomTail(z: ZoomTail, t: number, dy: number): [ZoomTail, boolean] {
  const abs = Math.abs(dy);
  if (t - z.last >= ZOOM_TAIL_MS || abs > z.abs) return [{ last: -Infinity, abs: 0 }, false];
  return [{ last: t, abs }, true];
}
