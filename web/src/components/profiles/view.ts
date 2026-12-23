import { DEFAULT_PROFILE_SORT, type ProfileSort, nextProfileSort } from '@/lib/sorting';
import type { ProfileKey } from '@/lib/stats';

export type TableView = { sort: ProfileSort; everyone: boolean; picked: ReadonlySet<string> };
export type ViewChange = { type: 'sort'; key: ProfileKey } | { type: 'everyone' } | { type: 'pick'; name: string } | { type: 'unpick' };

export const TABLE_VIEW: TableView = { sort: DEFAULT_PROFILE_SORT, everyone: false, picked: new Set() };

export function viewAfter(view: TableView, change: ViewChange): TableView {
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
