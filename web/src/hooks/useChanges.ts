'use client';

import { useState } from 'react';

type Figures = Record<string, number | string>;
function diffValues(prev: Figures, next: Figures) {
  const out = new Map<string, number>();
  for (const k in next) {
    const a = prev[k], b = next[k];
    if (k in prev && b !== a) out.set(k, typeof a === 'number' && typeof b === 'number' ? b - a : NaN);
  }
  return out;
}

const sameValues = (a: Figures, b: Figures) =>
  Object.keys(a).length === Object.keys(b).length && Object.keys(b).every(k => a[k] === b[k]);

export function useChanges(values: Figures, basis?: string) {
  const [s, setS] = useState({ prev: values, deltas: new Map<string, number>(), seq: 0, basis });
  if (s.basis !== basis) {
    const next = { ...s, prev: values, basis };
    setS(next);
    return next;
  }
  if (!sameValues(s.prev, values)) {
    const deltas = diffValues(s.prev, values);
    const next = deltas.size ? { prev: values, deltas, seq: s.seq + 1, basis } : { ...s, prev: values };
    setS(next);
    return next;
  }
  return s;
}
