'use client';

import { useSyncExternalStore } from 'react';

// Replay as a mode of the whole Stats screen (owner, 2026-11-28: "the replay happens for all three stats modules"; draft A
// picked 2026-11-29): ?replay=a puts one bar on the Stats screen, above the tiles, that turns into the transport (round
// 13: the owner chose the top; the foot and its &bar switch are gone, so any &bar shows the same). Without the switch, or
// with any other value (?replay=b, the dropped draft), the page is as it was: Replay in Trends (false).
let on: boolean | undefined;
export const replayDraft = (): boolean => {
  if (typeof window === 'undefined') return false;
  on ??= new URLSearchParams(location.search).get('replay') === 'a';
  return on;
};
const noSub = () => () => {};
export const useReplayDraft = () => useSyncExternalStore(noSub, replayDraft, () => false);
