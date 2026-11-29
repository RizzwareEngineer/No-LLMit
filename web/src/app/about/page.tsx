'use client';

import Link from 'next/link';
import { ArrowLeft } from '@phosphor-icons/react';
import About from '@/components/About';
import { LiveProvider } from '@/components/about/live';
import { BLUE } from '@/lib/stats';

export default function AboutPage() {
  return (
    <div data-page className="min-h-[calc(100svh/var(--k,1))] md:h-[calc(100svh/var(--k,1))] md:overflow-hidden md:[zoom:var(--k,1)] [--bar-k:1]">
      <nav className="sticky top-0 z-50 bg-white/85 backdrop-blur-md pb-px shadow-[inset_0_-1px_0_rgba(55,53,47,0.09)]">
        <div className="max-w-[1264px] mx-auto px-3 lg:px-4 h-11 flex items-center">
          <Link href="/" className="flex items-center gap-1 rounded px-2 py-1 -ml-2 text-body font-medium hover:bg-[rgba(55,53,47,0.06)]" style={{ color: BLUE }}>
            <ArrowLeft size={13} weight="bold" aria-hidden />
            Back to table
          </Link>
        </div>
      </nav>
      <main className="px-3 lg:px-4 pt-4 pb-4">
        <LiveProvider>
          <About heading="h1" room={76} />
        </LiveProvider>
      </main>
    </div>
  );
}
