"use client";

import { useEffect, useEffectEvent } from "react";
import { onScreen, rootOf } from "@/components/table/onScreen";

export function useOnScreenChange(anchor: React.RefObject<HTMLElement | null>, onChange: (here: boolean) => void) {
  const change = useEffectEvent((here: boolean) => {
    if (!here || onScreen(rootOf(anchor))) onChange(here);
  });
  useEffect(() => {
    const onVisibility = () => change(!document.hidden);
    const seen = new Map<Element, boolean>();
    const io = new IntersectionObserver(entries => {
      for (const e of entries) seen.set(e.target, e.isIntersecting);
      change([...seen.values()].some(Boolean));
    });
    document.addEventListener('visibilitychange', onVisibility);
    rootOf(anchor)?.querySelectorAll('[data-felt]').forEach(felt => io.observe(felt));
    return () => { document.removeEventListener('visibilitychange', onVisibility); io.disconnect(); };
  }, [anchor]);
}
