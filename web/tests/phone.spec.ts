import { type Locator, devices, expect, test } from '@playwright/test';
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
      await page.locator('[data-tab-bar]').getByRole('button', { name: 'About' }).tap({ timeout: 2000 });
      await expect(page.locator('article[data-about]').filter({ visible: true })).toBeInViewport({ timeout: 3000 });
    }).toPass();
    await page.locator('article[data-about]').filter({ visible: true }).getByRole('tab', { name: 'Next', exact: true }).tap();
    const panel = page.locator('article[data-about]').filter({ visible: true }).locator('[data-view-panel="next"]');
    const form = panel.getByRole('form', { name: 'Dataset waitlist' });
    const join = form.getByRole('button', { name: 'Join the dataset waitlist' });
    const said = form.locator('[data-waitlist-said]');
    const past = () => panel.evaluate(root => {
      const panel = root.getBoundingClientRect(), out: string[] = [];
      const edge = { left: Math.max(panel.left, 12), right: Math.min(panel.right, document.documentElement.clientWidth - 12) };
      for (const el of root.querySelectorAll('h3, p, span, label, a, button, input:not([aria-hidden])')) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && (r.left < edge.left - 0.5 || r.right > edge.right + 0.5 || (el.matches('span') && (el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight)))) out.push(el.textContent || el.tagName);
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

test('on a phone 320 wide with four tables, no tab is wider than the window and a tap on All tables in the switch chooses it', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await routeToFrozenEngine(page);
  await page.goto('/');
  const bar = page.locator('[data-tab-bar]');
  const fits = () => page.evaluate(() => {
    const nav = document.querySelector('[data-tab-bar]')!.getBoundingClientRect();
    return { past: document.documentElement.scrollWidth - 320, window: innerWidth, barEnds: Math.round(nav.bottom) };
  });
  const whole = { past: 0, window: 320, barEnds: 640 };
  const tap = async (target: Locator) => {
    const box = (await target.boundingBox())!;
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  };
  const card = page.locator('#pairwise-card');
  const all = card.getByRole('button', { name: 'All tables' });
  await expect(async () => {
    await tap(bar.getByRole('button', { name: 'Stats' }));
    await expect(card).toBeAttached({ timeout: 2000 });
  }).toPass();
  await expect(card.getByRole('group', { name: 'Table' }).getByRole('button')).toHaveCount(5);
  await expect.poll(fits).toEqual(whole);
  await card.evaluate(el => el.scrollIntoView({ behavior: 'instant' }));
  await expect(all).toBeInViewport({ ratio: 1 });
  await tap(all);
  await expect(all).toHaveAttribute('aria-pressed', 'true');
  for (const name of ['Table', 'About']) {
    await tap(bar.getByRole('button', { name }));
    await expect(bar.getByRole('button', { name })).toHaveAttribute('aria-current', 'page');
    await expect.poll(fits).toEqual(whole);
  }
});

for (const width of [320, 393]) {
  test(`on a phone ${width} wide, Trends at rest has nothing to scroll sideways and no fade at its right edge, and Matchups, whose table is wider than its card, has one`, async ({ page }) => {
    await page.setViewportSize({ width, height: 852 });
    await routeToFrozenEngine(page);
    await page.goto('/');
    const plot = page.locator('#race-panel [role=group]').filter({ has: page.locator('[data-pill]') });
    const trends = page.locator('#race-panel .panel-scroll'), matchups = page.locator('#pairwise-card .panel-scroll');
    const past = (card: Locator) => card.evaluate(el => el.scrollWidth - el.clientWidth);
    const atRest = () => plot.evaluate((el, ms) => new Promise<boolean>(done => {
      const was = el.getBoundingClientRect().width;
      setTimeout(() => done(el.getBoundingClientRect().width === was), ms);
    }), 700);
    await expect(async () => {
      await page.locator('[data-tab-bar]').getByRole('button', { name: 'Stats' }).tap({ timeout: 2000 });
      await expect(plot).toBeInViewport({ timeout: 3000 });
    }).toPass();
    await expect.poll(atRest).toBe(true);
    expect(await past(trends)).toBe(0);
    await expect(trends).toHaveCSS('mask-image', 'none', { timeout: 1000 });
    await page.locator('#pairwise').evaluate(el => el.scrollIntoView({ behavior: 'instant' }));
    await expect(matchups).toBeInViewport();
    await expect.poll(() => past(matchups)).toBeGreaterThan(1);
    await expect(matchups).toHaveCSS('mask-image', /linear-gradient/);
  });
}

for (const width of [320, 393]) {
  test(`on a phone ${width} wide, a tap on the chart of Trends opens a tooltip that lies inside the card and shows every figure in full`, async ({ page }) => {
    await page.setViewportSize({ width, height: 852 });
    await routeToFrozenEngine(page);
    await page.goto('/');
    const card = page.locator('#race-panel .panel-scroll');
    const plot = page.locator('#race-panel [role=group]').filter({ has: page.locator('[data-pill]') });
    const tip = plot.locator('[aria-hidden]').filter({ hasText: /^Hand [\d,]+/ });
    await expect(async () => {
      await page.locator('[data-tab-bar]').getByRole('button', { name: 'Stats' }).tap({ timeout: 2000 });
      await expect(plot).toBeInViewport({ timeout: 3000 });
    }).toPass();
    await page.locator('#race').evaluate(el => el.scrollIntoView({ behavior: 'instant' }));
    for (const at of [0.3, 0.45, 0.6]) {
      await expect(async () => {
        const box = (await plot.boundingBox())!;
        await page.touchscreen.tap(box.x + box.width * at, box.y + box.height / 2);
        await expect(tip).toBeVisible({ timeout: 1000 });
      }).toPass();
      await expect.poll(() => card.evaluate(el => el.scrollWidth - el.clientWidth), { message: `tapped at ${at}` }).toBe(0);
      const cut = await tip.evaluate(el => {
        const room = el.closest('.panel-scroll')!.getBoundingClientRect(), box = el.getBoundingClientRect();
        const figures = [...el.querySelectorAll<HTMLElement>(':scope > div > span:last-child')];
        return {
          figures: figures.length,
          past: [el, ...figures].filter(e => { const r = e.getBoundingClientRect(); return r.left < room.left - 0.5 || r.right > room.right + 0.5; }).length,
          short: figures.filter(e => e.scrollWidth > e.clientWidth || e.getBoundingClientRect().right > box.right).length,
        };
      });
      expect(cut, `tapped at ${at}`).toEqual({ figures: expect.any(Number), past: 0, short: 0 });
      expect(cut.figures).toBeGreaterThan(0);
    }
  });
}
