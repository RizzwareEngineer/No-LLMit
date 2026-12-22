import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { assert, test } from 'vitest';
import type { UsagePayload } from '@/lib/contract';
import UsageIndicator, { usageBars } from './UsageIndicator';

const usage = (o: Partial<UsagePayload> = {}): UsagePayload => ({
  table: { callsToday: 2480, dailyCallCap: 5000, open: true, openHour: 0, closeHour: 0, spectators: 3 },
  tables: { '5-10-200bb': { callsToday: 620 }, '1-2-200bb': { callsToday: 1860 } },
  ...o,
});

test('two bars on one scale, the first for the table in view and the second for all tables, a table with no count a dash', () => {
  const [mine, all] = usageBars(usage(), '5-10-200bb');
  assert.deepEqual(mine, { key: 'table', label: 'This table', calls: 620, share: 620 / 5000, text: '620' });
  assert.deepEqual(all, { key: 'all', label: 'All tables', calls: 2480, share: 2480 / 5000, text: '2,480 / 5,000' });
  assert.deepEqual(usageBars(usage(), '1-2-200bb')[0].share, 1860 / 5000);
  assert.deepEqual(usageBars(usage(), '25-50-200bb')[0], { key: 'table', label: 'This table', calls: null, share: 0, text: '–' });
  assert.strictEqual(usageBars(usage({ tables: undefined }), '5-10-200bb')[0].text, '–');
  assert.strictEqual(usageBars(usage(), null)[0].calls, null);
});

test('no usage or an error shows question marks and empty bars, and the bars never run past full or below empty', () => {
  for (const bars of [usageBars(null, '5-10-200bb'), usageBars(usage(), '5-10-200bb', true)]) {
    assert.deepEqual(bars.map(b => [b.share, b.text]), [[0, '–'], [0, '???']]);
  }
  const over = usageBars(usage({ table: { callsToday: 6000, dailyCallCap: 5000, open: true, openHour: 0, closeHour: 0, spectators: 0 }, tables: { a: { callsToday: 7000 } } }), 'a');
  assert.deepEqual(over.map(b => b.share), [1, 1]);
  const none = usageBars(usage({ table: { callsToday: 0, dailyCallCap: 0, open: true, openHour: 0, closeHour: 0, spectators: 0 } }), '5-10-200bb');
  assert.deepEqual(none.map(b => b.share), [0, 0]);
});

test('the bars turn red past 80 percent of the daily cap, and are amber, not red, at exactly 80 percent and at 79 percent', () => {
  const fills = (callsToday: number) => [...renderToStaticMarkup(createElement(UsageIndicator, {
    usage: usage({ table: { callsToday, dailyCallCap: 5000, open: true, openHour: 0, closeHour: 0, spectators: 0 } }), error: false, tableKey: null,
  })).matchAll(/role="meter"[^>]*><div[^>]*background:([^;"]+)/g)].map(m => m[1]);
  assert.deepEqual(fills(4050), ['rgb(235, 87, 87)', 'rgb(235, 87, 87)']);
  assert.deepEqual(fills(4000), ['rgb(203, 145, 47)', 'rgb(203, 145, 47)']);
  assert.lengthOf(fills(3950), 2);
  assert.notInclude(fills(3950), 'rgb(235, 87, 87)');
});
