'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useInView } from 'motion/react';
import { BLUE, MUTED } from '@/lib/stats';
import { joinWaitlist, waitlistCount } from '@/lib/waitlist';

export const RULE = 'rgba(55, 53, 47, 0.16)';
export const LABEL = 'text-body leading-snug font-medium uppercase tracking-wider';
export const DATASET_DATE = 'Wednesday, Nov 18';
export const HANDS_A_DAY = 150;
export const SPONSORS = 'https://github.com/sponsors/RizzwareEngineer';

export function Label({ as: Tag = 'p', className = '', children, ...rest }: { as?: 'p' | 'li' | 'span'; className?: string; children: React.ReactNode } & React.HTMLAttributes<HTMLElement>) {
  return <Tag {...rest} className={`text-body leading-normal ${className}`} style={{ color: MUTED }}>{children}</Tag>;
}

export const CAVEATS: [string, string][] = [
  ['No memory between hands.', 'A model doesn’t remember how anyone played earlier, not even its own last hand.'],
  ['No tells or leaks.', 'The only information is the action on the table.'],
  ['An illegal or unreadable reply gets one retry.', 'If that fails too, it checks if it can, otherwise folds.'],
];

// The hours and why donations matter, one sentence a line.
type Status = 'pending' | 'joined' | 'invalid' | 'failed';
const SAID: Partial<Record<Status, string>> = {
  joined: 'You’re on the list.',
  invalid: 'That doesn’t look like an email.',
  failed: 'Couldn’t join right now, try again.',
};
export function Waitlist({ label = 'Join the waitlist', id = 'about-waitlist-email' }: { label?: string; id?: string }) {
  const ref = useRef<HTMLFormElement>(null);
  // On About's dial the form is clipped out of view until its row turns forward: watch the dial's window instead.
  const near = useRef<Element | null>(null);
  useLayoutEffect(() => { near.current = ref.current!.closest('[data-dial]') ?? ref.current; }, []);
  const seen = useInView(near, { once: true, margin: '0px 0px 300px 0px' });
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
    <form ref={ref} onSubmit={submit} noValidate aria-label="Dataset waitlist" className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
        <label htmlFor={id} className="sr-only">Email for the dataset waitlist</label>
        <input
          id={id}
          name="email"
          type="email"
          required
          autoComplete="email"
          placeholder="you@example.com"
          className="min-w-0 flex-1 @md:flex-none @md:w-52 rounded px-2.5 py-1 text-lead bg-white border outline-none focus:border-[rgb(35,131,226)]"
          style={{ borderColor: 'rgba(55, 53, 47, 0.16)' }}
        />
        <input type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden className="sr-only" />
        <button type="submit" disabled={status === 'pending'} className="btn-brutal shrink-0 px-3 py-1 disabled:opacity-60">{label}</button>
        {/* Held in place (invisible) until the count arrives, so the row keeps its height (skeleton-matches). */}
        {/* A phone-narrow About (under @md): the email takes the row beside the button, the count its own line, and the
            status line is held, so a submit never moves what is under it (About's split windows fit to the line). */}
        <Label as="span" data-waitlist-count className={`@max-md:basis-full ${count === null ? 'invisible' : ''}`}>{count ? `${count.toLocaleString('en-US')} on the waitlist` : 'Be the first on the waitlist.'}</Label>
      </div>
      <div aria-live="polite" className="-mt-1.5 @max-md:mt-0 @max-md:h-[21px]">{said && <Label className="mt-1.5 @max-md:mt-0">{said}</Label>}</div>
    </form>
  );
}

// The main ask: a stats card with the screen's only filled button (about-support-prominent).
export function Out({ href, children }: { href: string; children: React.ReactNode }) {
  return <a href={href} target="_blank" rel="noopener noreferrer" className="hover:underline" style={{ color: BLUE }}>{children}</a>;
}

// The last row: the repo and the handle, centred, in a 29px row (its height when the owner picked this layout).
