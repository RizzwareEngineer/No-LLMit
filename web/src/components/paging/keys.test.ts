import { expect, it } from 'vitest';
import { pageKey } from './keys';

const press = (key: string, held: Partial<Record<'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey', boolean>> = {}) => pageKey({ key, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...held });

it('pages with the arrows, Page Up, Page Down and Space, back with Shift and Space, and never with another key held', () => {
  for (const key of ['ArrowDown', 'ArrowRight', 'PageDown', ' ']) expect(press(key), key).toBe(1);
  for (const key of ['ArrowUp', 'ArrowLeft', 'PageUp']) expect(press(key), key).toBe(-1);
  expect(press(' ', { shiftKey: true })).toBe(-1);
  expect(press('PageDown', { shiftKey: true })).toBeNull();
  for (const held of ['altKey', 'ctrlKey', 'metaKey'] as const) for (const key of ['ArrowDown', ' ']) expect(press(key, { [held]: true }), `${held} ${key}`).toBeNull();
  expect(press('Enter')).toBeNull();
});
