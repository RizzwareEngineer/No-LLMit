import { afterTileMove, closeTile, tileState } from '@/components/stats/tileMoves';
import { pagingFrom, screens, scrollToScreen } from '@/lib/paging';
import { pageStep } from '@/lib/snap';

export function pageBy(dir: 1 | -1): boolean {
  const again = () => { pageBy(dir); };
  if (afterTileMove(again)) return true;
  const step = pageStep(screens(), pagingFrom(), window.innerHeight, dir, tileState().tile !== null);
  if (!step) return false;
  if (step === 'close tile') {
    closeTile();
    if (dir > 0) afterTileMove(again);
  } else scrollToScreen(step.id, Math.min(step.top, document.documentElement.scrollHeight - window.innerHeight));
  return true;
}
