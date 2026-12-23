'use client';

import { useInView } from 'motion/react';
import { useEffect, useId, useRef, useState } from 'react';
import DonateButton from '@/components/DonateButton';
import PlaySoonButton from '@/components/PlaySoonButton';
import { DonationLines, fade, tabPanel } from '@/components/about/content';
import { PILL } from '@/lib/controls';
import { BLUE, LOSS, MUTED, TEXT } from '@/lib/tokens';
import { joinWaitlist, waitlistCount } from '@/lib/waitlist';

type Status = 'pending' | 'joined' | 'invalid' | 'failed';
const SAID: Partial<Record<Status, string>> = {
  joined: 'You’re on the list.',
  invalid: 'That doesn’t look like an email.',
  failed: 'Couldn’t join right now, try again.',
};
const COUNT_AHEAD = 300;
const DATASET_DATE = 'soon';
function Waitlist() {
  const id = useId();
  const ref = useRef<HTMLFormElement>(null);
  const seen = useInView(ref, { once: true, margin: `0px 0px ${COUNT_AHEAD}px 0px` });
  const [count, setCount] = useState<number | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  useEffect(() => {
    if (seen) waitlistCount().then(setCount, () => {});
  }, [seen]);
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget, data = new FormData(form);
    if (data.get('website')) return setStatus('joined');
    if (!form.checkValidity()) return setStatus('invalid');
    setStatus('pending');
    try {
      const r = await joinWaitlist(String(data.get('email')).trim());
      if (r === 'invalid') return setStatus('invalid');
      if (typeof r.count === 'number') setCount(r.count);
      setStatus('joined');
    } catch {
      setStatus('failed');
    }
  };
  const said = status && SAID[status];
  return (
    <form ref={ref} onSubmit={submit} noValidate aria-label="Dataset waitlist" className="flex flex-col gap-s1">
      <div className="flex items-center gap-s2 h-8">
        <label htmlFor={id} className="shrink-0 text-body font-semibold">Email</label>
        <input
          id={id}
          name="email"
          type="email"
          required
          autoComplete="email"
          placeholder="you@example.com"
          aria-invalid={status === 'invalid' || undefined}
          className="min-w-0 flex-1 h-8 rounded-full px-s3 text-body bg-white border outline-none focus:border-[rgb(35,131,226)]"
          style={{ borderColor: status === 'invalid' ? LOSS : 'rgba(55, 53, 47, 0.2)' }}
        />
        <input type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden className="sr-only" />
        <button type="submit" disabled={status === 'pending'} className={`${PILL.md} shrink-0 bg-white hover:bg-[rgba(35,131,226,0.08)] disabled:opacity-60`} style={{ color: BLUE, borderColor: BLUE }}>Join the dataset waitlist</button>
      </div>
      <div className="flex items-center justify-between gap-s2 h-5 text-body whitespace-nowrap">
        <span aria-live="polite" data-waitlist-said className="truncate" style={{ color: status === 'joined' ? TEXT : MUTED }}>{said || ''}</span>
        <span data-waitlist-count className={`text-body leading-normal shrink-0 tabular-nums ${count === null ? 'invisible' : ''}`} style={{ color: MUTED }}>{count ? `${count.toLocaleString('en-US')} on the waitlist` : 'Be the first on the waitlist.'}</span>
      </div>
    </form>
  );
}

function Column({ id, title, action, children }: { id: string; title: React.ReactNode; action: React.ReactNode; children: React.ReactNode }) {
  return (
    <section aria-labelledby={`next-${id}`} className="flex flex-col items-start gap-s3 min-w-0 py-s6 text-body leading-normal md:grid md:grid-rows-subgrid md:row-span-3 md:text-small md:py-0 md:px-s8 md:first:pl-0 md:last:pr-0">
      <h3 id={`next-${id}`} className="text-body leading-snug font-semibold uppercase tracking-wider" style={{ color: MUTED }}>{title}</h3>
      <div className="flex flex-col min-w-0">{children}</div>
      <div className="flex items-center">{action}</div>
    </section>
  );
}

export default function Next({ shown }: { shown: boolean }) {
  return (
    <section {...tabPanel('next', shown)} className={`[grid-area:1/1] flex flex-col md:justify-center md:items-center min-h-0 min-w-0 ${fade(shown)}`}>
      <div className={`w-full flex flex-col divide-y divide-[rgba(55,53,47,0.16)] md:w-fit md:max-w-full md:grid md:grid-cols-[repeat(3,max-content)] md:divide-y-0 md:divide-x ${shown ? 'motion-safe:animate-[fade-in_var(--fade-ms)_ease-out]' : ''}`}>
        <Column id="donations" title="Donations" action={<DonateButton />}>
          <DonationLines lastAsWide />
        </Column>
        <Column id="dataset" title="Open-source dataset" action={<Waitlist />}>
          <p className="font-bold md:whitespace-nowrap">Every hand history joins a free, open-source dataset {DATASET_DATE}.</p>
          <p className="md:whitespace-nowrap" style={{ color: MUTED }}>Parquet on Hugging Face, CC BY 4.0, updated every night.</p>
        </Column>
        <Column id="play" title={<>Play vs. <span className="normal-case">LLMs</span></>} action={<PlaySoonButton />}>
          <p className="md:whitespace-nowrap">Take on the models yourself.</p>
        </Column>
      </div>
    </section>
  );
}
