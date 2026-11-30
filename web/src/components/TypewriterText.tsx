"use client";

import { useState, useEffect } from "react";
import { typedSoFar, typingMs } from "@/lib/stream";

interface TypewriterTextProps {
  text: string;
  turn: string;
  whole?: boolean;
}

let pace = 1;
export const setTypingPace = (p?: number) => { pace = p || 1; };
let began: { key: string; at: number } | null = null;

export default function TypewriterText({ text, turn, whole = false }: TypewriterTextProps) {
  const full = text.trim();
  const [n, setN] = useState(() => {
    if (typeof window === "undefined") return 0;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return full.length + 1;
    if (whole) { began = { key: turn, at: -1e9 }; return full.length + 1; }
    const now = performance.now(), at = typedSoFar(full, turn, began, now, pace);
    if (at === 0) began = { key: turn, at: now };
    return at;
  });

  useEffect(() => {
    if (n > full.length) return;
    const id = setTimeout(() => setN(n + 1), typingMs(full.length, pace));
    return () => clearTimeout(id);
  }, [n, full.length]);

  if (!full) return <span>…</span>;

  return (
    <span>
      {full.slice(0, n)}
      {n <= full.length && <span>▌</span>}
    </span>
  );
}
