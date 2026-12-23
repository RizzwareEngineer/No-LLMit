export type PromptSection = 'blinds' | 'stacks' | 'you' | 'action' | 'legal' | 'other';
export const SECTION_LABEL: Record<PromptSection, string> = {
  blinds: 'Blinds',
  stacks: 'Stacks',
  you: 'Player, position and hole cards',
  action: 'Action so far and the board',
  legal: 'Legal actions',
  other: 'More',
};
export function sectionOf(para: string): PromptSection {
  if (/^Blinds /.test(para)) return 'blinds';
  if (/^Opponents:/.test(para)) return 'stacks';
  if (/^You are /.test(para)) return 'you';
  if (/^(Preflop|Flop|Turn|River)\b/.test(para)) return 'action';
  if (/^Legal actions:/.test(para)) return 'legal';
  return 'other';
}
export const promptSections = (prompt: string): { id: PromptSection; text: string }[] =>
  prompt.split('\n\n').filter(p => p.trim()).map(text => ({ id: sectionOf(text), text }));
