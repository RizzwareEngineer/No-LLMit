export const checkVisible = (el: Partial<Pick<Element, 'checkVisibility'>>, options: CheckVisibilityOptions) => el.checkVisibility?.(options) ?? true;
export const intersectingNow = (entries: readonly Pick<IntersectionObserverEntry, 'isIntersecting'>[]) => entries.at(-1)?.isIntersecting ?? false;
