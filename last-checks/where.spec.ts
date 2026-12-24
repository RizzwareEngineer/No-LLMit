import { test } from '@playwright/test';
import { routeToStatsEngine } from './fixture/table';

test('where', async ({ page }) => {
  await page.addInitScript(() => {
    const log: string[] = [];
    (window as unknown as { trail: string[] }).trail = log;
    const at = () => Math.round(performance.now());
    addEventListener('scroll', () => log.push(`${at()} y ${Math.round(scrollY)}`), { passive: true });
    addEventListener('scrollend', () => log.push(`${at()} scrollend`));
    addEventListener('focusin', e => log.push(`${at()} focus ${(e.target as Element).id || (e.target as Element).tagName}`));
    const real = window.scrollTo.bind(window) as (...a: unknown[]) => void;
    window.scrollTo = ((...a: unknown[]) => { log.push(`${at()} scrollTo ${JSON.stringify(a)}`); real(...a); }) as typeof window.scrollTo;
  });
  const where = async (name: string) => {
    await page.waitForTimeout(4000);
    const lines = await page.evaluate(() => {
      const box = (css: string) => { const r = document.querySelector(css)?.getBoundingClientRect(); return r ? `${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)}` : 'none'; };
      const p = document.querySelector('#stats-panel')?.getBoundingClientRect(), hit = p && document.elementFromPoint(p.x + 30, p.y + 20);
      const room = document.querySelector('.stats-room');
      const trail = (window as unknown as { trail: string[] }).trail.splice(0);
      return [
        `y ${Math.round(scrollY)} of ${document.documentElement.scrollHeight - innerHeight}, window ${innerWidth}x${innerHeight}, #stats ${box('#stats')}, race ${box('#race-panel')}, profiles ${box('#stats-panel')}, matchups ${box('#pairwise-panel')}, hit ${hit ? `${hit.tagName} ${hit.id}` : 'none'}, room ${room ? [...room.attributes].filter(a => a.name.startsWith('data-')).map(a => `${a.name}=${a.value}`).join(' ') : 'none'}, focus ${document.activeElement?.id || document.activeElement?.tagName}`,
        ...(trail.length > 24 ? [...trail.slice(0, 12), `... ${trail.length - 24} more ...`, ...trail.slice(-12)] : trail),
      ];
    });
    console.log(`WHERE ${name}: ${lines.join('\nWHERE      ')}`);
  };
  const press = async (css: string) => {
    const b = await page.locator(css).filter({ visible: true }).first().boundingBox();
    if (b && b.y + 20 > 0 && b.y + 20 < 900) await page.mouse.click(b.x + 30, b.y + 20); else console.log(`WHERE ${css} is out of sight`, JSON.stringify(b));
  };
  await routeToStatsEngine(page);
  await page.goto('/');
  await where('opened');
  await page.keyboard.press('ArrowRight');
  await where('arrow right');
  await page.keyboard.press('ArrowLeft');
  await where('arrow left');
  await press('[data-stats-button]');
  await where('Stats');
  await press('#race-panel');
  await where('Trends open');
  await page.keyboard.press('Escape');
  await where('Trends closed');
  await press('#stats-panel');
  await where('Profiles open');
  await page.keyboard.press('Escape');
  await where('Profiles closed');
  await press('#pairwise-panel');
  await where('Matchups open');
  await page.keyboard.press('Escape');
  await where('Matchups closed');
  await press('#stats-panel');
  await where('Profiles open again');
});
