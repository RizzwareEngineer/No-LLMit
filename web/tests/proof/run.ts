import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { devices, expect, test, type BrowserContextOptions, type Page } from '@playwright/test';
import type { SnapshotPayload } from '../../src/lib/contract';
import { stopOf, whyBeats, type WhyHand, type WhyIndexEntry } from '../../src/lib/whyReplay';
import { ENGINE_URL, STATS_ENGINE_URL } from '../fixture/ports';
import { DEFAULT_TABLE, cardName, expectedTable, finishedHand, frozenAction, frozenSnapshot, openAbout, openAboutTab, readPnl, readTable, routeToFrozenEngine, routeToStatsEngine, tableName } from '../fixture/table';

const OUT = path.resolve(process.env.PROOF_OUT ?? path.join(__dirname, '..', '..', 'proof-out'));
const FIXED_TIME = '2026-01-01T12:00:00.000Z';
const STEADY = { gameStartTime: '2026-01-01T11:56:00Z', generated_at: FIXED_TIME, reopensAt: '2026-01-02T00:00:00Z', elapsedMs: 0 };
const WHY = path.join(__dirname, '..', '..', 'public', 'why');
const FIRST_WHY = JSON.parse(readFileSync(path.join(WHY, (JSON.parse(readFileSync(path.join(WHY, 'index.json'), 'utf8')) as WhyIndexEntry[]).find(e => e.file)!.file!), 'utf8')) as WhyHand;

const LIVE = 'section[aria-label="Live table"]';
const ABOUT = 'article[data-about]';
const PAGE_PARTS = {
  'page header': '[data-head-title]',
  'status row': `${LIVE} [data-status-row]`,
  'poker table': `${LIVE} [data-desk-table]`,
  'first seat': `${LIVE} [data-desk-table] [data-seat="0"]`,
  'profits and losses': '#phone-stats [data-pnl]',
  'API usage': '#phone-stats [data-usage]',
  'reasoning panel': `${LIVE} [data-reasoning-panel]`,
};
const PHONE_PARTS = { 'tab bar': '[data-tab-bar]', caption: `${LIVE} [data-caption]` };
const ABOUT_PARTS = { 'step list': `${ABOUT} [data-region="steps"]`, 'picture frame': `${ABOUT} [data-region="frame"], ${ABOUT} [data-why-frame]` };
const cardParts = (card: string, row: string) => ({ card, 'first row': `first:${card} ${row}`, 'last row': `last:${card} ${row}` });

type Box = { x: number; y: number; width: number; height: number };
type Measured = Record<string, { box: Box | null; visible: boolean }>;
const screens: { name: string; picture: string; viewport: ReturnType<Page['viewportSize']>; parts: Measured }[] = [];

function steadyFrames({ fixed, keep }: { fixed: Record<string, unknown>; keep: string }) {
  const own = Object.getOwnPropertyDescriptor(MessageEvent.prototype, 'data')!;
  Object.defineProperty(MessageEvent.prototype, 'data', {
    configurable: true,
    get(this: MessageEvent) {
      const raw: unknown = own.get!.call(this);
      if (!(this.target instanceof EventSource) || typeof raw !== 'string') return raw;
      const frame = JSON.parse(raw, (k, v) => (Object.hasOwn(fixed, k) ? fixed[k] : v));
      if (frame.type === 'snapshot') for (const [key, table] of Object.entries(frame.payload.tables as Record<string, { turn: unknown }>)) if (key !== keep) table.turn = null;
      return JSON.stringify(frame);
    },
  });
}

const watchers = async () => ((await (await fetch(`${STATS_ENGINE_URL}/api/usage`)).json()) as { table: { spectators: number } }).table.spectators;

async function steady(page: Page) {
  await expect.poll(watchers).toBe(0);
  await page.clock.setFixedTime(new Date(FIXED_TIME));
  await page.addInitScript(steadyFrames, { fixed: STEADY, keep: DEFAULT_TABLE });
}

async function routeFrozen(page: Page) {
  const client = await routeToFrozenEngine(page);
  await page.route(`${ENGINE_URL}/api/usage`, route => route.continue({ url: `${STATS_ENGINE_URL}/api/usage` }));
  return client;
}

async function steadySnapshot(): Promise<SnapshotPayload> {
  const snapshot = await frozenSnapshot();
  for (const [key, table] of Object.entries(snapshot.tables)) if (key !== DEFAULT_TABLE) table.turn = null;
  return snapshot;
}

function measure(page: Page, parts: Record<string, string>): Promise<Measured> {
  return page.evaluate(parts => {
    const half = (n: number) => Math.round(n * 2) / 2;
    const seen = (e: Element) => {
      const r = e.getBoundingClientRect();
      if (!(r.width > 0 && r.height > 0) || getComputedStyle(e).visibility === 'hidden') return false;
      for (let n: Element | null = e; n; n = n.parentElement) if (Number(getComputedStyle(n).opacity) <= 0) return false;
      return true;
    };
    return Object.fromEntries(Object.entries(parts).map(([name, query]) => {
      const [, end, selector] = /^(?:(first|last):)?(.*)$/.exec(query)!;
      const all = [...document.querySelectorAll(selector)];
      const el = end === 'last' ? all.at(-1) : end === 'first' ? all[0] : all.find(seen) ?? all[0];
      if (!el) return [name, { box: null, visible: false }];
      const r = el.getBoundingClientRect();
      return [name, { box: { x: half(r.x), y: half(r.y), width: half(r.width), height: half(r.height) }, visible: seen(el) }];
    }));
  }, parts);
}

async function capture(page: Page, name: string, parts: Record<string, string>) {
  await page.mouse.move(0, 0);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  let shot: Buffer = Buffer.alloc(0), measured = '';
  for (let i = 0; i < 80; i++) {
    const next = await page.screenshot({ animations: 'disabled', caret: 'hide' });
    const now = await measure(page, parts);
    if (shot.equals(next) && measured === JSON.stringify(now)) {
      const picture = `${String(screens.length + 1).padStart(2, '0')}-${name}.png`;
      writeFileSync(path.join(OUT, picture), next);
      screens.push({ name, picture, viewport: page.viewportSize(), parts: now });
      return;
    }
    shot = next;
    measured = JSON.stringify(now);
    await page.waitForTimeout(250);
  }
  throw new Error(`${name} never held still`);
}

const allTables = (page: Page) => page.getByRole('group', { name: 'Neighbour tables' }).getByRole('button', { name: 'All tables' });
const overview = (page: Page) => page.getByRole('link', { name: /^Table / });
const settled = (page: Page) => expect(page.locator('.stats-room[data-glide]')).toHaveCount(0);
const about = (page: Page) => page.locator(ABOUT);

async function openStats(page: Page) {
  await steady(page);
  await routeToStatsEngine(page);
  await page.goto('/');
  await expect(page.locator('#race-panel')).toBeAttached();
  await page.getByRole('region', { name: 'Live table' }).getByRole('button', { name: 'Stats', exact: true }).click();
  await expect(page.locator('[data-desk-bar] [aria-current="page"]')).toHaveAttribute('data-bar-item', 'stats');
  await expect(page.locator('#race-panel [data-pill]').first()).toBeInViewport();
  await settled(page);
}

async function openHowStep(page: Page, n: number) {
  await steady(page);
  await routeFrozen(page);
  await openAbout(page);
  await about(page).locator(`[data-step="${n}"]`).click({ scroll: 'none' });
  await expect(about(page).locator(`[data-step="${n}"]`)).toHaveAttribute('aria-pressed', 'true');
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(() => {
  mkdirSync(OUT, { recursive: true });
  for (const f of readdirSync(OUT)) if (/^(\d\d-[\w-]+\.png|measurements\.json|proof-diff\.json)$/.test(f)) rmSync(path.join(OUT, f));
});

test.afterAll(() => {
  writeFileSync(path.join(OUT, 'measurements.json'), JSON.stringify({ screens }, null, 2) + '\n');
});

test('landing table', async ({ page }) => {
  const snapshot = await steadySnapshot();
  await steady(page);
  await routeFrozen(page);
  await page.goto('/');
  await expect.poll(() => readTable(page)).toEqual(expectedTable(snapshot.tables[DEFAULT_TABLE]));
  await expect.poll(() => readPnl(page).then(p => p.names.length)).toBe(snapshot.tables[DEFAULT_TABLE].state.players.length);
  await capture(page, 'landing', PAGE_PARTS);
});

test('all tables', async ({ page }) => {
  const snapshot = await steadySnapshot();
  await steady(page);
  await routeFrozen(page);
  await page.goto('/');
  await expect.poll(() => readTable(page)).toEqual(expectedTable(snapshot.tables[DEFAULT_TABLE]));
  await allTables(page).click();
  await expect(overview(page)).toHaveCount(Object.keys(snapshot.tables).length);
  await capture(page, 'all-tables', PAGE_PARTS);
  await page.getByRole('link', { name: `Table ${tableName(DEFAULT_TABLE)}` }).click();
  await expect.poll(() => readTable(page)).toEqual(expectedTable(snapshot.tables[DEFAULT_TABLE]));
  await expect(page.locator('#phone-stats')).toHaveCSS('opacity', '1');
  await capture(page, 'table-5-10', PAGE_PARTS);
});

async function closeAfterFinishedHand(page: Page) {
  const snapshot = await steadySnapshot();
  await steady(page);
  const client = await routeFrozen(page);
  await page.goto('/');
  await expect.poll(() => readTable(page)).toEqual(expectedTable(snapshot.tables[DEFAULT_TABLE]));
  const done = finishedHand(snapshot.tables[DEFAULT_TABLE].state);
  await client.push(
    { ...(await frozenAction()), seq: 100000 },
    { seq: 100001, table: DEFAULT_TABLE, type: 'game_state', payload: done },
    { seq: 100002, table: DEFAULT_TABLE, type: 'table_notice', payload: { kind: 'closed', message: 'The table is closed.', reopensAt: STEADY.reopensAt } },
  );
  await expect(page.locator(`${LIVE} [data-felt] [role=status]`).first()).toContainText('Table closed.');
  return done;
}

test('table closed after a finished hand', async ({ page }) => {
  const done = await closeAfterFinishedHand(page);
  await expect.poll(() => readTable(page).then(t => t.board)).toEqual(done.communityCards.map(cardName));
  await capture(page, 'table-closed', PAGE_PARTS);
});

test('stats overview', async ({ page }) => {
  await openStats(page);
  await capture(page, 'stats', { ...PAGE_PARTS, Trends: '#race-panel', Profiles: '#stats-panel', Matchups: '#pairwise-panel' });
});

for (const [name, panel, card, row] of [
  ['trends', '#race-panel', '#race-panel', '[data-pill]'],
  ['profiles', '#stats-panel', '#stats-card', 'tbody tr.card-row'],
  ['matchups', '#pairwise-panel', '#pairwise-card', '[data-row-name]'],
] as const) {
  test(`${name} card`, async ({ page }) => {
    await openStats(page);
    await page.locator(panel).click(name === 'trends' ? undefined : { position: { x: 30, y: 20 }, scroll: 'none' });
    await settled(page);
    await expect(page.locator(card)).toBeFocused();
    await expect(page.locator(`${card} ${row}`).first()).toBeVisible();
    await capture(page, name, { ...PAGE_PARTS, ...cardParts(card, row) });
  });
}

for (const n of [1, 2, 3, 4]) {
  test(`how step ${n}`, async ({ page }) => {
    await openHowStep(page, n);
    await capture(page, `how-step-${n}`, { ...PAGE_PARTS, ...ABOUT_PARTS });
  });
}

test('why first moment', async ({ page }) => {
  await steady(page);
  await routeFrozen(page);
  await openAboutTab(page, 'Why');
  await expect(page.locator('[data-why-replay]')).toHaveAttribute('data-hand', String(FIRST_WHY.handNumber));
  await expect(page.locator('[data-why-replay]')).toHaveAttribute('data-beat', String(stopOf(whyBeats(FIRST_WHY))));
  await capture(page, 'why', { ...PAGE_PARTS, ...ABOUT_PARTS });
});

test('next', async ({ page }) => {
  await steady(page);
  await routeFrozen(page);
  await openAboutTab(page, 'Next');
  await expect(about(page).getByRole('tab', { name: 'Next', exact: true })).toHaveAttribute('aria-selected', 'true');
  await capture(page, 'next', { ...PAGE_PARTS, ...ABOUT_PARTS });
});

test.describe('phone', () => {
  const { viewport, screen, userAgent, isMobile, hasTouch }: BrowserContextOptions = devices['iPhone 13'];
  test.use({ viewport, contextOptions: { screen }, userAgent, isMobile, hasTouch, deviceScaleFactor: 1 });
  const tabBar = (page: Page) => page.locator('nav[data-tab-bar]');

  test('phone landing', async ({ page }) => {
    const snapshot = await steadySnapshot();
    await steady(page);
    await routeFrozen(page);
    await page.goto('/');
    await expect(tabBar(page)).toBeVisible();
    await expect(page.locator(`${LIVE} [data-caption]`)).toBeVisible();
    await expect.poll(() => readTable(page)).toEqual(expectedTable(snapshot.tables[DEFAULT_TABLE]));
    await capture(page, 'phone-landing', PHONE_PARTS);
  });

  test('phone table closed after a finished hand', async ({ page }) => {
    await closeAfterFinishedHand(page);
    await expect(tabBar(page)).toBeVisible();
    await capture(page, 'phone-table-closed', PHONE_PARTS);
  });

  test('phone about', async ({ page }) => {
    await steady(page);
    await routeFrozen(page);
    await page.goto('/');
    await expect(tabBar(page)).toBeVisible();
    await openAbout(page);
    await capture(page, 'phone-about', { ...PHONE_PARTS, about: ABOUT });
  });
});
