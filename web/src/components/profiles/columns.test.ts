import { expect, it } from 'vitest';
import { CARD_COLUMNS, CARD_GROUPS } from './columns';

it('gives every column a label and an explanation, and no figure, label or explanation twice', () => {
  for (const { key, label, means } of CARD_COLUMNS) expect([label.trim(), means.trim()], key).not.toContain('');
  for (const field of ['key', 'label', 'means'] as const) expect(new Set(CARD_COLUMNS.map(c => c[field])).size, field).toBe(CARD_COLUMNS.length);
  expect(CARD_GROUPS.map(g => g.label)).toEqual(['Results', 'Preflop', 'Postflop', 'Mistakes']);
});
