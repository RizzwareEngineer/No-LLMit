import { useState } from 'react';

export function useSinceLast<T>(first: T, next: (was: T) => T) {
  const [was, set] = useState(first);
  const now = next(was);
  if (now !== was) set(now);
  return [now, set] as const;
}
