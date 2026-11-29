import { expect, test } from '@playwright/test';
import { FIXTURE_PORTS } from './fixture/ports';

test('About shows the system prompt the model service really sends', async ({ page, request }) => {
  const served = await (await request.get(`http://127.0.0.1:${FIXTURE_PORTS.model}/prompt`)).json() as { system_prompt: string };
  await page.goto('/about');
  await page.getByRole('button', { name: 'Read the system prompt' }).first().click();
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toBeVisible();
  const shown = (await dialog.innerText()).replace(/\s+/g, ' ');
  expect(shown).toContain(served.system_prompt.replace(/\s+/g, ' '));
});
