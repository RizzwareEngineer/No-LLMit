import type { ReplyPart } from '@/lib/aboutTurn';
import type { PromptSection } from '@/components/about/promptSections';

export type Mark = { sel: string; part: string; look: 'part' | 'spot' };

const mark = (sel: string, part: string): Mark => ({ sel, part, look: 'part' });
const NAMES = '[data-seat] [data-seat-top] [data-lod-text] > :first-child';
const LOGOS = '[data-seat] [data-lod-logo]';
const STACKS = '[data-seat] [data-seat-top] [data-lod-text] > :nth-child(2)';
const BETS = '[data-bet]';
const BOARD = '[data-felt-cards] [role=img]';
const POT = '[data-lod-pot]';
const seat = (i: number) => `[data-seat="${i}"]`;

export type PromptHot = 'system' | PromptSection;
export function promptMarks(k: PromptHot, a: number): Mark[] {
  const me = a >= 0 ? seat(a) : null;
  switch (k) {
    case 'system': return [mark(NAMES, 'name'), mark(LOGOS, 'logo')];
    case 'blinds': return [mark('[data-blinds]', 'blinds')];
    case 'stacks': return [mark(STACKS, 'stacks')];
    case 'you': return me ? [mark(`${me} [data-lod-logo]`, 'you'), mark(`${me} [data-seat-top] [data-lod-text] > :first-child`, 'you'), mark(`${me} [data-position]`, 'you'), mark(`${me} [data-hole]`, 'you')] : [];
    case 'action': return [mark('[data-seat] [data-action]', 'action'), mark(BOARD, 'action'), mark(POT, 'action')];
    case 'legal': return [mark(BETS, 'legal'), ...(me ? [mark(`${me} [data-seat-top] [data-lod-text] > :nth-child(2)`, 'legal')] : [])];
    case 'other': return [];
  }
}
export function promptPartAt(t: Element, a: number): PromptHot | null {
  if (t.closest('[data-blinds]')) return 'blinds';
  if (t.closest('[data-lod-pot], [data-felt-cards]')) return 'action';
  if (t.closest('[data-bet]')) return 'legal';
  const s = t.closest('[data-seat]');
  if (!s) return null;
  const mine = s.getAttribute('data-seat') === String(a);
  if (t.closest('[data-action]')) return 'action';
  if (mine && t.closest('[data-position], [data-hole], [data-lod-logo], [data-seat-top] [data-lod-text] > :first-child')) return 'you';
  if (t.closest('[data-seat-chips], [data-seat-top] [data-chips]')) return 'stacks';
  if (t.closest('[data-lod-logo], [data-seat-top] [data-lod-text] > :first-child')) return 'system';
  return null;
}
const CAPTION: Mark = { sel: '[data-caption]', part: 'box', look: 'spot' };
export const replyMarks = (k: ReplyPart | null): Mark[] => [k === 'reason' ? mark('[data-lcp="caption-reason"]', 'reason') : CAPTION];
