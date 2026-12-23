import { describe, expect, it } from 'vitest';
import { openerOf, panelAfter, panelSide, type OpenPanel } from './panelState';

describe('the open panel', () => {
  const prompts: OpenPanel = { name: 1, side: 'left', row: null }, caveats: OpenPanel = { ...prompts, name: 'caveats' };

  it('opens, and gives way to another panel', () => {
    expect(panelAfter(null, { kind: 'open', panel: prompts })).toBe(prompts);
    expect(panelAfter(prompts, { kind: 'open', panel: caveats })).toBe(caveats);
  });

  it('closes by its own name only, so that the close button of a panel on its way out leaves the new one open', () => {
    expect(panelAfter(prompts, { kind: 'close', name: 1 })).toBeNull();
    expect(panelAfter(caveats, { kind: 'close', name: 1 })).toBe(caveats);
    expect(panelAfter(null, { kind: 'close', name: 1 })).toBeNull();
  });

  it('goes with a step click or a change of tab', () => {
    expect(panelAfter(prompts, { kind: 'leave' })).toBeNull();
  });

  it('gives the focus back to what opened it', () => {
    expect(([1, 2, 3, 'caveats'] as const).map(openerOf)).toEqual(['[data-detail-action="1"]', '[data-detail-action="2"]', '[data-more], [data-more-link]', '[data-caveats]']);
  });

  it('stands on the other half than the seat, and left when there is no seat', () => {
    expect([panelSide(100, 1000), panelSide(500, 1000), panelSide(900, 1000), panelSide(null, 1000), panelSide(0, 0)]).toEqual(['right', 'left', 'left', 'left', 'left']);
  });
});
