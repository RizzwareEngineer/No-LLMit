import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const [newTree, liveTree, work, out] = process.argv.slice(2).map(p => path.resolve(p));
const need = createRequire(path.join(newTree, 'web/package.json'));
const { chromium } = need('@playwright/test'), sharp = need('sharp');
const here = import.meta.dirname, wait = ms => new Promise(done => setTimeout(done, ms));
const HANDS = 400, FEW = 8;
const sides = { live: { tree: liveTree, llm: 5296, engine: 8191, site: 3402 }, new: { tree: newTree, llm: 5295, engine: 8190, site: 3401 } };
const names = [...fs.readFileSync(path.join(liveTree, 'llm/registry.py'), 'utf8').matchAll(/^ {4}"([^"]+)": "[^"]+",$/gm)].map(m => m[1]);
const LINEUP = names.slice(0, 9).join(',');
fs.mkdirSync(out, { recursive: true });

async function until(ok, what, seconds = 600) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await wait(100)) if (await ok()) return;
  throw new Error(`${what} took over ${seconds} seconds`);
}
const answers = url => fetch(url).then(r => r.ok, () => false);
const ended = child => new Promise(done => { child.once('exit', done); child.kill(); });

function start(s, hands, pace) {
  s.model = spawn('uv', ['run', '--quiet', '--python', '3.11', '--no-project', '--with-requirements', 'requirements.txt', 'python', path.join(here, 'service.py'), String(s.llm)],
    { cwd: path.join(s.tree, 'llm'), env: { ...process.env, LLM_PROVIDER: 'mock', LINEUP }, stdio: ['ignore', 'ignore', 'inherit'] });
  const log = fs.openSync(path.join(s.dir, 'engine.log'), 'a');
  s.game = spawn(path.join(s.dir, 'engine'), [], {
    stdio: ['ignore', log, log],
    env: { ...process.env, PORT: String(s.engine), HAND_LOG_DIR: hands, LLM_SERVICE_URL: `http://127.0.0.1:${s.llm}`, FIXTURE_SEED: '7', TABLES: '5/10:200', DAILY_CALL_CAP: '1000000000', TABLE_PACE: pace,
      SUPABASE_URL: '', SUPABASE_SERVICE_KEY: '', DEV_CONTROLS: '', TABLE_TIMEZONE: '', ALLOWED_ORIGINS: '' },
  });
}
const stop = s => Promise.all([ended(s.game), ended(s.model)]);
const each = work => Promise.all(Object.entries(sides).map(([label, s]) => work(s, label)));
function folder(s, name, lines) {
  const dir = path.join(s.dir, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'hands.jsonl'), lines.map(l => `${l}\n`).join(''));
  return dir;
}
const saved = dir => fs.readFileSync(path.join(dir, 'hands.jsonl'), 'utf8').split('\n').slice(0, -1);
const facts = h => JSON.stringify([
  h.hand_number, h.button_seat, h.seats.map(s => [s.name, s.position, s.stack_start, s.hole_cards]), h.blinds, h.board,
  h.actions.map(a => [a.seat, a.street, a.pot_before, a.to_call, a.stack_before, a.applied.type.replace('-', '_'), a.applied.amount ?? 0]), h.seats.map(s => h.result.net[s.seat] ?? 0),
]);

await each(async (s, label) => {
  s.dir = path.join(work, label);
  fs.mkdirSync(s.dir, { recursive: true });
  execFileSync('go', ['build', '-o', path.join(s.dir, 'engine'), '.'], { cwd: path.join(s.tree, 'engine'), stdio: 'inherit' });
  s.web = spawn('npx', ['next', 'start', '-p', String(s.site)], { cwd: path.join(s.tree, 'web'), stdio: 'ignore', detached: true });
  s.dealt = folder(s, 'deal', []);
  start(s, s.dealt, '0.001');
  await until(() => saved(s.dealt).length >= HANDS, `${label}: dealing`);
  await stop(s);
  s.lines = saved(s.dealt).slice(0, HANDS).map((line, i) => {
    const h = JSON.parse(line.replaceAll(JSON.parse(line).table_id, 'tbl_0000000000000000'));
    h.started_at = new Date(Date.UTC(2026, 11, 20) + i * 60_000).toISOString();
    h.ended_at = new Date(Date.UTC(2026, 11, 20) + i * 60_000 + 45_000).toISOString();
    return JSON.stringify(h);
  });
});
sides.live.lines.forEach((l, i) => { if (facts(JSON.parse(l)) !== facts(JSON.parse(sides.new.lines[i]))) throw new Error(`hand ${i + 1} differs`); });
console.log(`${HANDS} hands, the same on both sides`);
await each(s => until(() => answers(`http://127.0.0.1:${s.site}/`), 'the site'));

const browser = await chromium.launch();
const PHONE = { viewport: { width: 393, height: 852 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, DESK = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 };
const tapTab = (page, name) => page.locator('[data-tab-bar] a, [data-tab-bar] button').filter({ hasText: new RegExp(`^${name}`) }).first().click();
const box = (page, css) => page.locator(css).first().evaluate(e => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; });
const shots = {
  'few-hands': { state: 'few', view: PHONE, async take(page) { await tapTab(page, 'Stats'); await page.locator('#race-panel').first().waitFor(); await wait(4000); const b = await box(page, '#race-panel'); return { x: 0, y: b.y, width: 393, height: 740 }; } },
  'first-day-trends': { state: 'none', view: PHONE, async take(page) { await tapTab(page, 'Stats'); await page.locator('#race-panel').first().waitFor(); await wait(4000); const b = await box(page, '#race-panel'); return { x: 0, y: b.y, width: 393, height: 640 }; } },
  'first-day-trends-desk': { state: 'none', view: DESK, async take(page) { await page.locator('[data-stats-button]').click(); await wait(2500); await page.locator('#race-panel').click({ position: { x: 30, y: 20 } }); await wait(3000); return { x: 0, y: 0, width: 1440, height: 900 }; } },
  'few-hands-desk': { state: 'few', view: DESK, async take(page) { await page.locator('[data-stats-button]').click(); await wait(2500); await page.locator('#race-panel').click({ position: { x: 30, y: 20 } }); await wait(3000); return { x: 0, y: 0, width: 1440, height: 900 }; } },
  'about-how': { state: 'many', view: PHONE, async take(page) { await tapTab(page, 'About'); await wait(3000); const c = page.locator('[data-region="steps"] [data-caveats], [data-caveats]').first(); await c.evaluate(e => e.scrollIntoView({ block: 'start' })); await wait(1500); const b = await box(page, '[data-caveats]'); return { x: 0, y: Math.max(0, b.y - 45), width: 393, height: 300 }; } },
  'about-how-whole': { state: 'many', view: PHONE, async take(page) { await tapTab(page, 'About'); await wait(3000); return { x: 0, y: 0, width: 393, height: 852 }; } },
  'details-chart': { state: 'many', view: DESK, async take(page) { await page.locator('[data-stats-button]').click(); await wait(2500); await page.locator('#stats-panel').click({ position: { x: 30, y: 20 } }); await wait(3000); await page.locator('#stats-panel [data-model], #stats-card [data-model]').filter({ visible: true }).nth(1).click(); await wait(2500); const b = await box(page, 'dialog[open]'); return { x: b.x, y: b.y, width: Math.min(b.width, 1440 - b.x), height: 600 }; } },
  'first-day-details': { state: 'none', view: DESK, async take(page) { await page.locator('[data-seat]').first().click(); await wait(2500); const b = await box(page, 'dialog[open]'); return { x: b.x, y: b.y, width: Math.min(b.width, 1440 - b.x), height: 180 }; } },
};
let broke = 0;
for (const state of ['none', 'few', 'many']) {
  await each(async (s, label) => {
    const lines = s.lines.slice(0, { none: 0, few: FEW, many: HANDS }[state]);
    start(s, folder(s, state, lines), '1000');
    await until(() => answers(`http://127.0.0.1:${s.engine}/health`), `${label}: the engine`);
  });
  await wait(6000);
  for (const [name, shot] of Object.entries(shots).filter(([, x]) => x.state === state)) {
    try {
      const pair = {};
      await each(async (s, label) => {
        const context = await browser.newContext(shot.view), page = await context.newPage();
        page.on('pageerror', e => console.log(name, label, e.message));
        await page.goto(`http://127.0.0.1:${s.site}/`);
        await wait(5000);
        const clip = await shot.take(page);
        pair[label] = await page.screenshot({ clip });
        await context.close();
      });
      const [a, b] = [await sharp(pair.live).metadata(), await sharp(pair.new).metadata()], gap = 24, height = Math.max(a.height, b.height);
      await sharp({ create: { width: a.width + gap + b.width, height, channels: 3, background: '#b8b8b6' } }).composite([{ input: pair.live, left: 0, top: 0 }, { input: pair.new, left: a.width + gap, top: 0 }]).png().toFile(path.join(out, `${name}.png`));
      console.log(name, 'taken', a.width, height);
    } catch (e) { broke++; console.log(name, 'broke off:', e.message.split('\n').slice(0, 6).join(' | ')); }
  }
  await each(stop);
}
await browser.close();
await each(async s => { try { process.kill(-s.web.pid); } catch { return; } });
process.exit(broke ? 1 : 0);
