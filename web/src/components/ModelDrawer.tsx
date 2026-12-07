'use client';

import { useEffect, useRef } from 'react';
import { X } from '@phosphor-icons/react';
import LLMLogo from '@/components/LLMLogo';
import CumulativeChart from '@/components/CumulativeChart';
import { missPct } from '@/components/StatsTable';
import { SmallSampleNote, StatsMessage } from '@/components/StatsPanel';
import { modelButton } from '@/lib/modelView';
import { Caps } from '@/components/ui';
import { DASH, MIN_HANDS, ModelStats, ciHalf, modelSlug, netColor, pct, signed, chips, grouped } from '@/lib/stats';
import { MUTED, TEXT } from '@/lib/tokens';
import { POSITIONS } from '@/lib/positions';

function findModel(models: ModelStats[], param: string) {
  let raw = param;
  try { raw = decodeURIComponent(param); } catch { }
  const want = modelSlug(raw);
  return models.find(x => modelSlug(x.name) === want || modelSlug(x.model) === want || x.model.toLowerCase() === raw.toLowerCase());
}

function Fact({ label, value, color, kpi = false }: { label: string; value: React.ReactNode; color?: string; kpi?: boolean }) {
  return (
    <div>
      <dt className="caps"><Caps text={label} /></dt>
      <dd className={`${kpi ? 'text-title font-semibold' : 'text-body font-bold'} tabular-nums`} style={{ color: color ?? TEXT }}>{value}</dd>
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

function Opponents({ m }: { m: ModelStats }) {
  const rows = Object.entries(m.vs ?? {}).sort((a, b) => b[1].net_chips - a[1].net_chips);
  if (rows.length === 0) return <p className="text-body" style={{ color: MUTED }}>No shared pots yet.</p>;
  return (
    <table className="w-full text-body tabular-nums">
      <caption className="sr-only">{m.name} against each opponent</caption>
      <thead>
        <tr className="border-b border-notion" style={{ color: MUTED }}>
          <th scope="col" className="text-left font-semibold p-s2">Opponent</th>
          <th scope="col" className="text-right font-semibold p-s2">Pots</th>
          <th scope="col" className="text-right font-semibold p-s2">Net</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-black/10">
        {rows.map(([name, v]) => (
          <tr key={name} className="lift">
            <th scope="row" className="text-left font-semibold p-s2">
              <button {...modelButton(name)} className="flex w-full items-center gap-s2 text-left cursor-pointer hover:underline" style={{ color: TEXT }}>
                <LLMLogo model={name} size={18} />
                {name}
              </button>
            </th>
            <td className="text-right p-s2">{v.pots === null ? DASH : grouped(v.pots)}</td>
            <td className="text-right p-s2 font-bold" style={{ color: netColor(v.net_chips) }}>{chips(v.net_chips)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default function ModelDrawer({
  models,
  error,
  slug,
  onClose,
}: {
  models: ModelStats[];
  error: string | null;
  slug: string | null;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const m = slug ? findModel(models, slug) : undefined;
  const open = !!slug;

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  useEffect(() => { ref.current?.querySelector('[data-scroll]')?.scrollTo({ top: 0 }); }, [slug]);

  const rank = (p: string) => (POSITIONS.findIndex(x => x.id === p) + 1 || 99);
  const positions = m ? Object.entries(m.by_position ?? {}).sort((a, b) => rank(a[0]) - rank(b[0])) : [];

  return (
    <dialog
      ref={ref}
      className="drawer"
      aria-labelledby="drawer-title"
      onClose={onClose}
      onClick={e => e.target === e.currentTarget && onClose()}
    >
      <div
        data-scroll
        className="h-full overflow-y-auto overscroll-contain p-s4"
      >
        <div className="-mt-s2"><div aria-hidden data-grab className="md:hidden mx-auto mb-s2 h-1 w-10 rounded-full" style={{ background: 'rgba(55, 53, 47, 0.2)' }} /></div>
        <div className="flex items-start gap-s3">
          {m && <LLMLogo model={m.name} size={36} />}
          <div className="flex-1 min-w-0">
            <h2 id="drawer-title" className="text-title font-bold leading-tight" style={{ color: TEXT }}>
              {m?.name ?? 'Model'}
            </h2>
            {m && <p className="text-body truncate" style={{ color: MUTED }}>{m.model}</p>}
          </div>
          <button onClick={onClose} aria-label="Close" className="grid place-items-center size-ctl -m-s1 rounded-full hover:bg-[rgba(55,53,47,0.06)]">
            <X size={18} aria-hidden />
          </button>
        </div>

        {!m ? (
          <div className="mt-s6">
            {models.length ? <p className="text-body" style={{ color: MUTED }}>No stats for this model yet.</p> : <StatsMessage error={error} />}
          </div>
        ) : (
          <>
            <dl className="mt-s6 grid grid-cols-2 gap-x-s6 gap-y-s3">
              <Fact
                kpi
                label="bb/100"
                value={<>{signed(m.bb100)} <span className="font-normal text-body" style={{ color: MUTED }}>±{ciHalf(m) === null ? DASH : grouped(ciHalf(m)!, 1)}</span></>}
                color={netColor(m.bb100)}
              />
              <Fact kpi label="Hands" value={m.hands.toLocaleString('en-US')} />
              <Fact kpi label="Net" value={chips(m.net_chips)} color={netColor(m.net_chips)} />
              <Fact kpi label="All-in EV bb/100" value={m.aiev_bb100 === null ? DASH : signed(m.aiev_bb100)} />
            </dl>
            {m.hands < MIN_HANDS && (
              <div className="mt-s4">
                <SmallSampleNote>Fewer than {MIN_HANDS} hands, so this win rate is mostly luck so far.</SmallSampleNote>
              </div>
            )}

            <Block title="Results">
              <div className="flex flex-col min-h-[340px]"><CumulativeChart models={[m]} selected={m.name} /></div>
            </Block>

            <Block title="By position">
              {positions.length === 0 ? (
                <p className="text-body" style={{ color: MUTED }}>No position data yet.</p>
              ) : (
                <table className="w-full text-body tabular-nums">
                  <caption className="sr-only">{m.name} results by table position</caption>
                  <thead>
                    <tr className="border-b border-notion" style={{ color: MUTED }}>
                      <th scope="col" className="text-left font-semibold p-s2">Position</th>
                      <th scope="col" className="text-right font-semibold p-s2">Hands</th>
                      <th scope="col" className="text-right font-semibold p-s2">VPIP</th>
                      <th scope="col" className="text-right font-semibold p-s2">PFR</th>
                      <th scope="col" className="text-right font-semibold p-s2">bb/100</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/10">
                    {positions.map(([pos, p]) => (
                      <tr key={pos} className="lift">
                        <th scope="row" className="text-left font-semibold p-s2">{pos}</th>
                        <td className="text-right p-s2">{grouped(p.hands)}</td>
                        <td className="text-right p-s2">{pct(p.vpip)}</td>
                        <td className="text-right p-s2">{pct(p.pfr)}</td>
                        <td className="text-right p-s2 font-bold" style={{ color: netColor(p.bb100) }}>{signed(p.bb100)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Block>

            <Block title="Head to head">
              <Opponents m={m} />
            </Block>

            <Block title="Biggest pots">
              <dl className="flex gap-s8">
                <Fact label="Won" value={`${m.biggest_pot_won.toLocaleString('en-US')}`} color={netColor(1)} />
                <Fact label="Lost" value={`${m.biggest_pot_lost.toLocaleString('en-US')}`} color={netColor(-1)} />
              </dl>
            </Block>

            <Block title="Mistakes">
              <dl className="grid grid-cols-2 gap-s4">
                <Fact label="Fold when check free" value={pct(m.fold_when_check_free)} />
                <Fact label="Misses" value={missPct(m)} />
              </dl>
            </Block>
          </>
        )}
      </div>
    </dialog>
  );
}
