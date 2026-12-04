import { GameController } from '@phosphor-icons/react';
import { ICON, PILL } from '@/lib/controls';
import { PLAY_SOON } from '@/lib/copy';

const PLAY_STYLE = { color: 'rgba(55, 53, 47, 0.5)', borderColor: 'rgba(55, 53, 47, 0.16)' } as const;

export default function PlaySoonButton({ className = '' }: { className?: string }) {
  return (
    <button type="button" data-play aria-disabled="true" title={PLAY_SOON}
      className={`${PILL.md} shrink-0 bg-white cursor-not-allowed ${className}`} style={PLAY_STYLE}>
      <GameController size={ICON.md} weight="bold" aria-hidden />
      {PLAY_SOON}
    </button>
  );
}
