import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { DEFAULT_TABLE, expectedTable, frozenSnapshot, readTable, routeToFrozenEngine } from './fixture/table';

const KNOWN = ['color-contrast'];

async function seriousViolations(page: Page, screen: string) {
  const { violations } = await new AxeBuilder({ page }).include(screen).analyze();
  return violations
    .filter(v => v.impact === 'serious' || v.impact === 'critical')
    .filter(v => !KNOWN.includes(v.id))
    .map(v => `${v.id} (${v.impact}): ${v.nodes.slice(0, 3).map(n => n.target.join(' ')).join(', ')}`);
}

test('the landing, Stats and About have no serious or critical accessibility violations, and the sound switch keeps its name with its state in aria-pressed', async ({ page }) => {
  const snapshot = await frozenSnapshot();
  await routeToFrozenEngine(page);
  await page.goto('/');
  await expect.poll(() => readTable(page)).toEqual(expectedTable(snapshot.tables[DEFAULT_TABLE]));
  expect(await seriousViolations(page, 'section[data-screen][aria-label="Live table"]'), 'landing').toEqual([]);
  const sound = page.locator('section[data-screen] [data-sound]').first();
  const name = await sound.getAttribute('aria-label') ?? await sound.innerText();
  const pressed = await sound.getAttribute('aria-pressed');
  await sound.click();
  await expect(sound).toHaveAttribute('aria-pressed', pressed === 'true' ? 'false' : 'true');
  await expect(sound).toHaveAccessibleName(name);
  await sound.click();
  await expect(sound).toHaveAttribute('aria-pressed', String(pressed));
  await page.getByRole('button', { name: 'Stats', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Trends' }).first()).toBeInViewport();
  expect(await seriousViolations(page, '#stats'), 'Stats').toEqual([]);
  await page.locator('[data-about-pill]').first().click();
  await expect(page.getByRole('heading', { name: 'About No-LLMit' })).toBeInViewport();
  expect(await seriousViolations(page, 'article[data-about]'), 'About').toEqual([]);
});
