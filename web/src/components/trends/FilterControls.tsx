import { useRef } from 'react';
import { motion } from 'motion/react';
import { Segmented } from '@/components/ui';
import { MUTED, SHADOW, TEXT } from '@/lib/tokens';
import { DEFAULTS, type Filters, RANGES, choiceCount, type familyChoices, toggled, wholeText } from './filters';
import { LAYOUT_GLIDE } from './glide';

type RowProps = { label: string; children: React.ReactNode; full?: boolean };
type Choices = {
  filters: Filters;
  change: (to: Partial<Filters>) => void;
  families: ReturnType<typeof familyChoices>;
  lastHand: number;
  everyoneKnown: boolean;
};

const ON = [{ label: 'Off', value: 0 }, { label: 'On', value: 1 }];
const ALL_IN_EV = 'Dashed lines: what each model would have won if every all-in were paid out by its odds at that moment. Solid above dashed means it ran lucky.';

const FieldRow = ({ label, children, full }: RowProps) =>
  <div className={`flex min-w-0 items-start gap-s2 ${full ? 'basis-full' : ''}`}><span className="shrink-0 py-s1">{label}</span>{children}</div>;
const SheetRow = ({ label, children }: RowProps) => <div className="flex flex-col gap-s2"><span className="caps">{label}</span>{children}</div>;

function Toggles({ label, items, title, children }: { label: string; items: { name: string; on: boolean; disabled?: boolean; toggle: () => void }[]; title?: string; children?: React.ReactNode }) {
  return (
    <div role="group" aria-label={label} className="flex min-w-0 flex-wrap items-start gap-s1 text-body">
      {items.map(o => (
        <button
          key={o.name}
          onClick={o.toggle}
          disabled={o.disabled}
          aria-pressed={o.on}
          title={title}
          data-chip
          className="rounded px-s2 py-s1 font-semibold disabled:opacity-40"
          style={o.on ? { background: 'white', color: TEXT, boxShadow: SHADOW } : { background: 'rgba(55, 53, 47, 0.06)', color: MUTED }}
        >
          {o.name}
        </button>
      ))}
      {children}
    </div>
  );
}

function Controls({ choices: { filters, change, families, lastHand, everyoneKnown }, Row, allInEv }: { choices: Choices; Row: React.ComponentType<RowProps>; allInEv: React.ReactNode }) {
  return (
    <>
      <Row label="Metric">
        <Segmented label="Metric" options={[{ label: 'bb/100', value: 'bb100' as const }, { label: 'Chips', value: 'chips' as const }]} value={filters.metric} onChange={metric => change({ metric })} />
      </Row>
      <Row label="Hands">
        <Segmented label="Hands shown" options={RANGES.map(r => ({ ...r, disabled: r.value > 0 && r.value >= lastHand }))} value={filters.hands} onChange={hands => change({ hands })} />
      </Row>
      {allInEv}
      <Row label="Lineup">
        <Segmented label="Lineup" options={[{ label: 'Seated now', value: 'seated' as const }, { label: 'All models', value: 'all' as const, disabled: !everyoneKnown }]} value={filters.lineup} onChange={lineup => change({ lineup })} />
      </Row>
      <Row label="License">
        <Segmented label="License" options={[{ label: 'All', value: 'all' as const }, { label: 'Open weights', value: 'open' as const }, { label: 'Proprietary', value: 'closed' as const }]} value={filters.license} onChange={license => change({ license })} />
      </Row>
      <Row label="Show">
        <Segmented label="Top models" options={[{ label: 'All', value: 0 }, { label: 'Top 5', value: 5 }]} value={filters.top} onChange={top => change({ top })} />
      </Row>
      <Row label="Family" full>
        <Toggles label="Family" items={families.map(f => ({ ...f, toggle: () => change({ families: toggled(filters.families, f.name) }) }))}>
          {filters.families.length > 0 && <button onClick={() => change({ families: [] })} className="py-s1 text-body underline">Clear</button>}
        </Toggles>
      </Row>
    </>
  );
}

export function FilterRow({ choices }: { choices: Choices }) {
  const { filters: { allInEv }, change } = choices;
  return (
    <motion.div layout="position" transition={LAYOUT_GLIDE} className="added mb-s2 flex flex-wrap items-start gap-x-s4 gap-y-s2 md:gap-x-s6 md:gap-y-s3 text-body" style={{ color: MUTED }}>
      <Controls choices={choices} Row={FieldRow} allInEv={<Toggles label="All-in EV" title={ALL_IN_EV} items={[{ name: 'All-in EV', on: allInEv, toggle: () => change({ allInEv: !allInEv }) }]} />} />
    </motion.div>
  );
}

export function FilterSheet({ choices }: { choices: Choices }) {
  const sheet = useRef<HTMLDialogElement>(null);
  const { filters, change } = choices, count = choiceCount(filters);
  const open = () => { sheet.current?.showModal(); sheet.current?.focus(); };
  const close = () => sheet.current?.close();
  const closeOutside = (e: React.MouseEvent<HTMLDialogElement>) => {
    const b = e.currentTarget.getBoundingClientRect();
    if (e.target === e.currentTarget && (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom)) close();
  };
  return (
    <div className="mb-s2 flex items-center gap-s3 text-body" style={{ color: MUTED }}>
      <span className="min-w-0 flex-1 truncate">{wholeText(filters)}</span>
      <button type="button" onClick={open} aria-haspopup="dialog" className="shrink-0 h-11 min-w-11 rounded-full border px-s4 font-semibold bg-white" style={{ color: TEXT, borderColor: 'rgba(55, 53, 47, 0.2)' }}>
        Filters{count ? ` · ${count}` : ''}
      </button>
      <dialog
        ref={sheet}
        tabIndex={-1}
        aria-label="Trends filters"
        onClick={closeOutside}
        className="phone-sheet outline-none fixed inset-x-0 bottom-0 top-auto m-0 w-full max-w-none max-h-[85svh] overflow-auto rounded-t-xl bg-white px-s4 pt-s3 pb-[calc(var(--spacing-s4)+env(safe-area-inset-bottom))] text-body backdrop:bg-[rgba(15,15,15,0.35)]"
        style={{ color: MUTED }}
      >
        <div aria-hidden className="mx-auto mb-s2 h-1 w-10 rounded-full" style={{ background: 'rgba(55, 53, 47, 0.2)' }} />
        <div className="mb-s2 flex items-center justify-between">
          <h3 className="text-lead font-bold" style={{ color: TEXT }}>Filters</h3>
          <div className="flex items-center gap-s1">
            <button type="button" onClick={() => change(DEFAULTS)} className="h-11 px-s3 font-semibold" style={{ color: MUTED }}>Reset</button>
            <button type="button" onClick={close} className="h-11 px-s3 font-semibold" style={{ color: 'rgb(35, 131, 226)' }}>Done</button>
          </div>
        </div>
        <div className="flex flex-col gap-s3 [&_[role=group]_button]:min-h-10 [&_[role=group]_button]:px-s3 [&_[role=group]]:flex-wrap [&_[data-seg]]:h-auto">
          <Controls choices={choices} Row={SheetRow} allInEv={<SheetRow label="All-in EV"><Segmented label="All-in EV" options={ON} value={filters.allInEv ? 1 : 0} onChange={on => change({ allInEv: on === 1 })} /></SheetRow>} />
        </div>
      </dialog>
    </div>
  );
}
