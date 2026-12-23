export type Held<T> = { shown: T; on: boolean; wake: number };

export function heldAfter<T>(was: Held<T>, live: T, on: boolean): Held<T> {
  if (!on) return was.on ? { ...was, on } : was;
  if (was.on && was.shown === live) return was;
  const wakes = !was.on && was.shown !== live;
  return { shown: live, on, wake: was.wake + (wakes ? 1 : 0) };
}
