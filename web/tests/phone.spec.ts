import { devices, expect, test } from '@playwright/test';
import { frameOf } from './fixture/rows';
import { DEFAULT_TABLE, chips, expectedTable, finishedHand, frozenSnapshot, openAbout, readTable, routeToFrozenEngine } from './fixture/table';
import { ENGINE_URL } from './fixture/ports';

const { defaultBrowserType, ...iPhone } = devices['iPhone 13'];
test.use({ ...iPhone, browserName: defaultBrowserType === 'webkit' ? 'chromium' : defaultBrowserType });

test('the phone layout shows the same engine state of the default table, and a seat that wins shows its win after a plus in the win colour', async ({ page }) => {
  const snapshot = await frozenSnapshot();
  const client = await routeToFrozenEngine(page);
  await page.goto('/');
  await expect.poll(() => readTable(page)).toEqual(expectedTable(snapshot.tables[DEFAULT_TABLE]));
  const done = finishedHand(snapshot.tables[DEFAULT_TABLE].state, snapshot.now);
  await client.push(frameOf({ [DEFAULT_TABLE]: { ...snapshot.tables[DEFAULT_TABLE], state: done } }, snapshot.now));
  const won = page.locator('section[data-screen]').first().locator(`[data-seat="${done.winners![0].playerIdx}"] [data-label]`);
  await expect(won).toHaveText(`+${chips(done.winners![0].amount)}`);
  await expect(won).toHaveCSS('color', 'rgb(15, 123, 108)');
});

test('on a phone, closing the row panel gives the focus back to the button under the rows', async ({ page }) => {
  await routeToFrozenEngine(page);
  await openAbout(page);
  const about = page.locator('article[data-about]').filter({ visible: true });
  await about.locator('[data-step="3"]').click();
  const opener = about.locator('[data-more-link]');
  await opener.click();
  await expect(about.locator('[data-detail="3"]')).toBeVisible();
  await about.getByRole('button', { name: 'Close one row of the dataset' }).click();
  await expect(about.locator('[data-detail]')).toHaveCount(0);
  await expect(opener).toBeFocused();
});

for (const width of [320, 393]) {
  test(`on a phone ${width} wide, everything in Next stays inside the panel, the waitlist messages show in full without moving it, and a tap on the button signs the visitor up`, async ({ page }) => {
    await page.setViewportSize({ width, height: 852 });
    let joins = 0;
    await routeToFrozenEngine(page);
    await page.route(`${ENGINE_URL}/api/waitlist`, route => {
      if (route.request().method() !== 'POST') return route.fulfill({ json: { count: 12_344 } });
      return joins++ ? route.fulfill({ json: { count: 12_345 } }) : route.fulfill({ status: 500, json: { error: 'down' } });
    });
    await page.goto('/');
    await expect(async () => {
      await page.locator('[data-tab-bar]').getByRole('button', { name: 'About' }).dispatchEvent('click');
      await expect(page.locator('article[data-about]').filter({ visible: true })).toBeInViewport({ timeout: 3000 });
    }).toPass();
    await page.locator('article[data-about]').filter({ visible: true }).getByRole('tab', { name: 'Next', exact: true }).dispatchEvent('click');
    const panel = page.locator('article[data-about]').filter({ visible: true }).locator('[data-view-panel="next"]');
    const form = panel.getByRole('form', { name: 'Dataset waitlist' });
    const join = form.getByRole('button', { name: 'Join the dataset waitlist' });
    const said = form.locator('[data-waitlist-said]');
    const past = () => panel.evaluate(root => {
      const panel = root.getBoundingClientRect(), out: string[] = [];
      const edge = { left: Math.max(panel.left, 12), right: Math.min(panel.right, document.documentElement.clientWidth - 12) };
      for (const el of root.querySelectorAll('h3, p, span, label, a, button, input:not([aria-hidden])')) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && (r.left < edge.left - 0.5 || r.right > edge.right + 0.5 || (el.matches('span') && el.scrollWidth > el.clientWidth))) out.push(el.textContent || el.tagName);
      }
      return out;
    });
    const tap = async () => {
      await join.scrollIntoViewIfNeeded();
      const box = (await join.boundingBox())!;
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    };
    const height = () => panel.evaluate(e => e.firstElementChild!.getBoundingClientRect().height);
    await expect(form.locator('[data-waitlist-count]')).toHaveText('12,344 on the waitlist');
    await expect.poll(past).toEqual([]);
    const before = await height();
    await form.getByRole('textbox', { name: 'Email', exact: true }).fill('viewer@example.com');
    await tap();
    await expect(said).toHaveText('Couldn’t join right now, try again.');
    expect(await past()).toEqual([]);
    expect(await height()).toBe(before);
    await tap();
    await expect(said).toHaveText('You’re on the list.');
    await expect(form.locator('[data-waitlist-count]')).toHaveText('12,345 on the waitlist');
    expect(await past()).toEqual([]);
  });
}
