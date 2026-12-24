'use client';

import { Cards, ChartLine, Info } from '@phosphor-icons/react';
import { pageTo, pageToTop, useScreen } from '@/components/paging/paging';

const TABS = [['table', 'Table', Cards], ['stats', 'Stats', ChartLine], ['about', 'About', Info]] as const;
type Tab = (typeof TABS)[number][0];

function goTo(tab: Tab) {
  if (tab === 'table') pageToTop('instant');
  else pageTo(tab === 'about' ? 'about' : 'phone-stats', true);
}

export default function TabBar({ tableInView }: { tableInView: boolean }) {
  const screen = useScreen(), tab: Tab = tableInView ? 'table' : screen === 'about' ? 'about' : 'stats';
  return (
    <nav data-tab-bar aria-label="Sections" className="md:hidden fixed bottom-0 inset-x-0 z-40 flex border-t border-line bg-white pb-[env(safe-area-inset-bottom)]">
      {TABS.map(([id, label, Icon]) => (
        <button
          key={id}
          type="button"
          onClick={() => { if (id !== 'stats' || tab !== 'stats') goTo(id); }}
          aria-current={tab === id ? 'page' : undefined}
          className={`flex-1 h-[52px] flex flex-col items-center justify-center gap-s1 text-small font-semibold ${tab === id ? 'text-link' : 'text-muted'}`}
        >
          <Icon size={22} weight={tab === id ? 'fill' : 'regular'} aria-hidden />
          {label}
        </button>
      ))}
    </nav>
  );
}
