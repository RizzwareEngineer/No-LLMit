export type Look = { opened: boolean; oneTable: boolean; figures: 'none' | 'shown' | 'fading in' };

export const PIN = 'sticky bg-white';
export const LEADS = 'rgba(35, 131, 226, 0.12)';
export const joining = (joins: boolean) => (joins ? 'add-in add-moves' : '');
