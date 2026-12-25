'use client';

import { createContext, useContext, useLayoutEffect, useRef, useState } from 'react';
import { shortName } from '@/lib/families';
import { createStore, usePick } from '@/lib/store';

export const SameFormEverywhere = createContext(false);
const NO_NAMES: readonly string[] = [];
const tooLong = createStore(NO_NAMES);
const without = (names: readonly string[], name: string) => names.filter((_, i) => i !== names.indexOf(name));

function useFits(name: string) {
  const probe = useRef<HTMLSpanElement>(null), [fits, setFits] = useState(true);
  useLayoutEffect(() => {
    const [start, whole] = probe.current!.children as HTMLCollectionOf<HTMLElement>;
    const look = () => setFits(whole.offsetTop === start.offsetTop);
    look();
    const watch = new ResizeObserver(look);
    watch.observe(probe.current!);
    return () => watch.disconnect();
  }, [name]);
  return [probe, fits] as const;
}

export default function FitName({ name }: { name: string }) {
  const [probe, fits] = useFits(name), together = useContext(SameFormEverywhere);
  const fitsElsewhere = usePick(tooLong, NO_NAMES, names => !together || !names.includes(name));
  useLayoutEffect(() => {
    if (!together || fits) return;
    tooLong.set([...tooLong.get(), name]);
    return () => tooLong.set(without(tooLong.get(), name));
  }, [together, fits, name]);
  return (
    <>
      {fits && fitsElsewhere ? name : shortName(name)}
      <span ref={probe} aria-hidden className="invisible absolute flex h-0 w-max max-w-[inherit] flex-wrap overflow-hidden [padding:inherit]">
        <span className="h-px" />
        <span data-name={name} className="after:content-[attr(data-name)]" />
      </span>
    </>
  );
}
