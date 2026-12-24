import { devices, test } from '@playwright/test';
import { routeToStatsEngine } from './fixture/table';

const { viewport, userAgent, isMobile, hasTouch, deviceScaleFactor } = devices['iPhone 13'];
test.use({ viewport, userAgent, isMobile, hasTouch, deviceScaleFactor });

test('phone', async ({ page }) => {
  let n = 0;
  const where = async (name: string, wait: number) => {
    await page.waitForTimeout(wait);
    const line = await page.evaluate(() => {
      const box = (css: string) => { const r = [...document.querySelectorAll(css)].map(e => e.getBoundingClientRect()).find(b => b.width > 0); return r ? `${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)}` : 'none'; };
      const v = visualViewport!;
      const on = [...document.querySelectorAll('[data-tab-bar] button')].filter(b => b.getAttribute('aria-current') || b.getAttribute('aria-pressed') === 'true' || b.getAttribute('aria-selected') === 'true').map(b => b.textContent).join('+');
      return `y ${scrollY} of ${document.documentElement.scrollHeight - innerHeight}, inner ${innerWidth}x${innerHeight}, client ${document.documentElement.clientWidth}x${document.documentElement.clientHeight}, view ${Math.round(v.width)}x${Math.round(v.height)} at ${Math.round(v.offsetLeft)},${Math.round(v.offsetTop)} scale ${v.scale}, table ${box('section[data-screen]')}, pnl ${box('#phone-stats')}, #stats ${box('#stats')}, race ${box('#race-panel')}, profiles ${box('#stats-panel')}, matchups ${box('#pairwise-panel')}, about ${box('article[data-about]')}, bar ${box('[data-tab-bar]')}, tab ${on}`;
    });
    console.log(`PHONE ${name}: ${line}`);
    await page.screenshot({ path: `phone/${String(++n).padStart(2, '0')}-${name.replace(/\W+/g, '-')}.png` });
  };
  const tab = (name: string) => page.locator('[data-tab-bar]').getByRole('button', { name, exact: true }).tap();
  await routeToStatsEngine(page);
  await page.goto('/');
  await where('opened', 6000);
  await tab('Stats');
  await where('Stats, 1 s after the tap', 1000);
  await where('Stats, 5 s after the tap', 4000);
  await tab('About');
  await where('About, 4 s after the tap', 4000);
  await tab('Table');
  await where('Table, 4 s after the tap', 4000);
  await tab('Stats');
  await where('Stats again', 4000);
  await page.locator('#stats-panel').scrollIntoViewIfNeeded().catch(e => console.log('PHONE scroll', String(e).slice(0, 120)));
  await where('Profiles scrolled into view by the test tool', 4000);
  await page.evaluate(() => scrollBy(0, 40));
  await where('40 px further', 3000);
  await page.reload();
  await where('reloaded', 6000);
  await tab('Stats');
  await page.getByRole('group', { name: /^bb\/100 over hands played/ }).scrollIntoViewIfNeeded().catch(e => console.log('PHONE scroll', String(e).slice(0, 120)));
  await where('the chart scrolled into view right after the tap', 5000);
});
