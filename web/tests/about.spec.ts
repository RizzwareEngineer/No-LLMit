import { expect, test, type Locator, type Page } from '@playwright/test';
import { DEFAULT_TABLE, finishedHand, frozenAction, frozenSnapshot, openAbout, openAboutTab, routeToFrozenEngine, routeToStatsEngine, tableName } from './fixture/table';
import { frameOf } from './fixture/rows';
import { ENGINE_URL } from './fixture/ports';
import { LOG_MAX, replyText } from '../src/lib/aboutData';
import { STEP_MS, nextStep, type Step } from '../src/lib/aboutSteps';
import { DONATION } from '../src/lib/copy';
import { EXAMPLE_REPLY, SYSTEM_PROMPT } from '../src/lib/systemPrompt';

const words = (s: string) => s.replace(/\s+/g, ' ').trim();
const about = (page: Page) => page.locator('article[data-about]');
const frame = (page: Page) => about(page).locator('[data-frame]');
const sheet = (page: Page, n: number) => frame(page).locator(`[data-detail="${n}"]`);
const action = (page: Page, n: number) => frame(page).locator(`[data-detail-action="${n}"]`);
const MORE = 'More columns';
const cue = (page: Page) => frame(page).getByRole('table', { name: 'The dataset' }).getByRole('button', { name: MORE, exact: true });
const IN_VIEW = { scroll: 'none' } as const;
const hoverInSheet = async (part: Locator) => { await part.scrollIntoViewIfNeeded(); await part.hover(IN_VIEW); };
const toStep = (page: Page, n: number) => about(page).locator(`[data-step="${n}"]`).click(IN_VIEW);
const caveatsButton = (page: Page) => about(page).locator('[data-caveats]');
const caveatsSheet = (page: Page) => frame(page).locator('[data-detail="caveats"]');
const anySheet = (page: Page) => frame(page).locator('[data-detail]');
const rowMore = (page: Page, n: number) => frame(page).locator('tbody tr').nth(n).locator('[data-cell="more"]');

test('the About marks measure the table only while About is on screen, and the detail panels show the system prompt, and the user prompt, the reply and the row of the decision on the table as the stream sent them', async ({ page }) => {
  const snapshot = await frozenSnapshot();
  const turn = snapshot.tables[DEFAULT_TABLE].turn!;
  const seated = snapshot.tables[DEFAULT_TABLE].state.players.filter(p => p.name).length;
  const act = await frozenAction();
  const { turn: decision, playerName, move } = act.tables[DEFAULT_TABLE].turn!;
  const answer = { reply: replyText({ replies: move!.replies! }), reason: move!.parsed?.reason, playerName, turn: decision };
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
  await expect(frame(page).locator('[data-mark-part]')).toHaveCount(0);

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
  await expect.poll(async () => words(await prompts.locator('[data-prompt="system"] [data-prompt-text]').innerText())).toBe(words(SYSTEM_PROMPT));
  await expect.poll(async () => words((await prompts.locator('[data-prompt="user"] [data-prompt-section] p').allInnerTexts()).join(' '))).toBe(words(turn.prompt!));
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
  await expect(lit.locator('[data-cell="why"]')).toHaveText(answer.reason ? `“${answer.reason}”` : 'no readable reason');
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

test('closing the row panel, opened from its button or from a row, gives the focus back to the button that opens it, and a newer decision never changes or closes the row it shows', async ({ page }) => {
  const client = await routeToFrozenEngine(page);
  const act = await frozenAction();
  const row = act.tables[DEFAULT_TABLE], shown = row.turn!;
  const decide = async (turn: number) => {
    await client.push({ ...act, tables: { [DEFAULT_TABLE]: { ...row, turn: { ...shown, turn } } } });
    await expect(frame(page).locator('[data-lit-label]')).toHaveText(new RegExp(`decision ${turn}$`));
  };
  await openAbout(page);
  await toStep(page, 3);
  await decide(shown.turn);
  await cue(page).click(IN_VIEW);
  await sheet(page, 3).getByRole('button', { name: 'Close one row of the dataset' }).click(IN_VIEW);
  await expect(anySheet(page)).toHaveCount(0);
  await expect(cue(page)).toBeFocused();

  await decide(shown.turn + 1);
  const note = sheet(page, 3).locator('[data-detail-note]');
  await rowMore(page, 1).dispatchEvent('click');
  await expect(note).toHaveText(new RegExp(`decision ${shown.turn}$`));
  await rowMore(page, 0).dispatchEvent('click');
  await expect(note).toHaveText(new RegExp(`decision ${shown.turn + 1}$`));
  await rowMore(page, 1).dispatchEvent('click');
  await expect(note).toHaveText(new RegExp(`decision ${shown.turn}$`));
  for (let i = 2; i <= LOG_MAX + 1; i++) await decide(shown.turn + i);
  await expect(note).toHaveText(new RegExp(`decision ${shown.turn}$`));
  await page.keyboard.press('Escape');
  await expect(anySheet(page)).toHaveCount(0);
  await expect(cue(page)).toBeFocused();
});

test('one panel is open at a time: another step, the caveats, a prompt panel or another tab closes or replaces the open one, and Escape twice leaves the focus on its button', async ({ page }) => {
  await routeToFrozenEngine(page);
  await openAbout(page);
  await toStep(page, 1);
  await action(page, 1).click(IN_VIEW);
  await expect(sheet(page, 1)).toBeVisible();
  await toStep(page, 2);
  await expect(anySheet(page)).toHaveCount(0);
  await caveatsButton(page).click(IN_VIEW);
  await expect(caveatsSheet(page)).toBeVisible();
  await toStep(page, 1);
  await expect(anySheet(page)).toHaveCount(0);

  await action(page, 1).click(IN_VIEW);
  await expect(sheet(page, 1)).toBeVisible();
  await caveatsButton(page).click(IN_VIEW);
  await expect(caveatsSheet(page)).toBeVisible();
  await expect(anySheet(page)).toHaveCount(1);
  await expect(caveatsButton(page)).toHaveAttribute('aria-expanded', 'true');
  await expect(action(page, 1)).toHaveAttribute('aria-expanded', 'false');
  await action(page, 1).dispatchEvent('click');
  await expect(sheet(page, 1)).toBeVisible();
  await expect(anySheet(page)).toHaveCount(1);
  await expect(caveatsButton(page)).toHaveAttribute('aria-expanded', 'false');

  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(anySheet(page)).toHaveCount(0);
  await expect(action(page, 1)).toBeFocused();
  await action(page, 1).click(IN_VIEW);
  await expect(sheet(page, 1)).toBeVisible();
  await action(page, 1).click(IN_VIEW);
  await expect(anySheet(page)).toHaveCount(0);

  for (const opener of [action(page, 1), caveatsButton(page)]) {
    await opener.click(IN_VIEW);
    await expect(anySheet(page)).toHaveCount(1);
    await about(page).getByRole('tab', { name: 'Next', exact: true }).click(IN_VIEW);
    await expect(anySheet(page)).toHaveCount(0);
    await about(page).getByRole('tab', { name: 'How', exact: true }).click(IN_VIEW);
    await expect(opener).toBeVisible();
    await expect(anySheet(page)).toHaveCount(0);
  }
});

test('a click on the close button of a panel that is fading out leaves the panel that replaced it open', async ({ page }) => {
  await routeToFrozenEngine(page);
  await openAbout(page);
  await toStep(page, 1);
  await caveatsButton(page).click(IN_VIEW);
  const closeCaveats = await caveatsSheet(page).getByRole('button', { name: 'Close caveats' }).elementHandle();
  await action(page, 1).evaluate(async (open, fading) => {
    (open as HTMLElement).click();
    await new Promise(requestAnimationFrame);
    (fading as HTMLElement).click();
  }, closeCaveats);
  await expect(caveatsSheet(page)).toHaveCount(0);
  await expect(sheet(page, 1)).toBeVisible();
});

test('a click on the held step closes its open panel at once', async ({ page }) => {
  await routeToFrozenEngine(page);
  await openAbout(page);
  await toStep(page, 2);
  await action(page, 2).click(IN_VIEW);
  await expect(sheet(page, 2)).toBeVisible();
  await toStep(page, 2);
  await expect(anySheet(page)).toHaveCount(0, { timeout: 2000 });
  await expect(about(page)).toHaveAttribute('data-step-focus', '2');
});

test('the steps go on by themselves while About is on the screen, and not after a jump away and back to the screen before it', async ({ page }) => {
  await page.clock.install();
  await routeToFrozenEngine(page);
  await openAbout(page);
  const step = () => about(page).getAttribute('data-step-focus');
  const first = Number(await step());
  await page.clock.runFor(STEP_MS);
  expect(Number(await step())).toBe(nextStep(first as Step));

  const jump = (screensBefore: number) => page.evaluate(async n => {
    const top = document.getElementById('about')!.getBoundingClientRect().top + scrollY;
    document.documentElement.style.scrollSnapType = 'none';
    window.scrollTo({ top: Math.max(0, top - n * innerHeight), behavior: 'instant' });
  }, screensBefore);
  await jump(100);
  await expect(about(page)).toBeHidden();
  await page.clock.runFor(2000);
  await jump(1.5);
  await expect(about(page)).toBeVisible();
  await expect(about(page)).not.toBeInViewport();
  await page.clock.runFor(2000);
  const away = await step();
  await page.clock.runFor(2 * STEP_MS);
  expect(await step(), 'off the screen the steps stand still').toBe(away);
});

async function runningOut() {
  const row = (await frozenSnapshot()).tables[DEFAULT_TABLE], { state } = row;
  const players = state.players.map((p, i) => ({ ...p, currentBet: 0, status: i < 2 ? 'all-in' : 'folded', stack: i < 2 ? 0 : p.stack }));
  return frameOf({ [DEFAULT_TABLE]: { ...row, turn: null, state: { ...state, players, currentPlayerIdx: -1, runOut: true } } });
}

async function expectRunOut(table: Locator) {
  await expect(table.locator('[data-run-out]')).toHaveText('All-in · no more betting');
  await expect(table.locator('[data-chance]')).toHaveText(['—', '—']);
}

test('a small table announces an all-in with no more betting before the win chances arrive', async ({ page }) => {
  const client = await routeToFrozenEngine(page);
  await page.goto('/');
  await page.getByRole('group', { name: 'Neighbour tables' }).getByRole('button', { name: 'All tables' }).click();
  const small = page.getByRole('link', { name: `Table ${tableName(DEFAULT_TABLE)}` });
  await expect(small).toBeVisible();
  await expect(small.locator('[data-run-out]')).toHaveCount(0);
  await client.push(await runningOut());
  await expectRunOut(small);
});

test('the table on About shows an all-in with no more betting before the win chances arrive', async ({ page }) => {
  const client = await routeToFrozenEngine(page);
  await openAbout(page);
  await toStep(page, 1);
  await expect(frame(page).locator('[data-live-table] [data-seat]').first()).toBeVisible();
  await client.push(await runningOut());
  await expectRunOut(frame(page).locator('[data-live-table]'));
});

test('About shows an example until a reply arrives, and after a hidden tab missed several decisions it shows the prompt, the reply and the row of the last one', async ({ page }) => {
  const client = await routeToFrozenEngine(page);
  const act = await frozenAction(), row = act.tables[DEFAULT_TABLE], turn = row.turn!;
  await openAbout(page);
  await toStep(page, 2);
  await action(page, 2).click(IN_VIEW);
  await expect(sheet(page, 2).locator('[data-detail-note]')).toHaveText('an example');
  await expect(sheet(page, 2).locator('[data-prompt="reply"] [data-prompt-text]')).toHaveText(EXAMPLE_REPLY);
  const setHidden = (hidden: boolean) => page.evaluate(h => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => h });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
  await setHidden(true);
  const missed = [1, 2, 3].flatMap(n => [false, true].map(applied => frameOf({ [DEFAULT_TABLE]: { ...row, turn: { ...turn, turn: turn.turn + n, applied, move: { ...turn.move!, replies: [`ACTION: fold\nREASON: Missed ${n}.`] } } } })));
  await client.push(...missed);
  await page.waitForTimeout(300);
  await setHidden(false);
  await expect(sheet(page, 2).locator('[data-prompt="reply"] [data-prompt-text]')).toHaveText(/Missed 3\.$/);
  await toStep(page, 3);
  await expect(frame(page).locator('[data-lit-label]')).toHaveText(new RegExp(`decision ${turn.turn + 3}$`));
});

test('an accepted reply in odd dress has no note on About, and its full row holds the move that was read', async ({ page }) => {
  const client = await routeToFrozenEngine(page);
  const row = (await frozenAction()).tables[DEFAULT_TABLE], turn = row.turn!;
  await openAbout(page);
  await toStep(page, 3);
  const dressed = [
    { reply: 'ACTION: raise all-in\nREASON: Jam.', action: 'ALL_IN', amount: 1990, parsed: 0, shown: 'All-in' },
    { reply: '**ACTION:** raise to 300\n**REASON:** Jam.', action: 'RAISE', amount: 300, parsed: 300, shown: 'Raise to 30 BB' },
  ];
  for (const [i, d] of dressed.entries()) {
    const move = { ...turn.move!, action: d.action, amount: d.amount, reason: 'Jam.', replies: [d.reply], parsed: { action: d.action, amount: d.parsed, reason: 'Jam.' }, status: 'ok', retried: false };
    await client.push(frameOf({ [DEFAULT_TABLE]: { ...row, turn: { ...turn, turn: turn.turn + 1 + i, move } } }));
    await expect(frame(page).locator('[data-lit-label]')).toHaveText(new RegExp(`decision ${turn.turn + 1 + i}$`));
    await expect(frame(page).locator('tr[data-lit] [data-cell="did"]')).toHaveText(d.shown);
  }
  await cue(page).click(IN_VIEW);
  await expect(sheet(page, 3).locator('[data-row-field="parsed_action"]')).toHaveText('"raise"');
  await expect(sheet(page, 3).locator('[data-row-field="parsed_raise_to"]')).toHaveText('300');
});

test('a second try without an answer reads on About as the dataset keeps it, and the panel says what its grey values are', async ({ page }) => {
  const client = await routeToFrozenEngine(page);
  const row = (await frozenAction()).tables[DEFAULT_TABLE], turn = row.turn!;
  await openAbout(page);
  await toStep(page, 3);
  const move = { ...turn.move!, action: 'FOLD', amount: 0, reason: '', replies: ['ACTION: check\nREASON: Free card.'], parsed: undefined, status: 'illegal', retried: true };
  await client.push(frameOf({ [DEFAULT_TABLE]: { ...row, turn: { ...turn, turn: turn.turn + 1, move } } }));
  await expect(frame(page).locator('[data-lit-label]')).toHaveText(new RegExp(`decision ${turn.turn + 1}$`));
  await expect(frame(page).locator('tr[data-lit] [data-cell="did"]')).toContainText('illegal reply, folded');
  await expect(frame(page).locator('tr[data-lit] [data-cell="why"]')).toHaveText('no readable reason');
  await cue(page).click(IN_VIEW);
  const field = (name: string) => sheet(page, 3).locator(`[data-row-field="${name}"]`);
  for (const name of ['parsed_action', 'parsed_raise_to', 'parsed_reason', 'raw_reply']) await expect(field(name)).toHaveText('null');
  await expect(field('rejected_reply')).toHaveText(JSON.stringify(move.replies[0]));
  await expect(sheet(page, 3)).toContainText('The main columns of one row. Grey values are examples.');
});

test('somebody who joins just after a hand has ended sees its last decision on About: the prompt, the reply and the row', async ({ page }) => {
  const client = await routeToFrozenEngine(page);
  const snapshot = await frozenSnapshot(), row = (await frozenAction()).tables[DEFAULT_TABLE], turn = row.turn!;
  await client.first({ ...snapshot, all: true, tables: { ...snapshot.tables, [DEFAULT_TABLE]: { ...row, turn: { ...turn, applied: true }, state: finishedHand(row.state, snapshot.now) } } });
  await openAbout(page);
  await toStep(page, 1);
  await action(page, 1).click(IN_VIEW);
  await expect(sheet(page, 1).locator('[data-detail-note]')).toHaveText(`sent to ${turn.playerName}`);
  await toStep(page, 2);
  await action(page, 2).click(IN_VIEW);
  await expect(sheet(page, 2).locator('[data-detail-note]')).toHaveText(`from ${turn.playerName}`);
  await toStep(page, 3);
  await expect(frame(page).locator('[data-lit-label]')).toHaveText(new RegExp(`decision ${turn.turn}$`));
});

const nextPanel = (page: Page) => about(page).locator('[data-view-panel="next"]');

test('at 1440 by 900 the three columns of Next stand side by side', async ({ page }) => {
  await routeToStatsEngine(page);
  await openAboutTab(page, 'Next');
  const boxes = await nextPanel(page).locator('section').evaluateAll(all => all.map(s => { const r = s.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top }; }));
  expect(boxes).toHaveLength(3);
  expect(new Set(boxes.map(b => b.top)).size).toBe(1);
  expect(boxes[1].left).toBeGreaterThanOrEqual(boxes[0].right);
  expect(boxes[2].left).toBeGreaterThanOrEqual(boxes[1].right);
});

test('at 1366 by 768 the sentence in Next about the budget stands on one line', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await routeToStatsEngine(page);
  await openAboutTab(page, 'Next');
  const lines = () => nextPanel(page).getByText(DONATION[1]).evaluate(p => {
    const text = document.createRange();
    text.selectNodeContents(p);
    return new Set([...text.getClientRects()].map(r => Math.round(r.top))).size;
  });
  await expect.poll(lines).toBe(1);
});

test.describe('on a touch screen 1194 by 834', () => {
  test.use({ viewport: { width: 1194, height: 834 }, hasTouch: true, isMobile: true });

  test('the rightmost control of Next ends inside the page', async ({ page }) => {
    await routeToStatsEngine(page);
    await openAboutTab(page, 'Next');
    const rightmost = () => nextPanel(page).locator('a, button, input:not([aria-hidden])').evaluateAll(all => Math.max(...all.map(e => e.getBoundingClientRect().right)) - document.documentElement.clientWidth);
    await expect.poll(rightmost).toBeLessThanOrEqual(0);
  });
});
