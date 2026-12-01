export const checkVisible = (el: Partial<Pick<Element, 'checkVisibility'>>, options: CheckVisibilityOptions) => el.checkVisibility?.(options) ?? true;
