import { GameController } from '@phosphor-icons/react';
import { CONTROL, PILL } from '@/lib/controls';
import { PLAY_SOON } from '@/lib/copy';

export default function PlaySoonButton({ className = '' }: { className?: string }) {
  return (
    <button type="button" data-play aria-disabled="true" title={PLAY_SOON}
      className={`${PILL.md} shrink-0 border-rule bg-white text-ink/50 cursor-not-allowed ${className}`}>
      <GameController size={CONTROL.md.icon} weight="bold" aria-hidden />
      {PLAY_SOON}
    </button>
  );
}
