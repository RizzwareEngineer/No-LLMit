import type { PlayerStatePayload } from './contract';
import type { ModelStats, ProfileKey } from './stats';

export type ProfileSort = { key: ProfileKey; desc: boolean };
export const LOWER_IS_BETTER: readonly ProfileKey[] = ['fold_when_check_free', 'miss_rate'];
export const DEFAULT_PROFILE_SORT: ProfileSort = { key: 'bb100', desc: true };

export function sortProfiles(models: readonly ModelStats[], sort: ProfileSort): ModelStats[] {
  return [...models].sort((a, b) => {
    const va = a[sort.key], vb = b[sort.key];
    if (va === null || vb === null) return (va === null ? 1 : 0) - (vb === null ? 1 : 0);
    return (sort.desc ? -1 : 1) * (va - vb);
  });
}

export const nextProfileSort = (sort: ProfileSort, key: ProfileKey): ProfileSort =>
  sort.key === key ? { key, desc: !sort.desc } : { key, desc: !LOWER_IS_BETTER.includes(key) };

export const ariaSortOf = (sort: ProfileSort, key: ProfileKey, sortable: boolean) =>
  sort.key === key ? (sort.desc ? 'descending' : 'ascending') : sortable ? 'none' : undefined;

export function matchupOrder(models: readonly ModelStats[], seats: readonly string[] = []) {
  const seat = (m: ModelStats) => { const i = seats.indexOf(m.name); return i < 0 ? seats.length : i; };
  const played = models.filter(m => m.hands > 0).sort((a, b) => b.bb100 - a.bb100);
  return [...played, ...models.filter(m => !(m.hands > 0)).sort((a, b) => seat(a) - seat(b))];
}

export const rankByWinnings = <P extends Pick<PlayerStatePayload, 'winnings'>>(players: readonly P[]) => [...players].sort((a, b) => (b.winnings || 0) - (a.winnings || 0));
