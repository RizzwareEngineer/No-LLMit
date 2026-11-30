export type Anim = { id: number; kind: 'in' | 'out' | 'slideOut' | 'slideIn'; from: string | null; to: string | null; v: readonly [number, number] };

export const targetOf = (param: string | null, keys: readonly string[]) => (param && (!keys.length || keys.includes(param)) ? param : null);

export function nextAnim(id: number, shown: string | null, target: string | null, keys: readonly string[], grid: number | ((key: string) => readonly [number, number] | null)): Anim | null {
  if (shown === target) return null;
  if (shown === null) return { id, kind: 'in', from: null, to: target, v: [0, 0] };
  if (target === null) return { id, kind: 'out', from: shown, to: null, v: [0, 0] };
  const c = typeof grid === 'number' ? Math.max(1, grid) : 1;
  const at = typeof grid === 'number' ? (k: string) => { const i = keys.indexOf(k); return i < 0 ? null : [i % c, Math.floor(i / c)] as const; } : grid;
  const a = at(shown), b = at(target);
  const v = !a || !b ? [1, 0] as const : [Math.sign(b[0] - a[0]), Math.sign(b[1] - a[1])] as const;
  return { id, kind: 'slideOut', from: shown, to: target, v };
}

export const stageKeyOf = (shown: string | null | undefined, anim: Anim | null) =>
  anim ? (anim.kind === 'in' || anim.kind === 'slideIn' ? anim.to : anim.from) : shown ?? null;
