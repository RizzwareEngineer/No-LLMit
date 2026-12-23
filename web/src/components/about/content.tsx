'use client';

import type { View } from '@/lib/aboutViews';
import { DONATION, OWNER, OWNER_HANDLE } from '@/lib/copy';
import { BLUE, MUTED } from '@/lib/tokens';

export const RULE = 'rgba(55, 53, 47, 0.16)';
export const fade = (on: boolean, instant = false) => `${instant ? '' : `motion-safe:duration-(--fade-ms) ${on ? 'motion-safe:transition-opacity' : 'motion-safe:transition-[opacity,visibility]'}`} ${on ? '' : 'opacity-0 invisible'}`;

export const hold = (on: boolean) => (on ? '' : 'motion-safe:transition-[visibility] motion-safe:duration-(--fade-ms) invisible');
export const afterSlide = (slides: boolean) => (slides ? 'motion-safe:delay-(--fade-ms)' : '');

export const tabPanel = (view: View, shown: boolean) => ({
  id: `about-view-${view}`,
  role: 'tabpanel',
  'aria-labelledby': `about-tab-${view}`,
  'data-view-panel': view,
  'aria-hidden': !shown || undefined,
  inert: !shown || undefined,
});

export const DETAIL_ROOM = 'md:pr-[180px]';
export function FrameHead({ children, clear = true }: { children: React.ReactNode; clear?: boolean }) {
  return <div className={`mb-s1 flex items-center gap-s3 h-8 ${clear ? `${DETAIL_ROOM} max-md:pr-[150px]` : ''} shrink-0 min-w-0 whitespace-nowrap`}>{children}</div>;
}

export function OwnerLine({ line }: { line: string }) {
  return <><a href={OWNER} target="_blank" rel="noopener noreferrer" className="font-semibold rounded-sm hover:underline outline-none focus-visible:[outline:2px_solid_rgb(35,131,226)]" style={{ color: BLUE }}>{OWNER_HANDLE}</a>{line.slice(OWNER_HANDLE.length)}</>;
}

export function DonationLines({ lastAsWide = false }: { lastAsWide?: boolean }) {
  return (
    <>
      <p className="md:whitespace-nowrap"><OwnerLine line={DONATION[0]} /></p>
      <p className="md:whitespace-nowrap">{DONATION[1]}</p>
      <p className={lastAsWide ? 'w-0 min-w-full' : undefined} style={{ color: MUTED }}>{DONATION[2]}</p>
    </>
  );
}
