import { GameController } from '@phosphor-icons/react';

export default function PlaySoonButton() {
  return (
    <button disabled className="btn-brutal-disabled px-3 py-1 text-body flex items-center gap-2">
      <GameController size={14} weight="bold" />
      Play vs. LLMs — (coming soon)!
    </button>
  );
}
