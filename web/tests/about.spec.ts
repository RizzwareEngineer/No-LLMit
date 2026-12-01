import { expect, test, type Page } from '@playwright/test';
import { DEFAULT_TABLE, frozenAction, frozenSnapshot, routeToFrozenEngine, routeToStatsEngine } from './fixture/table';
import { FIXTURE_PORTS } from './fixture/ports';
import { TAGLINE, WHY } from '../src/lib/copy';

const words = (s: string) => s.replace(/\s+/g, ' ').trim();
const about = (page: Page) => page.locator('article[data-about]');
const block = (page: Page, id: string) => about(page).locator(`[data-prompt="${id}"]`);
const head = (page: Page, id: string) => about(page).locator(`[data-disclosure-head="${id}"]`);
const body = (page: Page, id: string) => block(page, id).getByRole('region');
const DATASET_COLUMNS = ['Model', 'Table', 'Hand', 'Input', 'Action', 'Amount', 'Reason'];

async function openAbout(page: Page) {
  await page.goto('/');
  await page.locator('[data-about-pill]').first().click();
  await expect(about(page).getByRole('heading', { name: 'About No-LLMit' })).toBeVisible();
}

async function openDisclosure(page: Page, id: string) {
  await expect(head(page, id)).toHaveAttribute('aria-expanded', 'false');
  await expect(body(page, id)).toBeHidden();
  await head(page, id).click();
  await expect(head(page, id)).toHaveAttribute('aria-expanded', 'true');
  await expect(body(page, id)).toBeVisible();
}

test('About shows the system prompt the model service sends, and the user prompt and the reply of the decision on the table as the stream sent them', async ({ page, request }) => {
  const served = await (await request.get(`http://127.0.0.1:${FIXTURE_PORTS.model}/prompt`)).json() as { system_prompt: string };
  const turn = (await frozenSnapshot()).tables[DEFAULT_TABLE].turn!.payload as { prompt: string; playerName: string };
  const action = await frozenAction();
  const answer = action.payload as { reply: string; playerName: string; turn: number; reason: string };
  const statsFetches: string[] = [];
  page.on('request', r => { if (/\/api\/stats(\?|$)/.test(r.url())) statsFetches.push(r.url()); });
  const client = await routeToFrozenEngine(page);
  await openAbout(page);
  await about(page).getByRole('button', { name: 'Every model gets the same system prompt and user prompt.' }).click();
  await expect(block(page, 'user').locator('[data-disclosure-preview]')).toHaveText(words(turn.prompt));
  await openDisclosure(page, 'system');
  await expect.poll(async () => words(await body(page, 'system').innerText())).toBe(words(served.system_prompt));
  await openDisclosure(page, 'user');
  await expect(head(page, 'system')).toHaveAttribute('aria-expanded', 'false');
  await expect(body(page, 'system')).toBeHidden();
  await expect(head(page, 'user')).toContainText(`sent to ${turn.playerName}`);
  await expect.poll(async () => words((await block(page, 'user').locator('[data-prompt-section] p').allInnerTexts()).join(' '))).toBe(words(turn.prompt));
  expect(await client.push(action)).toBe(1);
  await about(page).getByRole('button', { name: 'Every model sends back one standard reply.' }).click();
  await expect(block(page, 'reply').locator('[data-prompt-title]')).toContainText(`from ${answer.playerName}`);
  await expect.poll(async () => block(page, 'reply').locator('[data-prompt-text]').innerText()).toBe(answer.reply);
  await about(page).getByRole('button', { name: 'Every hand is recorded in an open-source dataset.' }).click();
  await expect(block(page, 'row').locator('[data-disclosure-preview]')).toContainText(`decision ${answer.turn}`);
  await openDisclosure(page, 'row');
  await expect(block(page, 'row').locator('[data-row-field="player"]')).toHaveText(JSON.stringify(answer.playerName));
  await expect(block(page, 'row').locator('[data-row-field="n"]')).toHaveText(String(answer.turn));
  const dataset = about(page).getByRole('table', { name: 'The dataset' });
  const headers = (await dataset.getByRole('columnheader').allInnerTexts()).map(h => h.trim());
  expect(headers).toEqual(DATASET_COLUMNS.filter(c => headers.includes(c)));
  for (const c of DATASET_COLUMNS.filter(c => c !== 'Amount')) expect(headers).toContain(c);
  const lit = dataset.locator('tr[data-lit]');
  await expect(lit).toHaveCount(1);
  await expect(lit).toContainText(answer.playerName);
  await expect(lit).toContainText(DEFAULT_TABLE);
  await expect(about(page).locator('[data-lit-label]')).toContainText(`decision ${answer.turn}`);
  expect(statsFetches).toEqual([]);
});

test('About opens with the tagline and the why, and lists four steps in order: prompts, reply, dataset, benchmark', async ({ page }) => {
  await routeToFrozenEngine(page);
  await openAbout(page);
  await expect(about(page).locator('[data-tagline]')).toHaveText(TAGLINE);
  await expect(about(page).locator('[data-why] p')).toHaveText([...WHY]);
  const steps = about(page).locator('[data-step] [data-copy]');
  await expect(steps).toHaveText([
    'Every model gets the same system prompt and user prompt.',
    'Every model sends back one standard reply.',
    'Every hand is recorded in an open-source dataset.',
    'Every hand is used to benchmark each model.',
  ]);
  await expect(about(page).locator('[data-step-panel="1"] [data-disclosure-head]')).toHaveCount(2);
  await expect(about(page).locator('[data-step-panel="2"] [data-prompt="reply"]')).toHaveCount(1);
  await expect(about(page).locator('[data-step-panel="3"] [data-disclosure-head="row"]')).toHaveCount(1);
  await expect(about(page).locator('[data-step-panel="4"]')).toContainText('BB per 100');
  await expect(about(page).locator('[data-subject-panel="stats"] [data-about-stats]')).toHaveCount(1);
  await expect(about(page).locator('[data-subject-panel="dataset"]').getByRole('button', { name: 'Join the dataset waitlist', includeHidden: true })).toHaveCount(1);
});

test('the dataset waitlist counts sign-ups, refuses an address that is not one without sending it, and takes a real one', async ({ page }) => {
  const posts: string[] = [];
  page.on('request', r => { if (r.method() === 'POST' && r.url().endsWith('/api/waitlist')) posts.push(r.postData() ?? ''); });
  await routeToStatsEngine(page);
  await openAbout(page);
  await about(page).getByRole('button', { name: 'Every hand is recorded in an open-source dataset.' }).click();
  const form = about(page).getByRole('form', { name: 'Dataset waitlist' });
  const email = form.getByRole('textbox', { name: 'Email', exact: true });
  await expect(form.locator('[data-waitlist-count]')).toHaveText('Be the first on the waitlist.');
  await email.fill('not an email');
  await form.getByRole('button', { name: 'Join the dataset waitlist' }).click();
  await expect(form.locator('[data-waitlist-said]')).toHaveText('That doesn’t look like an email.');
  await expect(email).toHaveAttribute('aria-invalid', 'true');
  expect(posts).toEqual([]);
  await email.fill('viewer@example.com');
  await form.getByRole('button', { name: 'Join the dataset waitlist' }).click();
  await expect(form.locator('[data-waitlist-said]')).toHaveText('You’re on the list.');
  await expect(email).not.toHaveAttribute('aria-invalid', 'true');
  await expect(form.locator('[data-waitlist-count]')).toHaveText('1 on the waitlist');
  expect(posts.map(p => JSON.parse(p))).toEqual([{ email: 'viewer@example.com' }]);
});

test('Caveats, Hours and What’s next are tabs: one panel at a time, arrow keys move and wrap, Home and End go to the ends', async ({ page }) => {
  await routeToStatsEngine(page);
  await openAbout(page);
  const tabs = about(page).getByRole('tablist', { name: 'More about No-LLMit' });
  const tab = (name: string) => tabs.getByRole('tab', { name, exact: true });
  const panel = (id: string) => about(page).locator(`[data-tab-panel="${id}"]`);
  await expect(tabs.getByRole('tab')).toHaveText(['Caveats', 'Hours', 'What’s next']);
  const only = async (name: string, id: string) => {
    await expect(tab(name)).toHaveAttribute('aria-selected', 'true');
    await expect(tab(name)).toBeFocused();
    for (const other of ['caveats', 'hours', 'next']) await expect(panel(other)).toHaveAttribute('aria-hidden', String(other !== id));
  };
  await expect(tab('Caveats')).toHaveAttribute('aria-selected', 'true');
  await tab('Caveats').focus();
  await page.keyboard.press('ArrowRight');
  await only('Hours', 'hours');
  await expect(panel('hours')).toContainText('9am to 9pm ET');
  await page.keyboard.press('End');
  await only('What’s next', 'next');
  await page.keyboard.press('ArrowRight');
  await only('Caveats', 'caveats');
  await page.keyboard.press('ArrowLeft');
  await only('What’s next', 'next');
  await page.keyboard.press('Home');
  await only('Caveats', 'caveats');
  await tab('Hours').click();
  await only('Hours', 'hours');
});
