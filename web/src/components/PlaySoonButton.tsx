import { GameController } from '@phosphor-icons/react';

export const PLAY_SOON = 'Play vs. LLMs (coming soon)';
const PLAY_SOON_SHORT = 'Play (soon)';

export default function PlaySoonButton({ line = false }: { line?: boolean }) {
  return (
    <button disabled className={`btn-brutal-disabled px-3 ${line ? 'h-7 whitespace-nowrap' : 'py-1'} text-body flex items-center gap-2`}>
      <GameController size={14} weight="bold" />
      Play vs. LLMs — (coming soon)!
    </button>
  );
}

export function PlayPill() {
  return (
    <button type="button" data-play-pill aria-disabled="true" aria-label={PLAY_SOON} title={PLAY_SOON}
      className="relative z-20 max-md:hidden flex items-center justify-center gap-2 rounded-full border h-10 px-4 text-body leading-5 font-semibold whitespace-nowrap bg-transparent cursor-not-allowed outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[rgb(31,111,196)]"
      style={{ color: 'rgba(55, 53, 47, 0.45)', borderColor: 'rgba(55, 53, 47, 0.14)' }}>
      <GameController size={16} weight="bold" aria-hidden /> {PLAY_SOON_SHORT}
    </button>
  );
}
