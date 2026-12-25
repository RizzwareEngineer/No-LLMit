export const SAY: Record<string, string> = { FOLD: 'Fold', CHECK: 'Check', CALL: 'Call', BET: 'Bet', RAISE: 'Raise', ALL_IN: 'All-in' };

export const actionWord = (a: string) => a.toLowerCase().replace('_', '-');

export const APPLIED: Record<string, string> = { FOLD: 'folded', CHECK: 'checked', CALL: 'called', BET: 'bet', RAISE: 'raised', ALL_IN: 'went all-in' };

export const actionLabel = (a: string) => a.replace('_', '-');

export const carriesAmount = (action: string, amount: number) => amount > 0 && action !== 'FOLD' && action !== 'CHECK';
