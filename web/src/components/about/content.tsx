'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { useInView } from 'motion/react';
import { PILL } from '@/lib/controls';
import { joinWaitlist, waitlistCount } from '@/lib/waitlist';
import { DONATION, OWNER_HANDLE } from '@/lib/copy';
import { BLUE, MUTED, TEXT } from '@/lib/tokens';

export const RULE = 'rgba(55, 53, 47, 0.16)';
export const LABEL = 'text-body leading-snug font-semibold uppercase tracking-wider';
export const DATASET_DATE = 'soon';
export const HANDS_A_DAY = 250;
export const SPONSORS = 'https://github.com/sponsors/RizzwareEngineer';
const OWNER = 'https://github.com/RizzwareEngineer';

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

export function Label({ as: Tag = 'p', className = '', children, ...rest }: { as?: 'p' | 'li' | 'span'; className?: string; children: React.ReactNode } & React.HTMLAttributes<HTMLElement>) {
  return <Tag {...rest} className={`text-body leading-normal ${className}`} style={{ color: MUTED }}>{children}</Tag>;
}

export function Fact({ head, line }: { head: string; line: string }) {
  return (
    <div className="flex flex-col">
      <p className="font-bold">{head}</p>
      <p style={{ color: MUTED }}>{line}</p>
    </div>
  );
}

export const CAVEATS: [string, string][] = [
  ['No memory between hands.', 'A model doesn’t remember how anyone played earlier, not even its own last hand.'],
  ['No tells or leaks.', 'The only information is the action on the table.'],
  ['An illegal or unreadable reply gets one retry.', 'If that fails too, it checks if it can, otherwise folds.'],
];

type Status = 'pending' | 'joined' | 'invalid' | 'failed';
const SAID: Partial<Record<Status, string>> = {
  joined: 'You’re on the list.',
  invalid: 'That doesn’t look like an email.',
  failed: 'Couldn’t join right now, try again.',
};
export function Waitlist({ label = 'Join the dataset waitlist' }: { label?: string }) {
  const id = useId();
  const ref = useRef<HTMLFormElement>(null);
  const seen = useInView(ref, { once: true, margin: '0px 0px 300px 0px' });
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
          style={{ borderColor: status === 'invalid' ? 'var(--loss)' : 'rgba(55, 53, 47, 0.2)' }}
        />
        <input type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden className="sr-only" />
        <button type="submit" disabled={status === 'pending'} className={`${PILL.md} shrink-0 bg-white hover:bg-[rgba(35,131,226,0.08)] disabled:opacity-60`} style={{ color: BLUE, borderColor: BLUE }}>{label}</button>
      </div>
      <div className="flex items-center justify-between gap-s2 h-5 text-body whitespace-nowrap">
        <span aria-live="polite" data-waitlist-said className="truncate" style={{ color: status === 'joined' ? TEXT : MUTED }}>{said || ''}</span>
        <Label as="span" data-waitlist-count className={`shrink-0 tabular-nums ${count === null ? 'invisible' : ''}`}>{count ? `${count.toLocaleString('en-US')} on the waitlist` : 'Be the first on the waitlist.'}</Label>
      </div>
    </form>
  );
}
