import { Warning } from '@phosphor-icons/react';
import ModelChart from './ModelChart';
import { MISTAKES } from '@/components/profiles/columns';
import { Caps } from '@/components/ui';
import { grouped, signed } from '@/lib/format';
import { DASH, MIN_HANDS, type ModelStats, chips, ciHalf, netColor } from '@/lib/stats';
import SheetTable from './SheetTable';
import { opponentRows, positionRows } from './rows';

const KPI = 'text-title font-semibold', PLAIN = 'text-body font-bold';

function Fact({ label, value, color, text = PLAIN }: { label: string; value: React.ReactNode; color?: string; text?: string }) {
  return (
    <div>
      <dt className="caps"><Caps text={label} /></dt>
      <dd className={`${text} tabular-nums text-ink`} style={{ color }}>{value}</dd>
    </div>
  );
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-s6">
      <h3 className="caps leading-4 mb-s2">{title}</h3>
      {children}
    </section>
  );
}

function KeyFacts({ m }: { m: ModelStats }) {
  const half = ciHalf(m);
  return (
    <dl className="mt-s6 grid grid-cols-2 gap-x-s6 gap-y-s3">
      <Fact
        text={KPI}
        label="bb/100"
        value={<>{signed(m.bb100)} <span className="font-normal text-body text-muted">±{half === null ? DASH : grouped(half, 1)}</span></>}
        color={netColor(m.bb100)}
      />
      <Fact text={KPI} label="Hands" value={grouped(m.hands)} />
      <Fact text={KPI} label="Net" value={chips(m.net_chips)} color={netColor(m.net_chips)} />
      <Fact text={KPI} label="All-in EV bb/100" value={m.aiev_bb100 === null ? DASH : signed(m.aiev_bb100)} />
    </dl>
  );
}

export default function ModelFigures({ m }: { m: ModelStats }) {
  return (
    <>
      <KeyFacts m={m} />
      {m.hands < MIN_HANDS && (
        <div className="mt-s4">
          <p className="mb-s4 flex items-start gap-s2 rounded p-s2 text-body bg-warning/12 text-ink">
            <Warning size={16} weight="bold" className="relative top-0.5 shrink-0 text-warning-text" aria-hidden />
            Fewer than {MIN_HANDS} hands, so this win rate is mostly luck so far.
          </p>
        </div>
      )}
      <Block title="Results"><ModelChart m={m} /></Block>
      <Block title="By position">
        <SheetTable caption={`${m.name} results by table position`} columns={['Position', 'Hands', 'VPIP', 'PFR', 'bb/100']} rows={positionRows(m)} empty="No position data yet." />
      </Block>
      <Block title="Head to head">
        <SheetTable caption={`${m.name} against each opponent`} columns={['Opponent', 'Pots', 'Net']} rows={opponentRows(m)} empty="No shared pots yet." />
      </Block>
      <Block title="Biggest pots">
        <dl className="flex gap-s8">
          <Fact label="Won" value={grouped(m.biggest_pot_won)} color={netColor(1)} />
          <Fact label="Lost" value={grouped(m.biggest_pot_lost)} color={netColor(-1)} />
        </dl>
      </Block>
      <Block title={MISTAKES.label}>
        <dl className="grid grid-cols-2 gap-s4">
          {MISTAKES.columns.map(({ key, label, text }) => <Fact key={key} label={label} value={text(m)} />)}
        </dl>
      </Block>
    </>
  );
}
