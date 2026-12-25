type Pressed = Pick<KeyboardEvent, 'key' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>;

const PAGE_KEYS: Record<string, 1 | -1> = { ArrowDown: 1, ArrowRight: 1, PageDown: 1, ArrowUp: -1, ArrowLeft: -1, PageUp: -1 };

export const isSideways = (key: string) => key === 'ArrowLeft' || key === 'ArrowRight';

export function pageKey({ key, altKey, ctrlKey, metaKey, shiftKey }: Pressed): 1 | -1 | null {
  if (altKey || ctrlKey || metaKey) return null;
  if (key === ' ') return shiftKey ? -1 : 1;
  return shiftKey ? null : PAGE_KEYS[key] ?? null;
}
