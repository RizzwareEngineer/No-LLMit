import { test } from '@playwright/test';

test('probe', async ({ page }) => {
  const rate = (name: string) => page.evaluate(async name => {
    const from = performance.now(), gaps: number[] = [];
    let last = from;
    await new Promise<void>(done => { const tick = (t: number) => { const now = performance.now(); gaps.push(now - last); last = now; if (now - from < 3000) requestAnimationFrame(tick); else done(); }; requestAnimationFrame(tick); });
    gaps.sort((a, b) => a - b);
    return `${name}: ${gaps.length} frames in 3 s, middle ${gaps[gaps.length >> 1].toFixed(0)} ms, longest ${gaps.at(-1)!.toFixed(0)} ms`;
  }, name);
  const press = async (name: string, css: string) => {
    const from = Date.now();
    const done = await page.locator(css).filter({ visible: true }).first().click({ timeout: 40_000 }).then(() => 'clicked', e => String(e.message).replace(/\u001b\[[0-9;]*m/g, '').split('\n').slice(0, 24).join('\nPROBE    '));
    console.log(`PROBE ${name}: ${done} after ${Date.now() - from} ms`);
  };
  await page.goto('/');
  await page.waitForTimeout(3000);
  console.log('PROBE', await rate('table'));
  await press('Stats', '[data-stats-button]');
  await page.waitForTimeout(3000);
  console.log('PROBE', await rate('stats'), 'scrolled to', await page.evaluate(() => scrollY));
  await press('Trends', '#race-panel');
  await page.waitForTimeout(2000);
  console.log('PROBE', await rate('trends open'));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(2000);
  await press('About', '[data-desk-bar] [data-bar-item="about"], [data-about-pill]');
  await page.waitForTimeout(3000);
  console.log('PROBE', await rate('about'), 'scrolled to', await page.evaluate(() => scrollY));
  await press('Why', '[role="tab"]:has-text("Why")');
  await page.waitForTimeout(3000);
  console.log('PROBE', await rate('why'));
});
