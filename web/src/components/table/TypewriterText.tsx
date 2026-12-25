'use client';

import { useState, useEffect, useLayoutEffect, useRef } from 'react';
import { prefersReducedMotion } from '@/lib/layout';

export const typingMs = (chars: number, pace?: number) => (pace && pace > 0 ? pace : 1) * Math.min(25, 15000 / Math.max(chars, 1));

export const typedSoFar = (text: string, key: string, began: { key: string; at: number } | null, now: number, pace?: number) => {
  if (!key || !began || began.key !== key) return 0;
  return Math.min(text.length + 1, Math.floor((now - began.at) / typingMs(text.length, pace)));
};

interface TypewriterTextProps {
  text: string;
  turn: string;
  whole?: boolean;
  pace?: number;
}

let began: { key: string; at: number } | null = null;

export default function TypewriterText({ text, turn, whole = false, pace }: TypewriterTextProps) {
  const full = text.trim();
  const [start] = useState(() => {
    if (typeof window === 'undefined') return 0;
    if (prefersReducedMotion()) return full.length + 1;
    if (whole) { began = { key: turn, at: -1e9 }; return full.length + 1; }
    const now = performance.now(), at = typedSoFar(full, turn, began, now, pace);
    if (at === 0) began = { key: turn, at: now };
    return at;
  });
  const n = useRef(start);
  const [done, setDone] = useState(start > full.length);
  const box = useRef<HTMLSpanElement>(null), words = useRef<Text | null>(null);
  const draw = useRef(() => {});
  useLayoutEffect(() => {
    draw.current = () => {
      const el = box.current;
      if (!el) return;
      if (!words.current || words.current.parentNode !== el) {
        words.current = document.createTextNode('');
        el.insertBefore(words.current, el.firstChild);
      }
      const shown = full.slice(0, n.current);
      if (words.current.data !== shown) words.current.data = shown;
    };
    draw.current();
  });

  useEffect(() => {
    if (done) return;
    const el = box.current;
    let timer: ReturnType<typeof setTimeout> | undefined, seen = true;
    const step = () => {
      timer = undefined;
      n.current += 1;
      draw.current();
      if (n.current > full.length) { setDone(true); return; }
      if (seen) timer = setTimeout(step, typingMs(full.length, pace));
    };
    const io = el ? new IntersectionObserver(es => {
      const was = seen;
      seen = es[es.length - 1].isIntersecting;
      if (seen === was) return;
      if (!seen) { clearTimeout(timer); timer = undefined; return; }
      n.current = Math.max(n.current, typedSoFar(full, turn, began, performance.now(), pace));
      draw.current();
      if (n.current > full.length) { setDone(true); return; }
      timer = setTimeout(step, typingMs(full.length, pace));
    }) : null;
    if (el) io?.observe(el);
    timer = setTimeout(step, typingMs(full.length, pace));
    return () => { clearTimeout(timer); io?.disconnect(); };
  }, [done, full, turn, pace]);

  if (!full) return <span>…</span>;

  return (
    <span ref={box}>
      {!done && <span>▌</span>}
    </span>
  );
}
