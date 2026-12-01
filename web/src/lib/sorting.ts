import type { PlayerState } from '@/lib/api';
import type { ModelStats } from '@/lib/stats';

export type ProfileSort = { key: string; desc: boolean };
type Value = (m: ModelStats) => number | null;

export const PROFILE_VALUES = {
  hands: m => m.hands,
  bb100: m => m.bb100,
  aiev_bb100: m => m.aiev_bb100,
  vpip: m => m.vpip,
  pfr: m => m.pfr,
  three_bet: m => m.three_bet,
  af: m => m.af,
  cbet: m => m.cbet,
  fold_to_cbet: m => m.fold_to_cbet,
  wtsd: m => m.wtsd,
  wsd: m => m.wsd,
  fold_when_check_free: m => m.fold_when_check_free,
  miss_rate: m => m.miss_rate ?? null,
} as const satisfies Record<string, Value>;

export type ProfileKey = keyof typeof PROFILE_VALUES;
export const PROFILE_KEYS = Object.keys(PROFILE_VALUES) as ProfileKey[];
export const LOWER_IS_BETTER: readonly ProfileKey[] = ['fold_when_check_free', 'miss_rate'];
export const DEFAULT_PROFILE_SORT: ProfileSort = { key: 'bb100', desc: true };

const valueOf = (key: string): Value => (Object.hasOwn(PROFILE_VALUES, key) ? PROFILE_VALUES[key as ProfileKey] : PROFILE_VALUES.bb100);

export function sortProfiles(models: readonly ModelStats[], sort: ProfileSort): ModelStats[] {
  const value = valueOf(sort.key);
  return [...models].sort((a, b) => {
    const va = value(a), vb = value(b);
    if (va === null || vb === null) return (va === null ? 1 : 0) - (vb === null ? 1 : 0);
    return (sort.desc ? -1 : 1) * (va - vb);
  });
}

export const nextProfileSort = (sort: ProfileSort, key: string): ProfileSort =>
  sort.key === key ? { key, desc: !sort.desc } : { key, desc: !LOWER_IS_BETTER.includes(key as ProfileKey) };

export const ariaSortOf = (sort: ProfileSort, key: string, sortable: boolean) =>
  sort.key === key ? (sort.desc ? 'descending' : 'ascending') : sortable ? 'none' : undefined;

export function matchupOrder(models: readonly ModelStats[], seats: readonly string[] = []) {
  const seat = (m: ModelStats) => { const i = seats.indexOf(m.name); return i < 0 ? seats.length : i; };
  const played = models.filter(m => m.hands > 0).sort((a, b) => b.bb100 - a.bb100);
  return [...played, ...models.filter(m => !(m.hands > 0)).sort((a, b) => seat(a) - seat(b))];
}

export const rankByWinnings = <P extends Pick<PlayerState, 'winnings'>>(players: readonly P[]) => [...players].sort((a, b) => (b.winnings || 0) - (a.winnings || 0));
