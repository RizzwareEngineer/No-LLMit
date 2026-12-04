import { WAITLIST_STEP, type Step } from './aboutSteps';

export type View = 'how' | 'why' | 'next';

export const VIEWS: readonly { id: View; label: string }[] = [
  { id: 'how', label: 'How' },
  { id: 'why', label: 'Why' },
  { id: 'next', label: 'Next' },
];

export const DEFAULT_VIEW: View = 'how';

export function viewAfterKey(now: View, key: string): View | null {
  const at = VIEWS.findIndex(v => v.id === now);
  const n = VIEWS.length;
  switch (key) {
    case 'ArrowRight': return VIEWS[(at + 1) % n].id;
    case 'ArrowLeft': return VIEWS[(at - 1 + n) % n].id;
    case 'Home': return VIEWS[0].id;
    case 'End': return VIEWS[n - 1].id;
    default: return null;
  }
}

export type Jump = { view: View; step: Step; focus: 'waitlist-email' };

export const waitlistJump = (): Jump => ({ view: 'how', step: WAITLIST_STEP, focus: 'waitlist-email' });
