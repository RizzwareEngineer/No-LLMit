"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Info, Lightning, Warning } from "@phosphor-icons/react";
import { API_URL } from "@/lib/api";
import { MUTED } from "@/lib/stats";
import { localHoursLabel } from "@/lib/time";
import { useFillIn, useRememberedBox } from "@/lib/boxes";
import { USAGE_HINT } from "@/lib/copy";
import { TIP_SHADOW } from "@/components/ui";
import DonateButton from "@/components/DonateButton";
import { OwnerLine } from "@/components/about/content";
import { TEXT } from "@/lib/stats";

export interface UsageData {
  table?: {
    callsToday: number;
    dailyCallCap: number;
    open: boolean;
    openHour?: number;
    closeHour?: number;
    timezone?: string;
    spectators: number;
  };
  tables?: Record<string, { callsToday: number }>;
  llm?: {
    provider: string;
    spend: { used_usd: number | null; limit_usd: number | null } | null;
  };
}

const USAGE_POLL_MS = 30_000;

function useHint() {
  const [open, setOpen] = useState(false);
  const id = useId();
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
  }, [open]);
  return { open, setOpen, id, mark, box };
}

export function useUsage(ready: boolean) {
  const [usage, setUsage] = useState<UsageData | null>(null);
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

const WARN_TEXT = 'rgb(140, 95, 20)';
const INK = 'rgb(55, 53, 47)';

export type UsageBar = { key: 'table' | 'all'; label: string; calls: number | null; share: number; text: string };
const count = (n: number) => n.toLocaleString('en-US');
export function usageBars(usage: UsageData | null, tableKey: string | null, error = false): UsageBar[] {
  const t = error ? undefined : usage?.table;
  const cap = t?.dailyCallCap ?? 0;
  const share = (n: number | null) => (n === null || cap <= 0 ? 0 : Math.min(1, Math.max(0, n / cap)));
  const mine = t && tableKey !== null ? usage?.tables?.[tableKey]?.callsToday ?? null : null;
  const all = t ? t.callsToday : null;
  return [
    { key: 'table', label: 'This table', calls: mine, share: share(mine), text: mine === null ? '–' : count(mine) },
    { key: 'all', label: 'All tables', calls: all, share: share(all), text: all === null ? '???' : `${count(all)} / ${count(cap)}` },
  ];
}

export default function UsageIndicator({ usage, error, tableKey }: { usage: UsageData | null; error: boolean; tableKey: string | null }) {
  const table = usage?.table;
  const spend = usage?.llm?.spend;
  const isMock = usage?.llm?.provider === 'mock';
  const usedUsd = spend?.used_usd ?? 0;
  const limitUsd = spend?.limit_usd ?? null;
  const showSpend = !!spend && !isMock;
  const bars = usageBars(usage, tableKey, error);
  const usedPct = Math.max(bars[1].share * 100, showSpend && limitUsd ? (usedUsd / limitUsd) * 100 : 0);
  const isLow = usedPct > 50;
  const isCritical = usedPct > 80;
  const barColor = error ? MUTED : isCritical ? 'rgb(235, 87, 87)' : isLow ? 'rgb(203, 145, 47)' : 'var(--win)';
  const hours = localHoursLabel(table);
  const [box, size, attrs] = useRememberedBox<HTMLDivElement>('usage', !!usage);
  useFillIn(box, !!(usage || error));
  const { open: hintOpen, setOpen: setHintOpen, id: hintId, mark: hintMark, box: hintBox } = useHint();

  return (
    <div
      ref={box}
      {...attrs}
      data-usage
      className={`relative bg-white rounded ${usage || error ? '' : '[&>*]:invisible'}`}
      style={{ boxShadow: 'rgba(15, 15, 15, 0.1) 0px 0px 0px 1px, rgba(15, 15, 15, 0.1) 0px 2px 4px', ...size }}
    >
      <div className="px-s4 py-s2 flex flex-col gap-s1 leading-[16.5px]">
        <div className="flex items-center gap-s2 text-small" style={{ color: MUTED }}>
          <Lightning size={11} weight="bold" style={{ color: barColor }} aria-hidden />
          <span className="caps">API Usage</span>
          <button ref={hintMark} type="button" onClick={() => setHintOpen(o => !o)} aria-label="What API usage means" aria-expanded={hintOpen} aria-controls={hintId}
            className="inline-block p-s2 -m-s2 align-middle opacity-60 hover:opacity-100">
            <Info size={12} aria-hidden />
          </button>
          {hintOpen && (
            <div ref={hintBox} id={hintId} role="dialog" aria-label="Who pays for API usage" data-usage-hint
              className="absolute z-50 right-0 bottom-full mb-s1 flex flex-col items-start gap-s2 rounded bg-white p-s2 text-left text-small leading-4 font-normal normal-case tracking-normal whitespace-nowrap" style={{ color: TEXT, boxShadow: TIP_SHADOW }}>
              <span className="block"><OwnerLine line={USAGE_HINT[0]} /></span>
              <span className="block">{USAGE_HINT[1]}</span>
              <DonateButton />
            </div>
          )}
          {(error || isCritical) && <Warning size={11} weight="bold" style={{ color: error ? WARN_TEXT : 'rgb(235, 87, 87)' }} aria-hidden />}
        </div>

        <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-s2 gap-y-s1 text-small">
          {bars.map(b => (
            <div key={b.key} data-usage-bar={b.key} className="contents">
              <span data-usage-label className="whitespace-nowrap" style={{ color: MUTED }}>{b.label}</span>
              <div role="meter" aria-label={`${b.label} calls today`} aria-valuemin={0} aria-valuemax={table?.dailyCallCap ?? 0} aria-valuenow={b.calls ?? 0}
                className="h-2 bg-gray-200 rounded-full overflow-hidden">
                <div data-usage-fill className="h-full rounded-full transition-all" style={{ width: `${b.share * 100}%`, background: barColor }} />
              </div>
              <span data-usage-value className="font-bold tabular-nums whitespace-nowrap text-right" style={{ color: INK }}>{b.text}</span>
            </div>
          ))}
        </div>

        {showSpend && (
          <div className="flex items-center gap-s2 text-small">
            <span style={{ color: MUTED }}>Spend today</span>
            <span className="tabular-nums" style={{ color: INK }}>${usedUsd.toFixed(2)}{limitUsd ? ` / $${limitUsd.toFixed(0)}` : ''}</span>
          </div>
        )}

        {isMock && (
          <div data-usage-mock className="whitespace-nowrap" style={{ color: WARN_TEXT }}>
            Test mode: random moves, no LLM calls
          </div>
        )}

        {hours && (
          <div data-usage-hours style={{ color: table?.open ? MUTED : WARN_TEXT }}>
            {!table?.open && <>Closed.<br /></>}Open daily <span className="whitespace-nowrap">{hours}</span> <span className="whitespace-nowrap">your time</span>
          </div>
        )}
      </div>
    </div>
  );
}
