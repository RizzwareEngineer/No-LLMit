'use client';

import { useSyncExternalStore } from 'react';

// Replay as a mode of the whole Stats screen (owner, 2026-11-28: "the replay happens for all three stats modules"; draft A
// picked 2026-11-29): ?replay=a puts one bar on the Stats screen that turns into the transport, above the tiles (&bar=top,
// the default) or under them (&bar=foot). Without the switch, or with any other value (?replay=b, the dropped draft), the
// page is as it was: Replay in Trends (null).
export type ReplayBarAt = 'top' | 'foot';
let at: ReplayBarAt | null | undefined;
export const replayDraft = (): ReplayBarAt | null => {
  if (typeof window === 'undefined') return null;
  if (at === undefined) {
    const q = new URLSearchParams(location.search);
    at = q.get('replay') === 'a' ? (q.get('bar') === 'foot' ? 'foot' : 'top') : null;
  }
  return at;
};
const noSub = () => () => {};
export const useReplayDraft = () => useSyncExternalStore(noSub, replayDraft, () => null);
