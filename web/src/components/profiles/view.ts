import { DEFAULT_PROFILE_SORT, type ProfileSort, nextProfileSort } from '@/lib/sorting';
import type { ProfileKey } from '@/lib/stats';

export type ProfilesView = { sort: ProfileSort; everyone: boolean; picked: ReadonlySet<string> };
export type ViewChange = { type: 'sort'; key: ProfileKey } | { type: 'everyone' } | { type: 'pick'; name: string } | { type: 'unpick' };

export const FIRST_VIEW: ProfilesView = { sort: DEFAULT_PROFILE_SORT, everyone: false, picked: new Set() };

export function viewAfter(view: ProfilesView, change: ViewChange): ProfilesView {
  switch (change.type) {
    case 'sort': return { ...view, sort: nextProfileSort(view.sort, change.key) };
    case 'everyone': return { ...view, everyone: !view.everyone };
    case 'pick': {
      const picked = new Set(view.picked);
      if (!picked.delete(change.name)) picked.add(change.name);
      return { ...view, picked };
    }
    case 'unpick': return { ...view, picked: new Set() };
  }
}
