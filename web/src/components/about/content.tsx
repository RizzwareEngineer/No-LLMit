'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { useInView } from 'motion/react';
import { PILL } from '@/lib/controls';
import { joinWaitlist, waitlistCount } from '@/lib/waitlist';
import { DONATION, OWNER, OWNER_HANDLE } from '@/lib/copy';
import { BLUE, LOSS, MUTED, TEXT } from '@/lib/tokens';

export const RULE = 'rgba(55, 53, 47, 0.16)';
export const LABEL = 'text-body leading-snug font-semibold uppercase tracking-wider';
export const DATASET_DATE = 'soon';
export const HANDS_A_DAY = 250;
export const fade = (on: boolean, instant = false) => `${instant ? '' : `motion-safe:duration-(--fade-ms) ${on ? 'motion-safe:transition-opacity' : 'motion-safe:transition-[opacity,visibility]'}`} ${on ? '' : 'opacity-0 invisible'}`;

export function OwnerLine({ line }: { line: string }) {
  return <><a href={OWNER} target="_blank" rel="noopener noreferrer" className="font-semibold rounded-sm hover:underline outline-none focus-visible:[outline:2px_solid_rgb(35,131,226)]" style={{ color: BLUE }}>{OWNER_HANDLE}</a>{line.slice(OWNER_HANDLE.length)}</>;
}

export function DonationLines({ inColumn = false }: { inColumn?: boolean }) {
  const line = inColumn ? undefined : 'md:whitespace-nowrap';
  return (
    <>
      <p className={line}><OwnerLine line={DONATION[0]} /></p>
      <p className={line}>{DONATION[1]}</p>
      <p className={inColumn ? 'w-0 min-w-full' : undefined} style={{ color: MUTED }}>{DONATION[2]}</p>
    </>
  );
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
export function Waitlist() {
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
      <div className="flex items-center gap-s2 min-h-8 max-md:flex-wrap">
        <label htmlFor={id} className="shrink-0 text-body font-semibold">Email</label>
        <input
          id={id}
          name="email"
          type="email"
          required
          autoComplete="email"
          placeholder="you@example.com"
          aria-invalid={status === 'invalid' || undefined}
          className="min-w-[160px] max-md:min-w-[192px] flex-1 md:w-full h-8 rounded-full px-s3 text-body max-md:text-lead bg-white border outline-none focus:border-[rgb(35,131,226)]"
          style={{ borderColor: status === 'invalid' ? LOSS : 'rgba(55, 53, 47, 0.2)' }}
        />
        <input type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden className="sr-only" />
        <button type="submit" disabled={status === 'pending'} className={`${PILL.md} shrink-0 bg-white hover:bg-[rgba(35,131,226,0.08)] disabled:opacity-60`} style={{ color: BLUE, borderColor: BLUE }}>Join the dataset waitlist</button>
      </div>
      <div className="flex items-center justify-between gap-s2 max-md:max-[432px]:gap-0 h-5 text-body whitespace-nowrap max-md:max-[432px]:flex-col-reverse max-md:max-[432px]:justify-end max-md:max-[432px]:items-start max-md:max-[432px]:h-10 max-md:max-[432px]:leading-5">
        <span aria-live="polite" data-waitlist-said className="truncate" style={{ color: status === 'joined' ? TEXT : MUTED }}>{said || ''}</span>
        <span data-waitlist-count className={`text-body leading-normal max-md:max-[432px]:leading-5 shrink-0 tabular-nums ${count === null ? 'invisible' : ''}`} style={{ color: MUTED }}>{count ? `${count.toLocaleString('en-US')} on the waitlist` : 'Be the first on the waitlist.'}</span>
      </div>
    </form>
  );
}
