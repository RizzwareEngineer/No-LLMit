'use client';

import About from '@/components/About';
import GoodToKnow from '@/components/about/goodToKnow';
import { ABOUT_WINDOW, END_SCREEN } from '@/lib/statsScreens';

const ROOM = 76;

function Wide({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <section aria-label={label} className="relative z-10 h-svh page-x-out bg-(--page)">
      <div data-about-screen className="h-full overflow-hidden page-x pt-[calc(60px*var(--k,1))]">
        <div className="w-full mx-auto md:[zoom:var(--k,1)] md:[--bar-k:1]">{children}</div>
      </div>
    </section>
  );
}

export function AboutWideScreens({ on }: { on: boolean }) {
  return (
    <>
      <Wide label="About">{on && <About heading="h2" room={ROOM} />}</Wide>
      <Wide label="Good to know">{on && <GoodToKnow />}</Wide>
    </>
  );
}

function Phone({ id, label, end = false, className, children }: { id: string; label: string; end?: boolean; className: string; children: React.ReactNode }) {
  return (
    <section id={id} data-screen data-end={end || undefined} aria-label={label} className={`${ABOUT_WINDOW} ${className}`}>
      <div className="panel-scroll h-full overflow-auto">
        <div className="px-3 pt-[calc(var(--top-h)+8px)] pb-[calc(var(--bar-h,0px)+16px)]">{children}</div>
      </div>
    </section>
  );
}

export function AboutPhoneScreens({ className = '' }: { className?: string }) {
  return (
    <>
      <Phone id="about" label="About" className={className}><About heading="h2" /></Phone>
      <Phone id={END_SCREEN} label="Good to know" end className={className}><GoodToKnow /></Phone>
    </>
  );
}
