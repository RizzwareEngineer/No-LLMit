import { expect, test } from '@playwright/test';
import { DEFAULT_TABLE, expectedTable, frozenSnapshot, motionCount, readPnl, readTable, recordMotion, resetMotion, routeToFrozenEngine, sortedKeys, tableName } from './fixture/table';

test('All tables opens the overview of every table in order, a table opened there is its own with its Profits & Losses and no deal replayed, and history walks back', async ({ page }) => {
  const snapshot = await frozenSnapshot();
  const keys = Object.keys(snapshot.tables);
  const seatsOfAllTables = Object.values(snapshot.tables).reduce((n, t) => n + t.state.players.length, 0);
  await routeToFrozenEngine(page);
  await recordMotion(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'All tables' }).click();
  await expect(page).toHaveURL(/\?tables=1$/);
  await expect(page.getByRole('button', { name: 'All tables' })).toHaveCount(0);
  const chips = page.locator('[data-status-table] button', { hasText: 'Chips' });
  await expect(chips).toHaveCount(1);
  expect(await chips.evaluate(b => { (b as HTMLElement).focus(); return document.activeElement === b; }), 'the folded Chips/BB switch takes no focus').toBe(false);
  await expect(page.getByRole('button', { name: 'Chips' })).toHaveCount(0);
  await expect.poll(() => page.getByRole('link', { name: /^Table / }).evaluateAll(ls => ls.map(l => l.getAttribute('aria-label')))).toEqual(sortedKeys(keys).map(k => `Table ${tableName(k)}`));
  await expect.poll(() => readTable(page).then(t => t.seats.length)).toBe(seatsOfAllTables);
  for (const key of keys) {
    const seats = page.getByRole('link', { name: `Table ${tableName(key)}` }).getByRole('img', { name: / logo$/ });
    expect((await seats.evaluateAll(ls => ls.map(l => l.getAttribute('alt')))).sort()).toEqual(snapshot.tables[key].state.players.map(p => `${p.name} logo`).sort());
  }
  for (const key of ['25-50-500bb', '1-2-100bb']) {
    await resetMotion(page);
    await page.getByRole('link', { name: `Table ${tableName(key)}` }).click();
    await expect(page).toHaveURL(new RegExp(`[?&]t=${key}`));
    await expect.poll(() => readTable(page)).toEqual(expectedTable(snapshot.tables[key]));
    await expect.poll(() => readPnl(page).then(p => [...p.names].sort())).toEqual(snapshot.tables[key].state.players.map(p => p.name).sort());
    expect(await motionCount(page)).toBe(0);
    await page.getByRole('button', { name: 'All tables' }).click();
    await expect(page).toHaveURL(/\?tables=1$/);
  }
  await page.goForward();
  await expect(page).toHaveURL(/[?&]t=1-2-100bb/);
  await expect.poll(() => readTable(page)).toEqual(expectedTable(snapshot.tables['1-2-100bb']));
  await page.goBack();
  await expect(page).toHaveURL(/\?tables=1$/);
  await expect(page.getByRole('button', { name: /^Back to / })).toHaveCount(0);
  await expect(page.locator('[data-dpad]')).toHaveCount(0);
  await page.goBack();
  await expect.poll(() => new URL(page.url()).search).toBe('');
  await expect.poll(() => readTable(page)).toEqual(expectedTable(snapshot.tables[DEFAULT_TABLE]));
  await expect(page.getByRole('button', { name: 'All tables' })).toBeVisible();
});

test('a table\'s d-pad and arrow keys go to its neighbours on the overview grid, each its own table with no deal replayed', async ({ page }) => {
  const snapshot = await frozenSnapshot();
  await routeToFrozenEngine(page);
  await recordMotion(page);
  await page.goto('/?tables=1&t=25-50-500bb');
  await expect.poll(() => readTable(page)).toEqual(expectedTable(snapshot.tables['25-50-500bb']));
  const dpad = page.getByRole('group', { name: 'Neighbour tables' });
  const caption = page.locator('.stage-zoom [data-reasoning]');
  const captionOf = (key: string) => { const st = snapshot.tables[key].state; return [st.players[st.currentPlayerIdx].name, st.street[0].toUpperCase() + st.street.slice(1)]; };
  const captionFor = (key: string) => expect.poll(() => caption.locator('[data-actor]').innerText()).toMatch(new RegExp(`^(${captionOf(key).map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})$`));
  await captionFor('25-50-500bb');
  await expect(dpad.getByRole('button')).toHaveCount(5);
  await expect(page.getByRole('button', { name: 'All tables' })).toHaveCount(1);
  await expect.poll(() => dpad.locator('[data-dpad-arrow]').evaluateAll(bs => bs.map(b => [b.getAttribute('aria-label'), b.getAttribute('aria-disabled') === 'true'])))
    .toEqual([['1/2 · 100 bb', false], ['No table to the left', true], ['100/200 · 100 bb', false], ['No table below', true]]);
  await expect(page.locator('[data-dpad-label] span').filter({ visible: true })).toHaveCount(0);
  await resetMotion(page);
  await expect(dpad.getByRole('button', { name: 'No table below' })).toBeDisabled();
  await dpad.getByRole('button', { name: 'No table below' }).click({ force: true });
  await expect(page).toHaveURL(/[?&]t=25-50-500bb/);
  await dpad.getByRole('button', { name: '100/200 · 100 bb' }).hover();
  await expect(page.locator('[data-dpad-label]').getByText('100/200 · 100 bb', { exact: true })).toBeVisible();
  await dpad.getByRole('button', { name: '100/200 · 100 bb' }).click();
  await expect(page).toHaveURL(/[?&]t=100-200-100bb/);
  await expect.poll(() => readTable(page)).toEqual(expectedTable(snapshot.tables['100-200-100bb']));
  await expect.poll(() => readPnl(page).then(p => [...p.names].sort())).toEqual(snapshot.tables['100-200-100bb'].state.players.map(p => p.name).sort());
  await captionFor('100-200-100bb');
  await expect(page.locator('[data-slide-ghost]')).toHaveCount(0);
  await expect(dpad).toBeVisible();
  await expect.poll(() => dpad.locator('[data-dpad-arrow]').evaluateAll(bs => bs.map(b => b.getAttribute('aria-label')))).toEqual(['5/10 · 200 bb', '25/50 · 500 bb', 'No table to the right', 'No table below']);
  await page.keyboard.press('ArrowUp');
  await expect(page).toHaveURL(new RegExp(`[?&]t=${DEFAULT_TABLE}`));
  await expect.poll(() => readTable(page)).toEqual(expectedTable(snapshot.tables[DEFAULT_TABLE]));
  await expect.poll(() => readPnl(page).then(p => [...p.names].sort())).toEqual(snapshot.tables[DEFAULT_TABLE].state.players.map(p => p.name).sort());
  await captionFor(DEFAULT_TABLE);
  await expect(page.locator('[data-status-slide]')).toContainText(`${snapshot.tables[DEFAULT_TABLE].state.stakes.smallBlind}/${snapshot.tables[DEFAULT_TABLE].state.stakes.bigBlind}`);
  expect(await motionCount(page)).toBe(0);
  await dpad.getByRole('button', { name: 'All tables' }).hover();
  await expect(page.locator('[data-dpad-label]').getByText('All tables', { exact: true })).toBeVisible();
  await dpad.getByRole('button', { name: 'All tables' }).click();
  await expect(page).toHaveURL(/\?tables=1$/);
  await expect(page.locator('[data-dpad]')).toHaveCount(0);
});
