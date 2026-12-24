'use client';

import { useRef, useState } from 'react';
import { useFillIn } from '@/lib/boxes';

export function useFirstFillIn<T extends HTMLElement>(fillIn: boolean, filled = true) {
  const ref = useRef<T>(null);
  const [atFirst] = useState(fillIn);
  useFillIn(ref, atFirst && filled);
  return ref;
}
