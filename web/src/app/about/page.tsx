'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft } from '@phosphor-icons/react';
import About from '@/components/About';
import { LiveProvider, useLive } from '@/components/about/live';
import { TopBar } from '@/components/StickyBar';
import { OPEN_STATS } from '@/components/Section';
import { useUsage } from '@/components/UsageIndicator';
import { BLUE } from '@/lib/stats';

function AboutBar() {
  const router = useRouter();
  const { connection, tableNotice, tables, gameState, displayState } = useLive();
  const { usage, error } = useUsage(connection !== 'connecting');
  const label = connection === 'down' ? 'Offline' : tableNotice ? (tableNotice.kind === 'closed' ? 'Closed' : 'Paused') : 'Live';
  const go = {
    table: () => router.push('/'),
    all: () => router.push('/?tables=1'),
    stats: () => { try { sessionStorage.setItem(OPEN_STATS, '1'); } catch {} router.push('/'); },
    about: () => window.scrollTo({ top: 0 }),
  };
  const stakes = gameState?.stakes;
  return (
    <header aria-label="Table status">
      <TopBar show slide={false} blank={!gameState} label={label} tables={tables.length} watching={error ? undefined : usage?.table?.spectators} place="about" go={go} width="max-w-[calc(1264px+32px)]"
        strip={gameState && stakes ? { stakes: `${stakes.smallBlind}/${stakes.bigBlind}`, hand: gameState.handNumber, actor: displayState?.playerName ?? null } : null} />
    </header>
  );
}

export default function AboutPage() {
  return (
    <LiveProvider>
      <AboutBar />
      <div data-page className="min-h-[calc(100svh/var(--k,1))] md:h-[calc(100svh/var(--k,1))] md:overflow-hidden md:[zoom:var(--k,1)] [--bar-k:1]">
        <nav className="md:hidden sticky top-0 z-50 bg-white/85 backdrop-blur-md pb-px shadow-[inset_0_-1px_0_rgba(55,53,47,0.09)]">
          <div className="px-s3 h-11 flex items-center">
            <Link href="/" className="flex items-center gap-s1 rounded px-s2 py-s1 -ml-s2 text-body font-medium hover:bg-[rgba(55,53,47,0.06)]" style={{ color: BLUE }}>
              <ArrowLeft size={13} weight="bold" aria-hidden />
              Back to table
            </Link>
          </div>
        </nav>
        <main className="px-3 lg:px-4 pt-s4 md:pt-[60px] pb-s4">
          <About heading="h1" room={76} />
        </main>
      </div>
    </LiveProvider>
  );
}
