import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { assert, test } from 'vitest';
import type { UsagePayload } from '@/lib/contract';
import UsageIndicator, { usageBars } from './UsageIndicator';

const usage = (o: Partial<UsagePayload> = {}): UsagePayload => ({
  table: { callsToday: 2480, dailyCallCap: 5000, open: true, spectators: 3 },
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
  const over = usageBars(usage({ table: { callsToday: 6000, dailyCallCap: 5000, open: true, spectators: 0 }, tables: { a: { callsToday: 7000 } } }), 'a');
  assert.deepEqual(over.map(b => b.share), [1, 1]);
  const none = usageBars(usage({ table: { callsToday: 0, dailyCallCap: 0, open: true, spectators: 0 } }), '5-10-200bb');
  assert.deepEqual(none.map(b => b.share), [0, 0]);
});

test('the bars turn red past 80 percent of the daily cap, and are amber, not red, at exactly 80 percent and at 79 percent', () => {
  const fills = (callsToday: number) => [...renderToStaticMarkup(createElement(UsageIndicator, {
    usage: usage({ table: { callsToday, dailyCallCap: 5000, open: true, spectators: 0 } }), error: false, tableKey: null,
  })).matchAll(/role="meter"[^>]*><div[^>]*background:([^;"]+)/g)].map(m => m[1]);
  assert.deepEqual(fills(4050), ['var(--color-error)', 'var(--color-error)']);
  assert.deepEqual(fills(4000), ['var(--color-warning)', 'var(--color-warning)']);
  assert.lengthOf(fills(3950), 2);
  assert.notInclude(fills(3950), 'var(--color-error)');
});

test('the spend of the day shows with its limit and colours the bars too, and is left out for mock models', () => {
  const drawn = (llm: UsagePayload['llm']) => renderToStaticMarkup(createElement(UsageIndicator, { usage: usage({ llm }), error: false, tableKey: null }));
  const spent = drawn({ provider: 'openrouter', spend: { used_usd: 4.5, limit_usd: 5 } });
  assert.include(spent, '$4.50 / $5<');
  assert.include(spent, 'background:var(--color-error)');
  assert.include(drawn({ provider: 'openrouter', spend: { used_usd: null, limit_usd: null } }), '$0.00<');
  const mock = drawn({ provider: 'mock', spend: { used_usd: 4.5, limit_usd: 5 } });
  assert.notInclude(mock, 'Spend today');
  assert.include(mock, 'Mock data');
  assert.notInclude(mock, 'background:var(--color-error)');
});
