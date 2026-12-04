import { useSyncExternalStore } from 'react';
import { isDraftA, noSub } from './layout';

export const checkVisible = (el: Partial<Pick<Element, 'checkVisibility'>>, options: CheckVisibilityOptions) => el.checkVisibility?.(options) ?? true;
export const intersectingNow = (entries: readonly Pick<IntersectionObserverEntry, 'isIntersecting'>[]) => entries.at(-1)?.isIntersecting ?? false;

const onVisibility = (cb: () => void) => { document.addEventListener('visibilitychange', cb); return () => document.removeEventListener('visibilitychange', cb); };
export const useTabVisible = () => useSyncExternalStore(onVisibility, () => document.visibilityState === 'visible', () => true);
export const useDraftA = () => useSyncExternalStore(noSub, isDraftA, () => false);
