export type Look = { opened: boolean; oneTable: boolean; figures: 'none' | 'shown' | 'fading in' };

export const PIN = 'sticky bg-white';
export const UNDERLINED = 'shadow-[inset_0_-2px_0_var(--color-ink)]';
export const LEADS = 'bg-accent/12', LEADS_OVER_WHITE = 'bg-white bg-linear-to-b from-accent/12 to-accent/12';
export const joining = (joins: boolean) => (joins ? 'add-in add-moves' : '');
