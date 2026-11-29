import { expect, test, type Page } from '@playwright/test';
import { DEFAULT_TABLE, frozenAction, frozenSnapshot, routeToFrozenEngine, routeToStatsEngine } from './fixture/table';
import { FIXTURE_PORTS } from './fixture/ports';

const words = (s: string) => s.replace(/\s+/g, ' ').trim();
const about = (page: Page) => page.locator('article[data-about]');
const block = (page: Page, id: string) => about(page).locator(`[data-prompt="${id}"]`);

async function openAbout(page: Page) {
  await page.goto('/');
  await page.locator('[data-about-pill]').first().click();
  await expect(about(page).getByRole('heading', { name: 'About No-LLMit' })).toBeVisible();
}

test('About shows the system prompt the model service sends, and the user prompt and the reply of the decision on the table as the stream sent them', async ({ page, request }) => {
  const served = await (await request.get(`http://127.0.0.1:${FIXTURE_PORTS.model}/prompt`)).json() as { system_prompt: string };
  const turn = (await frozenSnapshot()).tables[DEFAULT_TABLE].turn!.payload as { prompt: string; playerName: string };
  const action = await frozenAction();
  const answer = action.payload as { reply: string; playerName: string };
  const statsFetches: string[] = [];
  page.on('request', r => { if (/\/api\/stats(\?|$)/.test(r.url())) statsFetches.push(r.url()); });
  const client = await routeToFrozenEngine(page);
  await openAbout(page);
  await about(page).getByRole('button', { name: 'Every model gets the same two prompts.' }).click();
  await expect.poll(async () => words(await block(page, 'system').locator('[data-prompt-text]').innerText())).toBe(words(served.system_prompt));
  await expect(block(page, 'user').locator('[data-prompt-title]')).toContainText(`sent to ${turn.playerName}`);
  await expect.poll(async () => words((await block(page, 'user').locator('[data-prompt-section] p').allInnerTexts()).join(' '))).toBe(words(turn.prompt));
  expect(await client.push(action)).toBe(1);
  await about(page).getByRole('button', { name: 'It sends back one standard reply.' }).click();
  await expect(block(page, 'reply').locator('[data-prompt-title]')).toContainText(`from ${answer.playerName}`);
  await expect.poll(async () => block(page, 'reply').locator('[data-prompt-text]').innerText()).toBe(answer.reply);
  expect(statsFetches).toEqual([]);
});

test('the dataset waitlist counts sign-ups, refuses an address that is not one without sending it, and takes a real one', async ({ page }) => {
  const posts: string[] = [];
  page.on('request', r => { if (r.method() === 'POST' && r.url().endsWith('/api/waitlist')) posts.push(r.postData() ?? ''); });
  await routeToStatsEngine(page);
  await openAbout(page);
  await about(page).getByRole('button', { name: 'Every hand is recorded in a dataset.' }).click();
  const form = about(page).getByRole('form', { name: 'Dataset waitlist' });
  const email = form.getByRole('textbox', { name: 'Email for the dataset waitlist' });
  await expect(form.locator('[data-waitlist-count]')).toHaveText('Be the first on the waitlist.');
  await email.fill('not an email');
  await form.getByRole('button', { name: 'Join the dataset waitlist' }).click();
  await expect(form).toContainText('That doesn’t look like an email.');
  expect(posts).toEqual([]);
  await email.fill('viewer@example.com');
  await form.getByRole('button', { name: 'Join the dataset waitlist' }).click();
  await expect(form).toContainText('You’re on the list.');
  await expect(form.locator('[data-waitlist-count]')).toHaveText('1 on the waitlist');
  expect(posts.map(p => JSON.parse(p))).toEqual([{ email: 'viewer@example.com' }]);
});
