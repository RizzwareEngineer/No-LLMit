import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { type ModelStats, noHandsRow } from '@/lib/stats';
import ModelDrawer from './ModelDrawer';

const NAME = 'Claude Haiku 5.5';
const draw = (models: ModelStats[] | null, error: string | null = null) =>
  renderToStaticMarkup(createElement(ModelDrawer, { models, error, name: NAME, onClose: () => {} }));

describe('ModelDrawer for a model without figures', () => {
  it.each<[string, ModelStats[] | null, string | null, string]>([
    ['the statistics have not arrived', null, null, 'Stats are loading…'],
    ['the statistics failed to load', null, 'no server', 'Stats are unavailable right now (no server). Try again in a minute.'],
    ['no hand has been played', [], null, 'No hands played yet.'],
    ['only others have played', [noHandsRow('A')], null, 'No hands played yet.'],
  ])('names it and its logo when %s', (_, models, error, message) => {
    const html = draw(models, error);
    expect(html).toMatch(new RegExp(`<h2[^>]*>${NAME}</h2>`));
    expect(html).toContain(`alt="${NAME} logo"`);
    expect(html).toContain(`>${message}</p>`);
  });
});
