import { useState } from 'react';

export function sameFields<T extends object>(a: T, b: T) {
  const fields = Object.keys(a) as (keyof T)[];
  return fields.length === Object.keys(b).length && fields.every(f => Object.is(a[f], b[f]));
}

export const sameList = <T extends object>(a: readonly T[], b: readonly T[]) => a.length === b.length && a.every((x, i) => sameFields(x, b[i]));

export function useKept<T>(value: T, same: (a: T, b: T) => boolean): T {
  const [held, setHeld] = useState(value);
  if (same(held, value)) return held;
  setHeld(value);
  return value;
}
