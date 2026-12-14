import { expect, test, type Locator, type Page } from '@playwright/test';
import { DEFAULT_TABLE, frozenAction, frozenSnapshot, openAbout, openAboutTab, routeToFrozenEngine, routeToStatsEngine } from './fixture/table';
import { ENGINE_URL, FIXTURE_PORTS } from './fixture/ports';
import { moreLabel } from '../src/lib/aboutData';
import { FULL_ROW_COLUMNS } from '../src/lib/aboutTurn';

const words = (s: string) => s.replace(/\s+/g, ' ').trim();
const about = (page: Page) => page.locator('article[data-about]');
const frame = (page: Page) => about(page).locator('[data-frame]');
const sheet = (page: Page, n: number) => frame(page).locator(`[data-detail="${n}"]`);
const action = (page: Page, n: number) => frame(page).locator(`[data-detail-action="${n}"]`);
const MORE = moreLabel(FULL_ROW_COLUMNS);
const cue = (page: Page) => frame(page).getByRole('table', { name: 'The dataset' }).getByRole('button', { name: MORE });
const IN_VIEW = { scroll: 'none' } as const;
const hoverInSheet = async (part: Locator) => { await part.scrollIntoViewIfNeeded(); await part.hover(IN_VIEW); };
const toStep = (page: Page, n: number) => about(page).locator(`[data-step="${n}"]`).click(IN_VIEW);

test('the About marks measure the table only while About is on screen, and the detail panels show the system prompt the model service sends, and the user prompt, the reply and the row of the decision on the table as the stream sent them', async ({ page, request }) => {
  const served = await (await request.get(`http://127.0.0.1:${FIXTURE_PORTS.model}/prompt`)).json() as { system_prompt: string };
  const snapshot = await frozenSnapshot();
  const turn = snapshot.tables[DEFAULT_TABLE].turn!.payload as { prompt: string; playerName: string; playerIdx: number };
  const seated = snapshot.tables[DEFAULT_TABLE].state.players.filter(p => p.name).length;
  const act = await frozenAction();
  const answer = act.payload as { reply: string; playerName: string; turn: number };
  const statsFetches: string[] = [];
  page.on('request', r => { if (/\/api\/stats(\?|$)/.test(r.url())) statsFetches.push(r.url()); });
  const client = await routeToFrozenEngine(page);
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
  await page.locator('[data-stats-button]').hover();
  const live = page.locator('[data-live-table]').first();
  await expect(page.locator('[data-live-table]:not([data-why-group] *)')).toHaveCount(1);
  await expect(live).not.toBeInViewport();
  await page.waitForTimeout(300);
  expect(await readsIn(600), 'below the fold: no measuring').toBe(0);

  await openAbout(page);
  await toStep(page, 1);
  await expect(frame(page)).toHaveAttribute('data-subject', 'table');
  await expect(live).toBeInViewport();
  await expect.poll(() => readsIn(300), 'on screen: the marks follow the table').toBeGreaterThan(0);
  await expect(frame(page).locator('[data-spot-seat]')).toHaveCount(seated);
  await expect(frame(page).locator('[data-spot-seat]:not([data-light="even"])')).toHaveCount(0);
  await expect(frame(page).locator('[data-mark]')).toHaveCount(0);

  const caveatsOpener = about(page).locator('[data-region="steps"] [data-caveats]');
  const caveats = frame(page).locator('[data-detail="caveats"]');
  await action(page, 1).click(IN_VIEW);
  await expect(sheet(page, 1)).toBeVisible();
  await caveatsOpener.click(IN_VIEW);
  await expect(caveats).toBeVisible();
  await expect(sheet(page, 1)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(caveats).toHaveCount(0);
  await expect(caveatsOpener).toBeFocused();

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
  await expect(prompts).toHaveCount(0);
  await expect(action(page, 1)).toBeFocused();

  expect(await client.push(act)).toBe(1);
  await toStep(page, 2);
  await expect(frame(page)).toHaveAttribute('data-subject', 'table');
  await expect(frame(page).locator('[data-mark-part="box"]')).toHaveCount(1);
  await expect(frame(page).locator('[data-spot-seat]')).toHaveCount(0);
  await action(page, 2).click(IN_VIEW);
  await expect(sheet(page, 2).locator('[data-detail-note]')).toHaveText(`from ${answer.playerName}`);
  await expect.poll(async () => sheet(page, 2).locator('[data-prompt="reply"] [data-prompt-text]').innerText()).toBe(answer.reply);
  await hoverInSheet(sheet(page, 2).locator('[data-reply-part="reason"]'));
  await expect(frame(page).locator('[data-mark-part="reason"]')).toHaveCount(1);
  await page.keyboard.press('Escape');

  await toStep(page, 3);
  await expect(frame(page)).toHaveAttribute('data-subject', 'dataset');
  const dataset = frame(page).getByRole('table', { name: 'The dataset' });
  const lit = dataset.locator('tr[data-lit]');
  await expect(lit).toHaveCount(1);
  await expect(lit.locator('td').nth(0)).toHaveText(answer.playerName);
  const said = answer.reply.split('\n\n--- retry ---\n').at(-1)!;
  const reason = said.match(/^REASON:\s*(.*)$/mi)?.[1].trim() ?? '';
  await expect(lit.locator('[data-cell="why"]')).toHaveText(reason ? `“${reason}”` : 'no readable reason');
  await expect(lit.locator('[data-cell="result"]')).toHaveText('—');
  await expect(frame(page).locator('[data-lit-label]')).toContainText(`decision ${answer.turn}`);
  await cue(page).click(IN_VIEW);
  await expect(sheet(page, 3).locator('[data-detail-note]')).toContainText(`decision ${answer.turn}`);
  await expect(sheet(page, 3).locator('[data-row-field="player"]')).toHaveText(JSON.stringify(answer.playerName));
  await expect(sheet(page, 3).locator('[data-row-field="decision_number"]')).toHaveText(String(answer.turn));
  await expect(sheet(page, 3).locator('[data-row-field="raw_reply"]')).toHaveText(JSON.stringify(answer.reply));
  expect(statsFetches).toEqual([]);
});

test('the dataset waitlist in Next counts sign-ups, refuses an address that is not one without sending it, and takes a real one while Next stays open, and How at step 3 has no waitlist form', async ({ page }) => {
  const posts: string[] = [];
  page.on('request', r => { if (r.method() === 'POST' && r.url().endsWith('/api/waitlist')) posts.push(r.postData() ?? ''); });
  await routeToStatsEngine(page);
  await openAboutTab(page, 'Next');
  const form = about(page).locator('[data-view-panel="next"]').getByRole('form', { name: 'Dataset waitlist' });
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
  await expect(about(page).getByRole('tab', { name: 'Next', exact: true })).toHaveAttribute('aria-selected', 'true');

  await about(page).getByRole('tab', { name: 'How', exact: true }).click(IN_VIEW);
  await toStep(page, 3);
  await expect(about(page)).toHaveAttribute('data-step-focus', '3');
  await expect(frame(page).getByRole('form', { name: 'Dataset waitlist' })).toHaveCount(0);
});

test('the waitlist shows the failure on a server error and marks the address invalid on a server 400, sends nothing for a filled honeypot or a second click while a join is pending, and every link in Next that opens a new tab has noopener', async ({ page }) => {
  const posts: string[] = [];
  page.on('request', r => { if (r.method() === 'POST' && r.url().endsWith('/api/waitlist')) posts.push(r.postData() ?? ''); });
  let answer: 'error' | 'refused' | 'ok' | 'held' = 'error';
  let release!: () => void;
  const held = new Promise<void>(r => { release = r; });
  await routeToStatsEngine(page);
  await page.route(`${ENGINE_URL}/api/waitlist`, async route => {
    if (route.request().method() !== 'POST') return route.fulfill({ json: { count: 5 } });
    if (answer === 'error') return route.fulfill({ status: 500, json: { error: 'down' } });
    if (answer === 'refused') return route.fulfill({ status: 400, json: { error: 'invalid email' } });
    if (answer === 'held') await held;
    await route.fulfill({ json: { count: 6 } });
  });
  await openAboutTab(page, 'Next');
  const form = about(page).locator('[data-view-panel="next"]').getByRole('form', { name: 'Dataset waitlist' });
  const email = form.getByRole('textbox', { name: 'Email', exact: true });
  const join = form.getByRole('button', { name: 'Join the dataset waitlist' });
  const said = form.locator('[data-waitlist-said]');
  await expect(form.locator('[data-waitlist-count]')).toHaveText('5 on the waitlist');

  const newTabRels = await page.locator('a[target="_blank"]').evaluateAll(links => links.map(a => a.getAttribute('rel') ?? ''));
  expect(newTabRels.length).toBeGreaterThanOrEqual(2);
  expect(newTabRels.filter(rel => !rel.split(/\s+/).includes('noopener'))).toEqual([]);

  await email.fill('viewer@example.com');
  await join.click(IN_VIEW);
  await expect(said).toHaveText('Couldn’t join right now, try again.');
  await expect(email).not.toHaveAttribute('aria-invalid', 'true');
  answer = 'refused';
  await join.click(IN_VIEW);
  await expect(said).toHaveText('That doesn’t look like an email.');
  await expect(email).toHaveAttribute('aria-invalid', 'true');
  expect(posts).toHaveLength(2);

  answer = 'held';
  await join.click(IN_VIEW);
  await expect.poll(() => posts.length).toBe(3);
  await join.click({ ...IN_VIEW, force: true });
  release();
  await expect(form.locator('[data-waitlist-count]')).toHaveText('6 on the waitlist');
  expect(posts, 'a second click while a join is pending sends nothing').toHaveLength(3);

  answer = 'ok';
  await email.fill('');
  await join.click(IN_VIEW);
  await expect(said).toHaveText('That doesn’t look like an email.');
  await email.fill('viewer@example.com');
  const honeypot = form.locator('input[name="website"]');
  await honeypot.fill('https://bot.example', { force: true });
  await join.click(IN_VIEW);
  await expect(said).toHaveText('You’re on the list.');
  expect(posts, 'a filled honeypot sends nothing').toHaveLength(3);
});
