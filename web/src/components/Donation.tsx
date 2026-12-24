import { Heart } from '@phosphor-icons/react';
import { CONTROL, PILL } from '@/lib/controls';
import { DONATE, DONATION, OWNER, OWNER_HANDLE, SPONSORS } from '@/lib/copy';

export function DonateButton() {
  return (
    <a href={SPONSORS} target="_blank" rel="noopener noreferrer" data-donate
      className={`${PILL.md} shrink-0 border-edge bg-white text-ink hover:bg-wash`}>
      <Heart size={CONTROL.md.icon} weight="fill" aria-hidden className="text-loss" />
      {DONATE}
    </a>
  );
}

export function OwnerLine({ line }: { line: string }) {
  return <><a href={OWNER} target="_blank" rel="noopener noreferrer" className="font-semibold rounded-sm hover:underline outline-none focus-visible:[outline:2px_solid_var(--color-accent)] text-link">{OWNER_HANDLE}</a>{line.slice(OWNER_HANDLE.length)}</>;
}

export function DonationLines({ lastAsWide = false }: { lastAsWide?: boolean }) {
  return (
    <>
      <p className="md:whitespace-nowrap"><OwnerLine line={DONATION[0]} /></p>
      <p className="md:whitespace-nowrap">{DONATION[1]}</p>
      <p className={`${lastAsWide ? 'w-0 min-w-full' : ''} text-muted`}>{DONATION[2]}</p>
    </>
  );
}
