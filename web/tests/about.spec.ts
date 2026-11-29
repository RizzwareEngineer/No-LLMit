import { expect, test } from '@playwright/test';
import { FIXTURE_PORTS } from './fixture/ports';

test('About shows the system prompt the model service really sends', async ({ page, request }) => {
  const served = await (await request.get(`http://127.0.0.1:${FIXTURE_PORTS.model}/prompt`)).json() as { system_prompt: string };
  await page.goto('/');
  await page.locator('[data-about-pill]').first().click();
  const about = page.locator('article[data-about]');
  await about.getByRole('button', { name: 'Every model gets the same two prompts.' }).click();
  const shown = about.locator('[data-prompt="system"] [data-prompt-text]');
  await expect.poll(async () => (await shown.innerText()).replace(/\s+/g, ' ').trim()).toBe(served.system_prompt.replace(/\s+/g, ' ').trim());
});
