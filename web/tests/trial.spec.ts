import { execFile } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { promisify } from 'node:util';
import { type Browser, type BrowserContextOptions, type Page, chromium, expect, firefox, test, webkit } from '@playwright/test';
import { PHONE } from '../src/lib/layout';
import { SITE_URL } from './fixture/ports';
import { WEB_DIR } from './fixture/servers';
import { routeToFrozenEngine } from './fixture/table';

const STATS_CODE = 'Stats replay';
const LIMIT = 2;
const REST_MS = 500;
const DRAWN_MS = 1000;
const BROWSERS = { webkit, firefox, chromium };
type BrowserName = keyof typeof BROWSERS;
type Position = { y: number; tops: Record<string, number> };
type Trial = Window & { position: () => Position; clicked?: Position };
type Case = { place: string; run: (page: Page) => Promise<[Position, Position]>; reducedMotion?: 'reduce' };

const COARSE_POINTER = { 'ui.primaryPointerCapabilities': 1, 'ui.allPointerCapabilities': 1 };
const WINDOWS = [
  { name: '1440x900', phone: false, viewport: { width: 1440, height: 900 } },
  { name: '1024x600', phone: false, viewport: { width: 1024, height: 600 } },
  { name: '390x844 touch', phone: true, viewport: { width: 390, height: 844 } },
];

function gateOutput(): string | null {
  let output: string | null = null;
  try {
    for (let pid = process.ppid; pid > 1; pid = Number(/^PPid:\s+(\d+)/m.exec(readFileSync(`/proc/${pid}/status`, 'utf8'))![1])) {
      if (readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes('gate.sh')) output = `/proc/${pid}/fd/1`;
    }
  } catch { return output; }
  return output;
}

const firstLine = (e: unknown) => (e instanceof Error ? e.message : String(e)).split('\n').map(l => l.trim()).filter(Boolean).slice(0, 3).join(' ').slice(0, 400);
const position = (page: Page) => page.evaluate(() => (window as unknown as Trial).position());
const moved = (a: Position, b: Position) => {
  const shifts = Object.keys({ ...a.tops, ...b.tops }).map(id => [id, Math.abs((b.tops[id] ?? Infinity) - (a.tops[id] ?? Infinity))] as const);
  return [['page', Math.abs(b.y - a.y)] as const, ...shifts].reduce((most, s) => (s[1] > most[1] || Number.isNaN(s[1]) ? s : most));
};
const written = ({ y, tops }: Position) => {
  const [id, top] = Object.entries(tops).reduce((near, t) => (Math.abs(t[1]) < Math.abs(near[1]) ? t : near));
  return `${Math.round(y)} (${id} at ${Math.round(top)})`;
};

async function rest(page: Page): Promise<Position> {
  let last = await position(page), since = Date.now();
  await expect.poll(async () => {
    const now = await position(page);
    if (moved(last, now)[1] > 0) { last = now; since = Date.now(); }
    return Date.now() - since;
  }, { timeout: 15_000, intervals: [50] }).toBeGreaterThan(REST_MS);
  return last;
}

async function holdStats(page: Page) {
  let release!: () => void, wanted = false;
  const held = new Promise<void>(r => { release = r; });
  const handler = async (route: Parameters<Parameters<Page['route']>[1]>[0]) => {
    const response = await route.fetch();
    const body = await response.text();
    if (body.includes(STATS_CODE)) { wanted = true; await held; }
    await route.fulfill({ response, body });
  };
  const chunks = /\/_next\/static\/chunks\/[^?]+\.js(\?|$)/;
  await page.route(chunks, handler);
  return {
    asked: () => expect.poll(() => wanted, { message: 'the script of the statistics is asked for', timeout: 15_000 }).toBe(true),
    release: async () => {
      await expect(page.locator('#race-panel'), 'the statistics are not drawn before the release').toHaveCount(0);
      release();
      await page.locator('#race-panel').waitFor({ state: 'attached' });
    },
  };
}

async function acrossDrawing(page: Page, stats: Awaited<ReturnType<typeof holdStats>>): Promise<[Position, Position]> {
  const before = await rest(page);
  await stats.release();
  await page.waitForTimeout(DRAWN_MS);
  return [before, await position(page)];
}

async function openHeld(page: Page) {
  const stats = await holdStats(page);
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await stats.asked();
  await rest(page);
  return stats;
}

const wheelTo = (pages: number): Case => ({
  place: `wheel, ${pages} down`,
  run: async page => {
    const stats = await openHeld(page);
    const { width, height } = page.viewportSize()!;
    await page.mouse.move(width / 2, height / 2);
    for (let i = 0; i < pages; i++) {
      const { y } = await position(page);
      await page.mouse.wheel(0, 120);
      await expect.poll(async () => (await position(page)).y, { message: 'the wheel moves the page' }).toBeGreaterThan(y);
      await rest(page);
    }
    return acrossDrawing(page, stats);
  },
});

const scrollToScreens = (screens: number): Case => ({
  place: `script scroll, ${screens} down`,
  run: async page => {
    const stats = await openHeld(page);
    await page.evaluate(n => window.scrollTo({ top: n * innerHeight }), screens);
    await expect.poll(async () => (await position(page)).y, { message: 'the scroll moves the page' }).toBeGreaterThan(0);
    return acrossDrawing(page, stats);
  },
});

const reload: Case = {
  place: 'reload from the middle',
  run: async page => {
    await page.goto('/');
    await page.locator('#race-panel').waitFor({ state: 'attached' });
    await rest(page);
    await page.evaluate(() => window.scrollTo({ top: 2 * innerHeight }));
    expect((await rest(page)).y, 'the page is in the middle before the reload').toBeGreaterThan(0);
    const stats = await holdStats(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await stats.asked();
      return acrossDrawing(page, stats);
  },
};

const statsClick: Case = {
  place: 'Stats clicked right after the drawing, reduced motion',
  reducedMotion: 'reduce',
  run: async page => {
    await page.addInitScript(() => {
      new MutationObserver((_, drawn) => {
        if (!document.querySelector('.stats-room #race-panel')) return;
        drawn.disconnect();
        const button = [...document.querySelectorAll<HTMLElement>('[data-stats-button], [data-tab-bar] button:nth-child(2)')].find(b => b.getBoundingClientRect().width > 0)!;
        button.click();
        Object.assign(window, { clicked: (window as unknown as Trial).position() });
      }).observe(document, { subtree: true, childList: true });
    });
    const stats = await openHeld(page);
    await stats.release();
    await page.waitForTimeout(DRAWN_MS);
    const before = await page.evaluate(() => (window as unknown as Trial).clicked);
    if (!before) throw new Error('Stats was not clicked');
    expect(before.y, 'the click moved the page').toBeGreaterThan(0);
    return [before, await position(page)];
  },
};

const COMPUTER_CASES = [...[1, 2].map(wheelTo), ...[1.4, 2.6, 3.6, 4, 5].map(scrollToScreens), reload, statsClick];
const PHONE_CASES = [...[0.6, 1.4, 2, 2.6, 3.4, 4, 4.6].map(scrollToScreens), reload, statsClick];

test.setTimeout(480_000);

test('the page stays where the visitor left it when the statistics replace their blank, in every engine', async () => {
  const gate = gateOutput();
  const faults: string[] = [];
  const say = (line: string, fault = false) => {
    if (fault) faults.push(line);
    console.log(line);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `    ${line}\n`);
    if (gate) appendFileSync(gate, `${line}\n`);
  };

  const names: BrowserName[] = process.env.CI ? ['webkit', 'firefox', 'chromium'] : ['chromium'];
  if (process.env.CI) {
    await promisify(execFile)('npx', ['playwright', 'install', '--with-deps', 'webkit', 'firefox'], { cwd: WEB_DIR, maxBuffer: 2 ** 26 })
      .catch(e => say(`TRIAL install failed: ${firstLine(e)} ${String((e as { stderr?: string }).stderr ?? '').trim().slice(-400).replace(/\s+/g, ' ')}`, true));
  }

  const inWindow = async (name: BrowserName, browser: Browser, { name: size, phone, viewport }: (typeof WINDOWS)[number]) => {
    const options: BrowserContextOptions = { baseURL: SITE_URL, serviceWorkers: 'block', viewport, hasTouch: phone, ...(name === 'firefox' ? {} : { isMobile: phone }) };
    for (const { place, run, reducedMotion } of phone ? PHONE_CASES : COMPUTER_CASES) {
      const label = `TRIAL ${name} | ${size} | ${place}`;
      const context = await browser.newContext({ ...options, reducedMotion: reducedMotion ?? 'no-preference' });
      const page = await context.newPage();
      page.setDefaultTimeout(20_000);
      try {
        await page.addInitScript(() => {
          Object.assign(window, {
            position: () => ({
              y: scrollY,
              tops: Object.fromEntries([...document.querySelectorAll('[data-screen]')].map(s => [s.id || 'table', s.getBoundingClientRect().top])),
            }),
          });
        });
        await routeToFrozenEngine(page);
        if (phone && !(await page.evaluate(query => matchMedia(query).matches, PHONE))) {
          say(`TRIAL ${name} | ${size} | left out: the browser does not give the phone layout`);
          return;
        }
        const [before, after] = await run(page);
        const [what, shift] = moved(before, after);
        say(`${label} | before ${written(before)} | after ${written(after)} | shift ${Math.round(shift * 10) / 10}${shift > 0 ? ` (${what})` : ''}`, !(shift <= LIMIT));
      } catch (e) {
        say(`${label} | not measured: ${firstLine(e)}`, true);
      } finally {
        await page.unrouteAll({ behavior: 'ignoreErrors' });
        await context.close();
      }
    }
  };

  for (const name of names) {
    const opened: Browser[] = [];
    try {
      const browser = await BROWSERS[name].launch();
      opened.push(browser);
      say(`TRIAL ${name} ${browser.version()} started`);
      const touch = name === 'firefox' ? await firefox.launch({ firefoxUserPrefs: COARSE_POINTER }) : browser;
      if (touch !== browser) opened.push(touch);
      await Promise.all(WINDOWS.map(w => inWindow(name, w.phone ? touch : browser, w)));
    } catch (e) {
      say(`TRIAL ${name} did not start: ${firstLine(e)}`, true);
    } finally {
      await Promise.all(opened.map(b => b.close()));
    }
  }
  expect(faults, `shifts above ${LIMIT} pixels, cases not measured and browsers not started`).toEqual([]);
});
