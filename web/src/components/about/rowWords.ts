import { APPLIED, SAY, actionWord } from '@/lib/actions';
import type { ColKey, DataRow, Saw } from './log';
import { grouped } from '@/lib/format';
import { positionOf } from '@/lib/positions';
import { DASH } from '@/lib/stats';

const SUIT: Record<string, string> = { s: '♠', h: '♥', d: '♦', c: '♣' };
export const RED_SUITS = '♥♦';
export const cardText = (c: string) => `${c[0] === 'T' ? '10' : c[0]}${SUIT[c[1]] ?? c[1] ?? ''}`;
export const cardsText = (cs: readonly string[]) => cs.map(cardText).join(' ');
export const CARD_RE = /(?:10|[2-9JQKA])[♠♥♦♣]/g;

export const positionWords = (p: string) => positionOf(p.toUpperCase())?.word ?? p.toLowerCase();

const MINUS = '\u2212';
const oneDecimal = (n: number) => (Math.round(Math.abs(n) * 10) / 10).toLocaleString('en-US', { maximumFractionDigits: 1 });
export const bbText = (chips: number, bb: number) => `${bb > 0 ? oneDecimal(chips / bb) : grouped(chips)} BB`;

export function sawText(s: Saw, bb: number): string {
  const street = s.street === 'preflop' || !s.board.length ? s.street : `${s.street} ${cardsText(s.board)}`;
  return [
    cardsText(s.hole), s.position && positionWords(s.position), street,
    `pot ${bbText(s.pot, bb)}`, s.toCall > 0 && `to call ${bbText(Math.min(s.toCall, s.stack), bb)}`, `stack ${bbText(s.stack, bb)}`,
  ].filter(Boolean).join(' · ');
}

export function moveText(action: string, amount: number, bb: number, sized: Saw['sized']): string {
  if (action === 'BET' || action === 'RAISE') {
    const word = action === 'BET' || sized === 'bet' ? SAY.BET : `${SAY.RAISE} to`;
    return amount > 0 ? `${word} ${bbText(amount, bb)}` : word.replace(' to', '');
  }
  return SAY[action] ?? actionWord(action);
}

export const MISSED: Record<string, string> = { illegal: 'illegal reply', unparseable: 'unreadable reply', timeout: 'no reply', api_error: 'no reply', service_error: 'no reply' };

export type Did = { move: string; note: string };
export function didOf(r: Pick<DataRow, 'status' | 'action' | 'amount' | 'retried' | 'bb' | 'saw'>): Did {
  const note = r.status !== 'ok' ? `${MISSED[r.status] ?? 'unplayable reply'}, ${APPLIED[r.action] ?? actionWord(r.action)}` : r.retried ? 'second try' : '';
  return { move: moveText(r.action, r.amount, r.bb, r.saw.sized), note };
}

export const reasonOf = (r: Pick<DataRow, 'parsed'>) => r.parsed?.reason ?? '';
export const NO_REASON = 'no readable reason';
export const quoted = (s: string) => `“${s}”`;

export function netText(net: number | null, bb: number): string {
  if (net === null) return DASH;
  const sign = net > 0 ? '+' : net < 0 ? MINUS : '';
  return `${sign}${bbText(net, bb)}`;
}

export function cellText(r: DataRow, k: ColKey): string {
  switch (k) {
    case 'model': return r.model;
    case 'saw': return sawText(r.saw, r.bb);
    case 'did': { const d = didOf(r); return [d.move, d.note].filter(Boolean).join(' · '); }
    case 'why': { const w = reasonOf(r); return w ? quoted(w) : NO_REASON; }
    case 'result': return netText(r.net, r.bb);
  }
}

export const rowLabel = (hand: number | null, turn: number | null): string => (hand === null || turn === null ? '' : `Hand ${hand} · decision ${turn}`);
