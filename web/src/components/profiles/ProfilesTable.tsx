import { useEffect, useRef, useState } from 'react';
import type { Transition } from 'motion/react';
import LLMLogo from '@/components/LLMLogo';
import { CARD_GROUPS } from '@/components/profiles/columns';
import HeaderCell from '@/components/profiles/HeaderCell';
import { CARD, Glides, type Look, SLIDE, fadesIn } from '@/components/profiles/look';
import ModelRow, { DashRow } from '@/components/profiles/ModelRow';
import { type Figure, type ProfileRows, plainFigures, rankedFigures } from '@/components/profiles/rows';
import { useRowFit } from '@/components/profiles/useRowFit';
import type { TableView, ViewChange } from '@/components/profiles/view';
import { GLIDE, GLIDE_MS } from '@/lib/glide';
import { type ModelStats, NOT_SEATED, NOT_SEATED_HINT } from '@/lib/stats';
import { MUTED, TEXT } from '@/lib/tokens';

function useMove(look: Look): Transition {
  const [was, setWas] = useState(look), [opening, setOpening] = useState(false);
  if (was !== look) { setWas(look); setOpening(true); }
  useEffect(() => {
    if (!opening) return;
    const landed = setTimeout(() => setOpening(false), GLIDE_MS + 50);
    return () => clearTimeout(landed);
  }, [opening]);
  return opening ? GLIDE : SLIDE;
}

function GroupRow() {
  return (
    <tr className="add-in">
      <td className={CARD.pin} />
      {CARD_GROUPS.map(g => <th key={g.label} scope="colgroup" colSpan={g.columns.length} className="px-s2 pt-s1 pb-s1 text-left font-semibold text-body border-b border-notion" style={{ color: TEXT }}>{g.label}</th>)}
    </tr>
  );
}

const WHOLE_WIDTH = CARD.columns.length + 1;
const CARD_TEXT = { fontSize: 'var(--card-fs)' };

function NotSeated({ names }: { names: string[] }) {
  return (
    <tbody className="add-in" style={{ color: MUTED }}>
      <tr className="border-t border-notion" title={NOT_SEATED_HINT}>
        <td colSpan={WHOLE_WIDTH} className={`${CARD.cell} pt-s2 text-body`}>
          <span className="font-semibold">{NOT_SEATED}</span>
          <span className="sr-only">: {NOT_SEATED_HINT}</span>
          <ul className="mt-s1 flex flex-wrap gap-x-s4 gap-y-s1">
            {names.map(name => <li key={name} className="flex items-center gap-s2 opacity-60"><LLMLogo model={name} size={18} />{name}</li>)}
          </ul>
        </td>
      </tr>
    </tbody>
  );
}

export default function ProfilesTable({ look, rows, view, change }: { look: Look; rows: ProfileRows; view: TableView; change: (c: ViewChange) => void }) {
  const table = useRef<HTMLTableElement>(null), opened = look === CARD, { sort, picked } = view;
  const move = useMove(look);
  useRowFit(table, opened);
  const head = `sticky top-0 z-10 bg-white text-body ${look.head}`;
  const row = (m: ModelStats, figures: Figure[], rank: number | null) => (
    <ModelRow key={m.name} m={m} figures={figures} look={look} glide={{ at: `${opened}|${sort.key}|${sort.desc}|${rank}`, move }} picks={picked} onPick={name => change({ type: 'pick', name })} />
  );
  const figures = rankedFigures(rows.atTable, look.columns, sort);
  return (
    <table ref={table} className="w-full table-auto tabular-nums text-body">
      <caption className="sr-only">Profiles per model. Column headers sort the table; the info buttons explain each stat.</caption>
      <thead>
        {opened && <GroupRow />}
        <tr className={`border-b border-notion ${look.headRow}`}>
          <th scope="col" className={`${head} ${look.pin} text-left font-semibold align-bottom`} style={{ color: MUTED }}>
            <Glides at={String(opened)} move={GLIDE}><span className={opened ? '' : '@max-2xs:sr-only'}>Model</span></Glides>
          </th>
          {look.columns.map(c => <HeaderCell key={c.key} column={c} sort={sort} onSort={opened ? () => change({ type: 'sort', key: c.key }) : undefined} className={`${head} ${look.figure} ${fadesIn(look, c) ? 'add-in' : ''}`} />)}
        </tr>
      </thead>
      <tbody className="divide-y divide-black/10" style={opened ? CARD_TEXT : undefined}>
        {rows.atTable.map((m, rank) => row(m, figures[rank], rank))}
        {rows.noHands.map(name => <DashRow key={name} name={name} look={look} />)}
      </tbody>
      {rows.elsewhere.length > 0 && (
        <tbody className="add-in divide-y divide-black/10 border-t-2 border-[rgba(55,53,47,0.16)]" style={CARD_TEXT}>
          <tr><td colSpan={WHOLE_WIDTH} className={`${CARD.cell} pt-s3 pb-s1 text-body font-semibold`} style={{ color: MUTED }}>Not at the table</td></tr>
          {rows.elsewhere.map(m => row(m, plainFigures(m, look.columns), null))}
        </tbody>
      )}
      {opened && rows.notSeated.length > 0 && <NotSeated names={rows.notSeated} />}
    </table>
  );
}
