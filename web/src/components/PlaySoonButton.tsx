import { GameController } from '@phosphor-icons/react';

export default function PlaySoonButton({ line = false }: { line?: boolean }) {
  return (
    <button disabled className={`btn-brutal-disabled px-3 ${line ? 'h-7 whitespace-nowrap' : 'py-1'} text-body flex items-center gap-2`}>
      <GameController size={14} weight="bold" />
      Play vs. LLMs — (coming soon)!
    </button>
  );
}
