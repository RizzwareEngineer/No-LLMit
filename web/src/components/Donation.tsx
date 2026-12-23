import { Heart } from '@phosphor-icons/react';
import { ICON, PILL } from '@/lib/controls';
import { DONATE, DONATION, OWNER, OWNER_HANDLE, SPONSORS } from '@/lib/copy';
import { BLUE, LOSS, MUTED, TEXT } from '@/lib/tokens';

const DONATE_STYLE = { color: TEXT, borderColor: 'rgba(55, 53, 47, 0.2)' } as const;

export function DonateButton() {
  return (
    <a href={SPONSORS} target="_blank" rel="noopener noreferrer" data-donate
      className={`${PILL.md} shrink-0 bg-white hover:bg-[rgba(55,53,47,0.04)]`} style={DONATE_STYLE}>
      <Heart size={ICON.md} weight="fill" aria-hidden style={{ color: LOSS }} />
      {DONATE}
    </a>
  );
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
