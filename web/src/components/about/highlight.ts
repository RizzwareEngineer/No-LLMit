import { useState } from 'react';
import { promptMarks, promptPartAt, replyMarks, type Mark, type PromptHot } from '@/components/about/promptMarks';
import type { Step } from '@/lib/aboutSteps';
import type { ReplyPart } from '@/lib/aboutTurn';

export type Part = PromptHot | ReplyPart;
export type TableMarks = { step: Step; marks: Mark[]; dim: boolean; seats: number[] };
export type Highlight = { part: Part | null; point: (part: Part, on: boolean) => void };

export function useHighlight(step: Step) {
  const [at, setAt] = useState<{ step: Step; part: Part } | null>(null);
  return {
    part: at?.step === step ? at.part : null,
    point: (part: Part, on: boolean) => setAt(now => (on ? { step, part } : now?.part === part ? null : now)),
    show: (part: Part | null) => setAt(part && { step, part }),
  };
}

export function partOnTable(step: Step, t: Element, asked: number): Part | null {
  if (step === 1) return promptPartAt(t, asked);
  return step === 2 && t.closest('[data-caption]') ? 'reason' : null;
}

export function tableMarks(step: Step, part: Part | null, asked: number, players: readonly { name: string }[]): TableMarks {
  const marks = step === 1 && part ? promptMarks(part as PromptHot, asked) : step === 2 ? replyMarks(part as ReplyPart | null) : [];
  return { step, marks, dim: step <= 2 && part !== null, seats: step === 1 && !part ? players.flatMap((p, i) => (p.name ? [i] : [])) : [] };
}
