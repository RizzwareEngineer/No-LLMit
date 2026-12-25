import { useEffect, useEffectEvent, useRef } from 'react';
import { skipReplay, useReplay } from '@/components/replay/replayPlayer';
import { type Span, lerp } from './lines';
import { useSinceLast } from './useSinceLast';
import { moveWindow, zoomAround } from './window';

export type Zoom = { hands: Span; window: Span | null; set: React.Dispatch<React.SetStateAction<Span | null>> };

export function useZoom(hands: Span, allowed: boolean): Zoom {
  const inside = (window: Span | null) => (allowed && window ? moveWindow(hands, window, 0) : null);
  const [asked, set] = useSinceLast<Span | null>(null, was => (inside(was) ? was : null));
  return { hands, window: inside(asked), set };
}

type ZoomTail = { last: number; abs: number };

const ZOOM_TAIL_MS = 150;

export const zoomed = (t: number): ZoomTail => ({ last: t, abs: Infinity });

export function zoomTail(z: ZoomTail, t: number, dy: number): [ZoomTail, boolean] {
  const abs = Math.abs(dy);
  if (t - z.last >= ZOOM_TAIL_MS || abs > z.abs) return [{ last: -Infinity, abs: 0 }, false];
  return [{ last: t, abs }, true];
}

type SafariGesture = Event & { scale: number; clientX: number };
const SAFARI = ['gesturestart', 'gesturechange', 'gestureend'];

function useWheelZoom(plot: React.RefObject<HTMLElement | null>, on: boolean, touched: () => boolean, zoomBy: (clientX: number, factor: number) => void) {
  const zoom = useEffectEvent(zoomBy);
  const fingersDown = useEffectEvent(touched);
  useEffect(() => {
    const el = plot.current;
    if (!el || !on) return;
    let tail: ZoomTail = { last: -Infinity, abs: 0 }, safari = false, scale = 1;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) {
        const [next, held] = zoomTail(tail, e.timeStamp, e.deltaY);
        tail = next;
        if (held) e.preventDefault();
        return;
      }
      e.preventDefault();
      tail = zoomed(e.timeStamp);
      if (safari) return;
      const by = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      zoom(e.clientX, Math.exp(Math.min(50, Math.max(-50, by)) / 100));
    };
    const gesture = (e: Event) => {
      e.preventDefault();
      const g = e as SafariGesture;
      if (e.type === 'gesturestart') [safari, scale] = [true, 1];
      else if (e.type === 'gestureend') safari = false;
      else if (!fingersDown()) { zoom(g.clientX, scale / g.scale); scale = g.scale; }
    };
    el.addEventListener('wheel', wheel, { passive: false });
    SAFARI.forEach(t => el.addEventListener(t, gesture));
    return () => { el.removeEventListener('wheel', wheel); SAFARI.forEach(t => el.removeEventListener(t, gesture)); };
  }, [plot, on]);
}

type Pinch = { apart: number; hand: number; width: number };
type Drag = { clientX: number; window: Span; moved: boolean };

export function useZoomGestures(plot: React.RefObject<HTMLElement | null>, on: boolean, zoom: Zoom, shown: Span, shareAt: (clientX: number) => number, leaveHand: () => void) {
  const { hands, window, set } = zoom, replaying = useReplay(p => p < 1);
  const fingers = useRef(new Map<number, [x: number, y: number]>());
  const pinch = useRef<Pinch | null>(null);
  const drag = useRef<Drag | null>(null);
  const shareInside = (clientX: number) => Math.min(1, Math.max(0, shareAt(clientX)));

  useWheelZoom(plot, on, () => fingers.current.size > 0, (clientX, factor) => {
    if (replaying) return skipReplay();
    const share = shareInside(clientX);
    set(was => {
      const [from, to] = was ?? shown;
      return zoomAround(hands, lerp(from, to, share), share, (to - from) * factor);
    });
  });

  const pinchTo = ([ax, ay]: [number, number], [bx, by]: [number, number]) => {
    leaveHand();
    if (replaying) return skipReplay();
    const apart = Math.max(24, Math.hypot(bx - ax, by - ay)), share = shareInside((ax + bx) / 2);
    const start = (pinch.current ??= { apart, hand: lerp(...shown, share), width: shown[1] - shown[0] });
    set(zoomAround(hands, start.hand, share, (start.width * start.apart) / apart));
  };

  return {
    down(e: React.PointerEvent) {
      if (e.pointerType === 'touch') {
        fingers.current.set(e.pointerId, [e.clientX, e.clientY]);
        if (fingers.current.size > 1) { leaveHand(); return false; }
      } else if (window && e.button === 0 && !(e.target as Element).closest('button')) {
        drag.current = { clientX: e.clientX, window, moved: false };
        e.currentTarget.setPointerCapture(e.pointerId);
      }
      return true;
    },
    move(e: React.PointerEvent) {
      if (e.pointerType === 'touch') {
        if (!fingers.current.has(e.pointerId)) return false;
        fingers.current.set(e.pointerId, [e.clientX, e.clientY]);
        const [a, b, more] = fingers.current.values();
        if (b && !more) pinchTo(a, b);
        return false;
      }
      if (!(e.buttons & 1)) drag.current = null;
      const held = drag.current;
      if (!held || !(held.moved ||= Math.abs(e.clientX - held.clientX) > 3)) return true;
      leaveHand();
      const [from, to] = held.window;
      set(moveWindow(hands, held.window, (shareAt(held.clientX) - shareAt(e.clientX)) * (to - from)));
      return false;
    },
    up(e: React.PointerEvent) {
      fingers.current.delete(e.pointerId);
      if (fingers.current.size < 2) pinch.current = null;
      drag.current = null;
    },
  };
}
