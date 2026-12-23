"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Info, Lightning, Warning } from "@phosphor-icons/react";
import { API_URL } from "@/lib/api";
import type { UsagePayload } from "@/lib/contract";
import { useFillIn, useRememberedBox } from "@/lib/boxes";
import { USAGE_HINT } from "@/lib/copy";
import { grouped } from "@/lib/format";
import { MUTED, SHADOW, TEXT, TIP_SHADOW, WIN } from "@/lib/tokens";
import DonateButton from "@/components/DonateButton";
import { OwnerLine } from "@/components/about/content";

const USAGE_POLL_MS = 30_000;

function useShutOutside(open: boolean, setOpen: (open: boolean) => void) {
  const mark = useRef<HTMLButtonElement>(null), box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const shut = (refocus: boolean) => { setOpen(false); if (refocus) mark.current?.focus({ preventScroll: true }); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); shut(true); } };
    const down = (e: PointerEvent) => {
      const t = e.target as Node;
      if (box.current?.contains(t) || mark.current?.contains(t)) return;
      shut(false);
      setTimeout(() => { if (!document.activeElement || document.activeElement === document.body) mark.current?.focus({ preventScroll: true }); });
    };
    const out = (e: FocusEvent) => { const t = e.relatedTarget as Node | null; if (t && !box.current?.contains(t) && !mark.current?.contains(t)) shut(false); };
    document.addEventListener('keydown', key, true);
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('focusout', out);
    return () => { document.removeEventListener('keydown', key, true); document.removeEventListener('pointerdown', down, true); document.removeEventListener('focusout', out); };
  }, [open, setOpen]);
  return { mark, box };
}

function UsageHint() {
  const [open, setOpen] = useState(false), id = useId();
  const { mark, box } = useShutOutside(open, setOpen);
  return (
    <>
      <button ref={mark} type="button" onClick={() => setOpen(o => !o)} aria-label="What API usage means" aria-expanded={open} aria-controls={id}
        className="inline-block p-s2 -m-s2 align-middle opacity-60 hover:opacity-100">
        <Info size={12} aria-hidden />
      </button>
      {open && (
        <div ref={box} id={id} role="dialog" aria-label="Who pays for API usage"
          className="absolute z-50 right-0 bottom-full mb-s1 flex flex-col items-start gap-s2 rounded bg-white p-s2 text-left text-small leading-4 font-normal normal-case tracking-normal whitespace-nowrap" style={{ color: TEXT, boxShadow: TIP_SHADOW }}>
          <span className="block"><OwnerLine line={USAGE_HINT[0]} /></span>
          <span className="block w-0 min-w-full whitespace-normal">{USAGE_HINT[1]}</span>
          <DonateButton />
        </div>
      )}
    </>
  );
}

export function useUsage(ready: boolean) {
  const [usage, setUsage] = useState<UsagePayload | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!ready) return;
    const fetchUsage = async () => {
      try {
        const res = await fetch(`${API_URL}/api/usage`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        setUsage(await res.json());
        setError(false);
      } catch {
        setError(true);
      }
    };
    let interval: ReturnType<typeof setInterval> | undefined;
    const poll = () => {
      clearInterval(interval);
      interval = undefined;
      if (document.hidden) return;
      fetchUsage();
      interval = setInterval(fetchUsage, USAGE_POLL_MS);
    };
    poll();
    document.addEventListener('visibilitychange', poll);
    return () => { clearInterval(interval); document.removeEventListener('visibilitychange', poll); };
  }, [ready]);

  return { usage, error };
}

const WARN_TEXT = 'rgb(140, 95, 20)', CRITICAL = 'rgb(235, 87, 87)', HALF = 'rgb(203, 145, 47)';

export type UsageBar = { key: 'table' | 'all'; label: string; calls: number | null; share: number; text: string };
export function usageBars(usage: UsagePayload | null, tableKey: string | null, error = false): UsageBar[] {
  const t = error ? undefined : usage?.table;
  const cap = t?.dailyCallCap ?? 0;
  const share = (n: number | null) => (n === null || cap <= 0 ? 0 : Math.min(1, Math.max(0, n / cap)));
  const mine = t && tableKey !== null ? usage?.tables?.[tableKey]?.callsToday ?? null : null;
  const all = t ? t.callsToday : null;
  return [
    { key: 'table', label: 'This table', calls: mine, share: share(mine), text: mine === null ? '–' : grouped(mine) },
    { key: 'all', label: 'All tables', calls: all, share: share(all), text: all === null ? '???' : `${grouped(all)} / ${grouped(cap)}` },
  ];
}

function spendOf(usage: UsagePayload | null) {
  const spend = usage?.llm?.spend;
  if (!spend || usage.llm?.provider === 'mock') return null;
  const used = spend.used_usd ?? 0, limit = spend.limit_usd ?? null;
  return { share: limit ? used / limit : 0, text: `$${used.toFixed(2)}${limit ? ` / $${limit.toFixed(0)}` : ''}` };
}

function warningOf(share: number, error: boolean) {
  if (error) return { bar: MUTED, sign: WARN_TEXT };
  if (share > 0.8) return { bar: CRITICAL, sign: CRITICAL };
  return { bar: share > 0.5 ? HALF : WIN, sign: null };
}

function Meter({ bar, cap, color }: { bar: UsageBar; cap: number; color: string }) {
  return (
    <div className="contents">
      <span className="whitespace-nowrap" style={{ color: MUTED }}>{bar.label}</span>
      <div role="meter" aria-label={`${bar.label} calls today`} aria-valuemin={0} aria-valuemax={cap} aria-valuenow={bar.calls ?? 0}
        className="h-2 bg-gray-200 rounded-full overflow-hidden">
        <div className="h-full rounded-full transition-all" style={{ width: `${bar.share * 100}%`, background: color }} />
      </div>
      <span className="font-bold tabular-nums whitespace-nowrap text-right" style={{ color: TEXT }}>{bar.text}</span>
    </div>
  );
}

export default function UsageIndicator({ usage, error, tableKey }: { usage: UsagePayload | null; error: boolean; tableKey: string | null }) {
  const spend = spendOf(usage), bars = usageBars(usage, tableKey, error), known = !!usage || error;
  const warning = warningOf(Math.max(bars[1].share, spend?.share ?? 0), error);
  const [box, size, attrs] = useRememberedBox<HTMLDivElement>('usage', !!usage);
  useFillIn(box, known);

  return (
    <div
      ref={box}
      {...attrs}
      data-usage
      className={`relative bg-white rounded ${known ? '' : '[&>*]:invisible'}`}
      style={{ boxShadow: SHADOW, ...size }}
    >
      <div className="px-s4 py-s2 flex flex-col gap-s1 leading-[16.5px]">
        <div className="flex items-center gap-s2 text-small" style={{ color: MUTED }}>
          <Lightning size={11} weight="bold" style={{ color: warning.bar }} aria-hidden />
          <span className="caps">API Usage</span>
          <UsageHint />
          {warning.sign && <Warning size={11} weight="bold" style={{ color: warning.sign }} aria-hidden />}
        </div>

        <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-s2 gap-y-s1 text-small">
          {bars.map(b => <Meter key={b.key} bar={b} cap={usage?.table?.dailyCallCap ?? 0} color={warning.bar} />)}
        </div>

        {spend && (
          <div className="flex items-center gap-s2 text-small">
            <span style={{ color: MUTED }}>Spend today</span>
            <span className="tabular-nums" style={{ color: TEXT }}>{spend.text}</span>
          </div>
        )}

        {usage?.llm?.provider === 'mock' && (
          <div data-usage-mock className="whitespace-nowrap" style={{ color: WARN_TEXT }}>
            Mock data: no model credits yet
          </div>
        )}
      </div>
    </div>
  );
}
