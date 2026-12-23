'use client';

import { memo } from 'react';
import { CARD, TILE } from '@/components/profiles/look';
import ProfilesTable from '@/components/profiles/ProfilesTable';
import { profileRows } from '@/components/profiles/rows';
import { TABLE_VIEW, type TableView, type ViewChange, viewAfter } from '@/components/profiles/view';
import type { ModelStats } from '@/lib/stats';
import { BLUE } from '@/lib/tokens';

export const MINI_CHROME = 24 + 16 + 244 + 32;

function CardButtons({ view, change, more }: { view: TableView; change: (c: ViewChange) => void; more: number }) {
  const button = { className: 'text-body font-semibold hover:underline', style: { color: BLUE } };
  return (
    <div className="add-in mt-s2 flex flex-wrap gap-x-s4 gap-y-s1">
      {more > 0 && <button {...button} onClick={() => change({ type: 'everyone' })} aria-expanded={view.everyone}>{view.everyone ? 'Seated models only' : `All models (${more} more)`}</button>}
      {view.picked.size > 0 && <button {...button} onClick={() => change({ type: 'unpick' })}>Show all rows</button>}
    </div>
  );
}

export default memo(function StatsTable({ models, seated, pending, mini = false, view: [cardView, setView] }: { models: ModelStats[]; seated?: string[]; pending: string[]; mini?: boolean; view: [TableView, React.Dispatch<React.SetStateAction<TableView>>] }) {
  const view = mini ? TABLE_VIEW : cardView;
  const change = (c: ViewChange) => setView(v => viewAfter(v, c));
  const rows = profileRows(models, seated, pending, view);
  return (
    <div data-prof-body={mini ? undefined : ''} className={`flex-1 min-h-0 flex flex-col ${mini ? '' : 'adds md:justify-center-safe'}`}>
      <div className={`@container relative min-w-0 ${mini ? '' : 'max-md:overflow-x-auto max-md:flex-1'}`}>
        <ProfilesTable look={mini ? TILE : CARD} rows={rows} view={view} change={change} />
      </div>
      {!mini && <CardButtons view={view} change={change} more={rows.more} />}
    </div>
  );
});
