"use client";

import { createContext, useContext, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { nameForms } from "@/lib/names";

const widthOf = (el: Element) => parseFloat(getComputedStyle(el).width) || 0;

function roomWidth(parent: HTMLElement) {
  let w = widthOf(parent), el: HTMLElement | null = parent;
  for (let i = 0; i < 3 && el; i++, el = el.parentElement) {
    const row = el.parentElement;
    if (!row) break;
    const cs = getComputedStyle(row);
    if (!cs.display.endsWith('flex') || cs.flexDirection !== 'row' || cs.justifyContent !== 'space-between') continue;
    const kids = [...row.children] as HTMLElement[];
    const used = kids.reduce((s, k) => s + widthOf(k), 0) + (parseFloat(cs.columnGap) || 0) * Math.max(0, kids.length - 1);
    w += Math.max(0, widthOf(row) - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - used);
    break;
  }
  return w;
}

export const SeatNameScope = createContext<string | null>(null);
const linkedPicks = new Map<string, Map<object, number>>();
const linkSubs = new Set<() => void>();
const sharePick = (key: string, who: object, pick: number | null) => {
  const picks = linkedPicks.get(key) ?? new Map<object, number>();
  if (pick === null ? !picks.has(who) : picks.get(who) === pick) return;
  if (pick === null) picks.delete(who); else picks.set(who, pick);
  linkedPicks.set(key, picks);
  linkSubs.forEach(f => f());
};
const onLinkedPick = (f: () => void) => { linkSubs.add(f); return () => { linkSubs.delete(f); }; };
const linkedPickOf = (key: string) => Math.max(-1, ...(linkedPicks.get(key)?.values() ?? []));

export default function FitName({ name, className = '', style, linked = false }: { name: string; className?: string; style?: CSSProperties; linked?: boolean }) {
  const box = useRef<HTMLDivElement>(null), forms = useRef<HTMLSpanElement>(null), [who] = useState(() => ({}));
  const all = nameForms(name);
  const [pick, setPick] = useState(0);
  const scope = useContext(SeatNameScope), key = linked && scope !== null ? `${scope}|${name}` : null;
  const shared = useSyncExternalStore(onLinkedPick, () => (key === null ? -1 : linkedPickOf(key)), () => -1);
  useLayoutEffect(() => {
    if (key === null) return;
    sharePick(key, who, pick);
    return () => sharePick(key, who, null);
  }, [key, who, pick]);
  const watch = useRef<ResizeObserver | null>(null);
  useLayoutEffect(() => {
    const parent = box.current?.parentElement, measured = forms.current;
    if (!parent || !measured) return;
    const fit = () => {
      const room = roomWidth(parent), widths = [...measured.children].map(widthOf);
      const i = widths.findIndex(w => w <= room);
      setPick(i < 0 ? widths.length - 1 : i);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(parent);
    watch.current = ro;
    return () => { ro.disconnect(); watch.current = null; };
  }, [name]);
  useLayoutEffect(() => {
    const ro = watch.current, parent = box.current?.parentElement;
    for (let el: HTMLElement | null | undefined = parent, i = 0; ro && el?.parentElement && i < 3; el = el.parentElement, i++) {
      for (const k of el.parentElement.children) if (k !== el) ro.observe(k);
    }
  });
  return (
    <div ref={box} className={`relative truncate ${className}`} style={style} title={name}>
      {all[Math.min(Math.max(pick, shared), all.length - 1)]}
      <span ref={forms} aria-hidden className="invisible absolute left-0 top-0 w-0 overflow-hidden whitespace-nowrap">
        {all.map(f => <span key={f} className="absolute left-0 top-0">{f}</span>)}
      </span>
    </div>
  );
}
