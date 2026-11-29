"use client";

import { useState, useEffect } from "react";
import { Lightning, Heart, Warning } from "@phosphor-icons/react";
import { API_URL } from "@/lib/api";
import { MUTED, BLUE } from "@/lib/stats";
import { localHoursLabel } from "@/lib/time";
import { useFillIn, useRememberedBox } from "@/lib/boxes";
import { SPONSORS } from "@/components/about/content";

// What the engine's /api/usage reports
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
  llm?: {
    provider: string;
    spend: { used_usd: number | null; limit_usd: number | null } | null;
  };
}

const USAGE_POLL_MS = 30_000;

// Polls /api/usage every 30 s from when the page's stream first opened (or failed), so viewers' requests are spread out,
// never sent together on an event every page sees at once, and the first answer already counts this page as watching.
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
    fetchUsage();
    const interval = setInterval(fetchUsage, USAGE_POLL_MS);
    return () => clearInterval(interval);
  }, [ready]);

  return { usage, error };
}

const WARN_TEXT = 'rgb(140, 95, 20)'; // darker mustard, readable on white

export default function UsageIndicator({ usage, error }: { usage: UsageData | null; error: boolean }) {
  const table = usage?.table;
  const spend = usage?.llm?.spend;
  const isMock = usage?.llm?.provider === 'mock';
  const usedUsd = spend?.used_usd ?? 0;
  const limitUsd = spend?.limit_usd ?? null;
  const showSpend = !!spend && !isMock;
  // Bar shows spend against the monthly limit when there is one, else today's calls against the cap
  const barIsSpend = showSpend && !!limitUsd;
  const usedPct = barIsSpend
    ? (usedUsd / limitUsd!) * 100
    : table ? (table.callsToday / table.dailyCallCap) * 100 : 0;
  const isLow = usedPct > 50;
  const isCritical = usedPct > 80;
  const barColor = error ? MUTED : isCritical ? 'rgb(235, 87, 87)' : isLow ? 'rgb(203, 145, 47)' : 'rgb(15, 123, 108)';
  const hours = localHoursLabel(table);
  const calls = error || !table ? '???' : `${table.callsToday.toLocaleString('en-US')} / ${table.dailyCallCap.toLocaleString('en-US')}`;
  // Until the first answer: a blank box as tall as its lines were (remembered).
  const [box, size, attrs] = useRememberedBox<HTMLDivElement>('usage', !!usage);
  useFillIn(box, !!(usage || error));

  return (
    <div
      ref={box}
      {...attrs}
      className={`relative bg-white rounded overflow-hidden ${usage || error ? '' : '[&>*]:invisible'}`}
      style={{ boxShadow: 'rgba(15, 15, 15, 0.1) 0px 0px 0px 1px, rgba(15, 15, 15, 0.1) 0px 2px 4px', ...size }}
    >
      {/* The card keeps its height (the sidebar sets the table's): py-2, mb-1 and the Sponsor row's mt-2 pt-2 plus one
          16.5px line add up to what the paddings and the paid-call sentence did. */}
      <div className="px-3 py-2">
        <div className="flex items-center gap-2 text-[11px] mb-1" style={{ color: MUTED }}>
          <Lightning size={11} weight="bold" style={{ color: barColor }} aria-hidden />
          <span className="uppercase font-bold">API Usage</span>
          {(error || isCritical) && <Warning size={11} weight="bold" style={{ color: error ? WARN_TEXT : 'rgb(235, 87, 87)' }} aria-hidden />}
        </div>

        <div className="flex items-center gap-2">
          <span className="text-[11px] shrink-0" style={{ color: MUTED }}>{barIsSpend ? 'Spend:' : 'Calls today'}</span>
          <div className="flex-1 h-2 bg-gray-200 rounded-full overflow-hidden">
            <div
              className="h-full rounded-full transition-all"
              style={{ width: error ? '0%' : `${Math.min(100, usedPct)}%`, background: barColor }}
            />
          </div>
          <span className="text-[11px] font-bold tabular-nums" style={{ color: 'rgb(55, 53, 47)' }}>
            {error ? '???' : barIsSpend ? `$${usedUsd.toFixed(2)} / $${limitUsd!.toFixed(0)}` : calls}
          </span>
        </div>

        {barIsSpend && (
          <div className="flex items-center gap-2 mt-1">
            <span className="text-[11px]" style={{ color: MUTED }}>Calls today:</span>
            <span className="text-[11px] tabular-nums" style={{ color: 'rgb(55, 53, 47)' }}>{calls}</span>
          </div>
        )}
        {showSpend && !limitUsd && (
          <div className="flex items-center gap-2 mt-1">
            <span className="text-[11px]" style={{ color: MUTED }}>Spend:</span>
            <span className="text-[11px] tabular-nums" style={{ color: 'rgb(55, 53, 47)' }}>${usedUsd.toFixed(2)}</span>
          </div>
        )}

        {isMock && (
          <div className="mt-1 text-[11px] whitespace-nowrap" style={{ color: WARN_TEXT }}>
            Test mode: random moves, no LLM calls
          </div>
        )}

        {hours && (
          <div className="mt-1 text-[11px]" style={{ color: table?.open ? MUTED : WARN_TEXT }}>
            {table?.open ? 'Open' : 'Closed. Open'} daily {hours} your time
          </div>
        )}

        {/* The ask, under a rule at the card's bottom: the card's only filled control. Its hit area reaches 10px above and
            below the pill (::after, nothing drawn), so it is 24px or more tall down to a zoom of 0.66: the stage's floor
            (0.75) on a screen fitStage draws as one picture down to 0.88 (1280x720 is 0.96; round 9). */}
        <div className="mt-2 pt-2 border-t border-notion">
          <a
            href={SPONSORS}
            target="_blank"
            rel="noopener noreferrer"
            className="relative w-fit flex items-center gap-1 rounded-full px-1.5 text-[11px] font-medium text-white whitespace-nowrap hover:brightness-110 transition-[filter] after:absolute after:-inset-y-2.5 after:inset-x-0 after:content-['']"
            style={{ background: BLUE }}
          >
            {!(error || isCritical) && <Heart size={11} weight="fill" aria-hidden />}
            Sponsor on GitHub
          </a>
        </div>
      </div>
    </div>
  );
}
