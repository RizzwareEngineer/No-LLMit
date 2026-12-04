import type { Mark } from '@/components/about/live';
import type { ReplyPart } from '@/lib/aboutTurn';
import type { PromptSection } from '@/lib/aboutData';

const tight = (sel: string, part?: string, strong = false): Mark => ({ n: '', sel, all: true, look: 'tight', part, strong });
const NAMES = '[data-seat] [data-seat-top] [data-lod-text] > :first-child';
const LOGOS = '[data-seat] [data-lod-logo]';
const STACKS = '[data-seat] [data-seat-top] [data-lod-text] > :nth-child(2)';
const BETS = '[data-bet]';
const BOARD = '[data-felt-cards] [role=img]';
const POT = '[data-lod-pot]';
export const seat = (i: number) => `[data-seat="${i}"]`;

export type PromptHot = 'system' | PromptSection;
export function promptMarks(k: PromptHot, a: number): Mark[] {
  const me = a >= 0 ? seat(a) : null;
  const m = (sel: string, part: string) => tight(sel, part, true);
  switch (k) {
    case 'system': return [m(NAMES, 'name'), m(LOGOS, 'logo')];
    case 'blinds': return [m('[data-blinds]', 'blinds')];
    case 'stacks': return [m(STACKS, 'stacks')];
    case 'you': return me ? [m(`${me} [data-lod-logo]`, 'you'), m(`${me} [data-seat-top] [data-lod-text] > :first-child`, 'you'), m(`${me} [data-position]`, 'you'), m(`${me} [data-hole]`, 'you')] : [];
    case 'action': return [m('[data-seat] [data-action]', 'action'), m(BOARD, 'action'), m(POT, 'action')];
    case 'legal': return [m(BETS, 'legal'), ...(me ? [m(`${me} [data-seat-top] [data-lod-text] > :nth-child(2)`, 'legal')] : [])];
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
const CAPTION_BOX = '[data-caption] || [data-prompt-caption]';
const boxMark: Mark = { n: '', sel: CAPTION_BOX, look: 'spot', part: 'box' };
export const replyMarks = (k: ReplyPart | null): Mark[] => (k === 'reason' ? [tight('[data-lcp="caption-reason"]', 'reason', true)] : [boxMark]);
