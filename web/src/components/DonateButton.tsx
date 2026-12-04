import { Heart } from '@phosphor-icons/react';
import { SPONSORS } from '@/components/about/content';
import { ICON, PILL } from '@/lib/controls';
import { DONATE } from '@/lib/copy';
import { TEXT } from '@/lib/tokens';

const DONATE_STYLE = { color: TEXT, borderColor: 'rgba(55, 53, 47, 0.2)' } as const;
const HEART = 'var(--loss)';

export default function DonateButton({ className = '' }: { className?: string }) {
  return (
    <a href={SPONSORS} target="_blank" rel="noopener noreferrer" data-donate
      className={`${PILL.md} shrink-0 bg-white hover:bg-[rgba(55,53,47,0.04)] ${className}`} style={DONATE_STYLE}>
      <Heart size={ICON.md} weight="fill" aria-hidden style={{ color: HEART }} />
      {DONATE}
    </a>
  );
}
