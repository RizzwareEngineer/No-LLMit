import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { type ModelStats, noHandsRow } from '@/lib/stats';
import ModelChart from './ModelChart';

const draw = (cumulative_bb: [number, number][], bb100_ci: ModelStats['bb100_ci'] = null) =>
  renderToStaticMarkup(createElement(ModelChart, { m: { ...noHandsRow('A'), hands: cumulative_bb.at(-1)?.[0] ?? 0, cumulative_bb, bb100_ci } }));
const texts = (html: string, attribute: string) => [...html.matchAll(new RegExp(`<span ${attribute}="true"[^>]*>([^<]*)<`, 'g'))].map(m => m[1]);

describe('ModelChart', () => {
  it('says so when the model has played no hand', () => {
    expect(draw([])).toContain('No hands played yet.');
  });

  it.each<[string, [number, number][], string, string[]]>([
    ['one hand', [[0, 0], [1, -1]], '−1.0', ['0', '1']],
    ['a flat line', [[0, 0], [1, 0], [2, 0]], '0.0', ['0', '1', '2']],
    ['only losses', [[0, 0], [10, -5], [19, -40]], '−40.0', ['0', '5', '10', '15']],
  ])('draws %s without a band when there is no 95%% range', (_, curve, last, hands) => {
    const html = draw(curve);
    expect(texts(html, 'data-last-value')).toEqual([last]);
    expect(texts(html, 'data-hand-mark')).toEqual(hands);
    expect(html.match(/<path /g)).toHaveLength(1);
    expect(html).not.toContain('Shaded');
    expect(html).toContain('<caption>A: Big blinds won</caption>');
    expect(html).toContain('<tr><th scope="col">Hand</th><th scope="col">bb</th></tr>');
    expect(html).not.toMatch(/NaN|Infinity/);
  });

  it('keeps the whole band inside the value axis', () => {
    const html = draw([[0, 0], [100, 10]], [-10, 30]);
    const [, top, height] = html.match(/viewBox="0 (-?[\d.]+) 100 ([\d.]+)"/)!.map(Number);
    expect(top).toBeLessThan(-30);
    expect(top + height).toBeGreaterThan(10);
  });

  it('reads out each value with the low and the high end of its band', () => {
    const html = draw([[0, 0], [100, 10]], [-10, 30]);
    expect(html).toContain('<caption>A: Big blinds won with 95% band</caption>');
    expect(html).toContain('<th scope="row">100</th><td>+10.0</td><td>−10.0</td><td>+30.0</td>');
  });

  it('puts a win near the top and a loss near the bottom', () => {
    const height = (last: number) => Number(draw([[0, 0], [100, last]]).match(/data-last-value="true"[^>]*top:([\d.]+)%/)![1]);
    expect(height(10)).toBeLessThan(10);
    expect(height(-10)).toBeGreaterThan(90);
  });
});
