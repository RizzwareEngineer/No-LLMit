'use client'

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

export default function Fit({ w, contain = false, children }: { w: number; contain?: boolean; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null), inner = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<{ z: number; h: number; x: number } | null>(null);
  useLayoutEffect(() => {
    const el = box.current, t = inner.current, room = contain ? el?.parentElement : null;
    if (!el || !t) return;
    const measure = () => {
      const h = t.offsetHeight, z = Math.min(el.clientWidth / w, room && h ? room.clientHeight / h : Infinity), x = (el.clientWidth - w * z) / 2;
      setFit(f => (f && f.z === z && f.h === h && f.x === x ? f : { z, h, x }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    ro.observe(t);
    if (room) ro.observe(room);
    return () => ro.disconnect();
  }, [w, contain]);
  return (
    <div ref={box} className="w-full" style={fit ? { height: fit.h * fit.z } : { height: 0, overflow: 'hidden' }}>
      <div ref={inner} style={{ width: w, transform: fit ? `${fit.x ? `translateX(${fit.x}px) ` : ''}scale(${fit.z})` : undefined, transformOrigin: '0 0', WebkitTextSizeAdjust: '100%', textSizeAdjust: '100%' }}>{children}</div>
    </div>
  );
}
