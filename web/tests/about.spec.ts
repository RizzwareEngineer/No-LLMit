import { expect, test, type Locator, type Page } from '@playwright/test';
import { DEFAULT_TABLE, frozenAction, frozenSnapshot, routeToFrozenEngine, routeToStatsEngine } from './fixture/table';
import { FIXTURE_PORTS } from './fixture/ports';
import { batchIntersectionsUntilScrollEnd, mountStatsRoom } from './fixture/busy';
import { TAGLINE, WHY } from '../src/lib/copy';

const words = (s: string) => s.replace(/\s+/g, ' ').trim();
const about = (page: Page) => page.locator('article[data-about]');
const frame = (page: Page) => about(page).locator('[data-frame]');
const sheet = (page: Page, n: number) => frame(page).locator(`[data-detail="${n}"]`);
const action = (page: Page, n: number) => frame(page).locator(`[data-detail-action="${n}"]`);
const STEPS = [
  'Every model gets the same system prompt and user prompt.',
  'Every model sends back one standard reply.',
  'Every hand is recorded in an open-source dataset.',
  'Every hand is used to benchmark each model.',
];
const DATASET_COLUMNS = ['Model', 'Table', 'Hand', 'Input', 'Action', 'Amount', 'Reason'];

async function openAbout(page: Page) {
  await page.goto('/');
  await page.locator('[data-about-pill]').first().click();
  await expect(about(page).getByRole('heading', { name: 'About No-LLMit' })).toBeVisible();
}
const IN_VIEW = { scroll: 'none' } as const;
const hoverInSheet = async (part: Locator) => { await part.scrollIntoViewIfNeeded(); await part.hover(IN_VIEW); };
const toStep = (page: Page, n: number) => about(page).getByRole('button', { name: STEPS[n - 1] }).click(IN_VIEW);

test('About opens on one line with its tagline, lists the four steps and nothing else under them, and shows one picture per step', async ({ page }) => {
  await routeToStatsEngine(page);
  await openAbout(page);
  await expect(about(page).locator('[data-intro] [data-tagline]')).toHaveText(TAGLINE);
  await expect(about(page).locator('[data-why]')).toHaveCount(0);
  await expect(about(page).locator('[data-tabs], [role=tablist]')).toHaveCount(0);
  const steps = about(page).locator('[data-region="steps"]');
  await expect(steps.locator('[data-step] [data-copy]')).toHaveText(STEPS);
  await expect(steps.locator('[data-loop]')).toHaveText('Then it repeats for the next decision.');
  await expect(steps.locator(':scope > *')).toHaveCount(3);
  await expect(steps.locator('[data-prompt], [data-detail], details, [aria-expanded]')).toHaveCount(0);
  const pictures = { 1: 'table', 2: 'table', 3: 'dataset', 4: 'stats' } as const;
  for (const n of [1, 2, 3, 4] as const) {
    await toStep(page, n);
    await expect(about(page)).toHaveAttribute('data-step-focus', String(n));
    await expect(about(page).locator(`[data-step="${n}"]`)).toHaveAttribute('aria-current', 'step');
    await expect(frame(page)).toHaveAttribute('data-subject', pictures[n]);
    await expect(frame(page).locator(`[data-picture="${pictures[n]}"]`)).toBeVisible();
    for (const other of ['table', 'dataset', 'stats'].filter(p => p !== pictures[n])) await expect(frame(page).locator(`[data-picture="${other}"]`)).toBeHidden();
  }
  await toStep(page, 1);
  await expect(frame(page).locator('[data-picture="table"] [data-caption]')).toBeVisible();
  await toStep(page, 3);
  await expect(frame(page).getByRole('table', { name: 'The dataset' })).toBeVisible();
  await expect(frame(page).getByRole('form', { name: 'Dataset waitlist' })).toBeVisible();
  await toStep(page, 4);
  await expect(frame(page).locator('[data-stats-view] [data-figure] dt')).toHaveText(['Hands recorded', 'Models', 'Tables']);
  await expect(frame(page).locator('[data-about-stats]')).toBeVisible();
  await expect(page.locator('form[data-waitlist]')).toHaveCount(1);
});

test('each step opens its detail over the picture, and it closes with its button and with Escape', async ({ page }) => {
  await routeToStatsEngine(page);
  await openAbout(page);
  const labels = ['See the prompts', 'See the reply', 'See one row', 'How to read this'];
  for (const n of [1, 2, 3, 4]) {
    await toStep(page, n);
    await expect(action(page, n)).toHaveText(labels[n - 1]);
    await expect(sheet(page, n)).toHaveCount(0);
    await action(page, n).click(IN_VIEW);
    await expect(sheet(page, n)).toBeVisible();
    await expect(sheet(page, n)).toHaveAttribute('data-cover', n <= 2 ? 'side' : 'whole');
    await expect(action(page, n)).toHaveAttribute('aria-expanded', 'true');
    await expect(about(page)).toHaveAttribute('data-step-focus', String(n));
    await sheet(page, n).locator('[data-detail-close]').click(IN_VIEW);
    await expect(sheet(page, n)).toHaveCount(0);
    await expect(action(page, n)).toBeFocused();
    await action(page, n).click(IN_VIEW);
    await expect(sheet(page, n)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(sheet(page, n)).toHaveCount(0);
    await expect(action(page, n)).toHaveAttribute('aria-expanded', 'false');
  }
  await action(page, 4).click(IN_VIEW);
  await expect(sheet(page, 4).locator('[data-reading] p')).toHaveText([
    'BB per 100 is big blinds won per 100 hands.',
    'The band is its 95% confidence interval.',
    'It narrows as a model plays more hands.',
    'Below 500 hands, BB per 100 is mostly noise.',
  ]);
  await toStep(page, 3);
  await expect(sheet(page, 4)).toHaveCount(0);
});

test('the detail panels show the system prompt the model service sends, and the user prompt, the reply and the row of the decision on the table as the stream sent them', async ({ page, request }) => {
  const served = await (await request.get(`http://127.0.0.1:${FIXTURE_PORTS.model}/prompt`)).json() as { system_prompt: string };
  const turn = (await frozenSnapshot()).tables[DEFAULT_TABLE].turn!.payload as { prompt: string; playerName: string; playerIdx: number };
  const act = await frozenAction();
  const answer = act.payload as { reply: string; playerName: string; turn: number };
  const statsFetches: string[] = [];
  page.on('request', r => { if (/\/api\/stats(\?|$)/.test(r.url())) statsFetches.push(r.url()); });
  const client = await routeToFrozenEngine(page);
  await openAbout(page);
  await toStep(page, 1);
  await action(page, 1).click(IN_VIEW);
  const prompts = sheet(page, 1);
  await expect(prompts.locator('[data-detail-note]')).toHaveText(`sent to ${turn.playerName}`);
  await expect.poll(async () => words(await prompts.locator('[data-prompt="system"] [data-prompt-text]').innerText())).toBe(words(served.system_prompt));
  await expect.poll(async () => words((await prompts.locator('[data-prompt="user"] [data-prompt-section] p').allInnerTexts()).join(' '))).toBe(words(turn.prompt));
  await hoverInSheet(prompts.locator('[data-prompt-section="you"]'));
  await expect(prompts.locator('[data-prompt-section="you"]')).toHaveAttribute('data-lit', 'true');
  await expect(frame(page).locator('[data-mark-part="you"]').first()).toBeAttached();
  await hoverInSheet(prompts.locator('[data-prompt-section="blinds"]'));
  await expect(frame(page).locator('[data-mark-part="blinds"]')).toHaveCount(1);
  await page.keyboard.press('Escape');
  expect(await client.push(act)).toBe(1);
  await toStep(page, 2);
  await action(page, 2).click(IN_VIEW);
  await expect(sheet(page, 2).locator('[data-detail-note]')).toHaveText(`from ${answer.playerName}`);
  await expect.poll(async () => sheet(page, 2).locator('[data-prompt="reply"] [data-prompt-text]').innerText()).toBe(answer.reply);
  await expect(sheet(page, 2).locator('[data-reply-part]')).toHaveCount(3);
  await hoverInSheet(sheet(page, 2).locator('[data-reply-part="reason"]'));
  await expect(frame(page).locator('[data-mark-part="reason"]')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await toStep(page, 3);
  const dataset = frame(page).getByRole('table', { name: 'The dataset' });
  await expect(dataset).toBeVisible();
  const headers = (await dataset.getByRole('columnheader').allInnerTexts()).map(h => h.trim());
  expect(headers).toEqual(DATASET_COLUMNS.filter(c => headers.includes(c)));
  for (const c of DATASET_COLUMNS.filter(c => c !== 'Amount')) expect(headers).toContain(c);
  const lit = dataset.locator('tr[data-lit]');
  await expect(lit).toHaveCount(1);
  await expect(lit).toContainText(answer.playerName);
  await expect(lit).toContainText(DEFAULT_TABLE);
  await expect(frame(page).locator('[data-lit-label]')).toContainText(`decision ${answer.turn}`);
  await action(page, 3).click(IN_VIEW);
  await expect(sheet(page, 3).locator('[data-detail-note]')).toContainText(`decision ${answer.turn}`);
  await expect(sheet(page, 3).locator('[data-row-field="player"]')).toHaveText(JSON.stringify(answer.playerName));
  await expect(sheet(page, 3).locator('[data-row-field="n"]')).toHaveText(String(answer.turn));
  expect(statsFetches).toEqual([]);
});

test('with step 1 in focus every model is lit and the acting model holds the spotlight, which moves when the turn does', async ({ page }) => {
  const snap = await frozenSnapshot();
  const turn = snap.tables[DEFAULT_TABLE].turn!.payload as { playerIdx: number; turn: number };
  const players = snap.tables[DEFAULT_TABLE].state.players;
  const act = await frozenAction() as { seq: number; table: string };
  const client = await routeToFrozenEngine(page);
  await openAbout(page);
  await toStep(page, 1);
  const lights = frame(page).locator('[data-spot-seat]');
  await expect(lights).toHaveCount(players.filter(p => p.name).length);
  await expect(frame(page).locator('[data-spot-seat][data-light="spot"]')).toHaveAttribute('data-spot-seat', String(turn.playerIdx));
  await expect(frame(page).locator('[data-spot-seat][data-light="spot"]')).toHaveCount(1);
  await expect(frame(page).locator('[data-veil]')).toHaveCount(1);
  const next = (turn.playerIdx + 3) % players.length;
  await client.push({ seq: act.seq + 1, table: act.table, type: 'llm_thinking', payload: { turn: turn.turn + 1, playerIdx: next, playerName: players[next].name, budgetMs: 30000, elapsedMs: 0 } });
  await expect(frame(page).locator('[data-spot-seat][data-light="spot"]')).toHaveAttribute('data-spot-seat', String(next));
  await expect(frame(page).locator(`[data-spot-seat="${turn.playerIdx}"]`)).toHaveAttribute('data-light', 'lit');
  await toStep(page, 3);
  await toStep(page, 1);
  await expect(frame(page).locator('[data-spot-seat][data-light="spot"]')).toHaveAttribute('data-spot-seat', String(next));
});

test('the spotlight still moves with the turn when a busy browser hands the About picture its visibility changes in one batch', async ({ page }) => {
  const snap = await frozenSnapshot();
  const turn = snap.tables[DEFAULT_TABLE].turn!.payload as { playerIdx: number; turn: number };
  const players = snap.tables[DEFAULT_TABLE].state.players;
  const act = await frozenAction() as { seq: number; table: string };
  await batchIntersectionsUntilScrollEnd(page, 'article[data-about] [data-live-table]');
  const client = await routeToFrozenEngine(page);
  await page.goto('/');
  await mountStatsRoom(page);
  await page.locator('[data-about-pill]').first().click();
  await expect(about(page).getByRole('heading', { name: 'About No-LLMit' })).toBeInViewport();
  await toStep(page, 1);
  await expect(frame(page).locator('[data-spot-seat][data-light="spot"]')).toHaveAttribute('data-spot-seat', String(turn.playerIdx));
  const next = (turn.playerIdx + 3) % players.length;
  await client.push({ seq: act.seq + 1, table: act.table, type: 'llm_thinking', payload: { turn: turn.turn + 1, playerIdx: next, playerName: players[next].name, budgetMs: 30000, elapsedMs: 0 } });
  await expect(frame(page).locator('[data-spot-seat][data-light="spot"]')).toHaveAttribute('data-spot-seat', String(next));
});

test('the dataset waitlist counts sign-ups, refuses an address that is not one without sending it, and takes a real one', async ({ page }) => {
  const posts: string[] = [];
  page.on('request', r => { if (r.method() === 'POST' && r.url().endsWith('/api/waitlist')) posts.push(r.postData() ?? ''); });
  await routeToStatsEngine(page);
  await openAbout(page);
  await toStep(page, 3);
  const form = frame(page).getByRole('form', { name: 'Dataset waitlist' });
  const email = form.getByRole('textbox', { name: 'Email', exact: true });
  await expect(form.locator('[data-waitlist-count]')).toHaveText('Be the first on the waitlist.');
  await email.fill('not an email');
  await form.getByRole('button', { name: 'Join the dataset waitlist' }).click(IN_VIEW);
  await expect(form.locator('[data-waitlist-said]')).toHaveText('That doesn’t look like an email.');
  await expect(email).toHaveAttribute('aria-invalid', 'true');
  expect(posts).toEqual([]);
  await email.fill('viewer@example.com');
  await form.getByRole('button', { name: 'Join the dataset waitlist' }).click(IN_VIEW);
  await expect(form.locator('[data-waitlist-said]')).toHaveText('You’re on the list.');
  await expect(email).not.toHaveAttribute('aria-invalid', 'true');
  await expect(form.locator('[data-waitlist-count]')).toHaveText('1 on the waitlist');
  expect(posts.map(p => JSON.parse(p))).toEqual([{ email: 'viewer@example.com' }]);
});

test('Good to know follows the walkthrough: the why, then Caveats, Hours and What’s next side by side, with a link back to the waitlist at step 3', async ({ page }) => {
  await routeToStatsEngine(page);
  await openAbout(page);
  await toStep(page, 1);
  await about(page).locator('[data-good-next]').click(IN_VIEW);
  const good = page.locator('article[data-good-to-know]');
  await expect(good.getByRole('heading', { name: 'Good to know' })).toBeInViewport();
  await expect(page.locator('[data-desk-bar] [aria-current="page"]')).toHaveAttribute('data-bar-item', 'about');
  await expect(good.locator('[data-why] p')).toHaveText([...WHY]);
  await expect(good.locator('[data-good] > h3')).toHaveText(['Caveats', 'Hours', 'What’s next']);
  await expect(good.locator('[data-good="caveats"]')).toContainText('No memory between hands.');
  await expect(good.locator('[data-good="hours"]')).toContainText('9am to 9pm ET');
  await expect(good.locator('[data-good="next"]')).toContainText('An open-source dataset by');
  await expect(good.locator('[data-good="next"]')).toContainText('Play vs. LLMs');
  await expect(good.getByRole('form')).toHaveCount(0);
  await expect(good.locator('button[aria-expanded], [role=tab]')).toHaveCount(0);
  await good.getByRole('link', { name: 'Join the dataset waitlist' }).click(IN_VIEW);
  await expect(about(page).getByRole('heading', { name: 'About No-LLMit' })).toBeInViewport();
  await expect(about(page)).toHaveAttribute('data-step-focus', '3');
  await expect(frame(page).getByRole('textbox', { name: 'Email', exact: true })).toBeFocused();
  await expect(page.locator('[data-desk-bar] [aria-current="page"]')).toHaveAttribute('data-bar-item', 'about');
});

test('/about shows the walkthrough and then Good to know, a wheel scroll apart', async ({ page }) => {
  await routeToStatsEngine(page);
  await page.goto('/about');
  await expect(about(page).getByRole('heading', { level: 1, name: 'About No-LLMit' })).toBeInViewport();
  const good = page.getByRole('heading', { name: 'Good to know' });
  await expect(good).not.toBeInViewport();
  await page.mouse.move(400, 400);
  await page.mouse.wheel(0, 100);
  await expect(good).toBeInViewport();
  await expect(about(page).getByRole('heading', { name: 'About No-LLMit' })).not.toBeInViewport();
  await page.mouse.wheel(0, -100);
  await expect(about(page).getByRole('heading', { name: 'About No-LLMit' })).toBeInViewport();
  await expect(good).not.toBeInViewport();
});

test('the About marks measure the table only while About is on screen', async ({ page }) => {
  await routeToFrozenEngine(page);
  await page.addInitScript(() => {
    const w = window as unknown as { boxReads: number };
    w.boxReads = 0;
    const read = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function () { if (this.matches('[data-live-table]')) w.boxReads++; return read.call(this); };
  });
  const readsIn = async (ms: number) => {
    const reads = () => page.evaluate(() => (window as unknown as { boxReads: number }).boxReads);
    const before = await reads();
    await page.waitForTimeout(ms);
    return (await reads()) - before;
  };
  await page.goto('/');
  const live = page.locator('[data-live-table]');
  await expect(live).toHaveCount(1);
  await expect(live).not.toBeInViewport();
  await page.waitForTimeout(300);
  expect(await readsIn(600), 'below the fold: no measuring').toBe(0);
  await live.scrollIntoViewIfNeeded();
  await expect(live).toBeInViewport();
  await expect.poll(() => readsIn(300), 'on screen: the marks follow the table').toBeGreaterThan(0);
});
