'use client';

import { Cards, ChartLine, Info } from '@phosphor-icons/react';
import { BLUE, MUTED } from '@/lib/tokens';

export type Tab = 'table' | 'stats' | 'about';
const TABS = [['table', 'Table', Cards], ['stats', 'Stats', ChartLine], ['about', 'About', Info]] as const;

export default function TabBar({ tab, onTab }: { tab: Tab; onTab: (t: Tab) => void }) {
  return (
    <nav data-tab-bar aria-label="Sections" className="md:hidden fixed bottom-0 inset-x-0 z-40 flex border-t border-notion bg-white pb-[env(safe-area-inset-bottom)]">
      {TABS.map(([id, label, Icon]) => (
        <button
          key={id}
          type="button"
          onClick={() => onTab(id)}
          aria-current={tab === id ? 'page' : undefined}
          className="flex-1 h-[52px] flex flex-col items-center justify-center gap-s1 text-small font-semibold"
          style={{ color: tab === id ? BLUE : MUTED }}
        >
          <Icon size={22} weight={tab === id ? 'fill' : 'regular'} aria-hidden />
          {label}
        </button>
      ))}
    </nav>
  );
}
