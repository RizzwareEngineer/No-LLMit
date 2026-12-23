import { CARD_COLUMNS, type StatKey } from './columns';
import type { ModelStats } from '@/lib/stats';

export type ProfileSort = { key: StatKey; desc: boolean };
export const DEFAULT_PROFILE_SORT: ProfileSort = { key: 'bb100', desc: true };

export function sortProfiles(models: readonly ModelStats[], { key, desc }: ProfileSort): ModelStats[] {
  return [...models].sort((a, b) => {
    const va = a[key], vb = b[key];
    if (va === null || vb === null) return (va === null ? 1 : 0) - (vb === null ? 1 : 0);
    return (desc ? -1 : 1) * (va - vb);
  });
}

export const nextProfileSort = (sort: ProfileSort, key: StatKey): ProfileSort =>
  ({ key, desc: sort.key === key ? !sort.desc : !CARD_COLUMNS.find(c => c.key === key)!.lowerIsBetter });

export const ariaSortOf = (sort: ProfileSort, key: StatKey, sortable: boolean) =>
  sort.key === key ? (sort.desc ? 'descending' : 'ascending') : sortable ? 'none' : undefined;
