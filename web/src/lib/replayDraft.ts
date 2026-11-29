'use client';

import { useSyncExternalStore } from 'react';

let on: boolean | undefined;
export const replayDraft = (): boolean => {
  if (typeof window === 'undefined') return false;
  on ??= new URLSearchParams(location.search).get('replay') === 'a';
  return on;
};
const noSub = () => () => {};
export const useReplayDraft = () => useSyncExternalStore(noSub, replayDraft, () => false);
