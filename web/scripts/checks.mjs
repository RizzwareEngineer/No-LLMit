// Headless checks for the owner's locked UI rules. Each one can fail; a failure exits non-zero.
// Run: node scripts/checks.mjs [--base http://localhost:3100] [--skip id,id] [--only id,id] [--changed] [--replay-speed 4]
// Needs a running web server and an engine (the build's NEXT_PUBLIC_API_URL, default :8080); scripts/verify.sh starts the server, holds the machine-wide lock and checks the engine is up.
// Chrome is the system install (CHROME_PATH to override).
import puppeteer from 'puppeteer-core';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { inflateSync } from 'node:zlib';
import { AsyncLocalStorage } from 'node:async_hooks';
import { readSrc, layoutOf, promptLinesOf } from './check-src.mjs';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const BASE = arg('--base', 'http://localhost:3100');
const SKIP = new Set((arg('--skip', '') || '').split(',').filter(Boolean));
const ONLY = new Set((arg('--only', '') || '').split(',').filter(Boolean));
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = ms => new Promise(r => setTimeout(r, ms));
// The phone/desktop switch, read from the one place it is defined (src/lib/layout.ts): a W x H CSS window gets the phone
// layout under DESK_MIN_W across or at SHORT_H tall or less; PHONE_Q is the same as a media query, for page code.
// The arm under test's source (CHECKS_SRC, set by the gate), not this file's worktree (check-src.mjs).
const { DESK_MIN_W, SHORT_H } = layoutOf(readSrc('lib/layout.ts'));
const PHONE_Q = `not all and (min-width: ${DESK_MIN_W}px) and (min-height: ${SHORT_H + 1}px)`;
const phoneAt = (w, h) => w < DESK_MIN_W || h <= SHORT_H;
const results = [];
// The checks that watch a whole replay play it this many times faster (test-only: window.__replaySpeed, read by
// playReplay). Every replay-timed effect on the chart scales with it, and their samples are timed in replay time.
const SPEED = +arg('--replay-speed', 4);
// This script's lines and its checks' ids in order (for --changed, and to print results in order).
const SRC = readFileSync(new URL(import.meta.url), 'utf8').split('\n');
const CHECK = /^(?:  await |(?:group|late|lateAlone|main)\(\(\) => )check\('([\w-]+)'/, END = /^}\)\)?;$/, ONE_LINE = /\)\);\s*$/;
const IDS = SRC.map(l => l.match(CHECK)?.[1]).filter(Boolean);
const want = id => !SKIP.has(id) && (!ONLY.size || ONLY.has(id));
// A query as a URL's search part ('a=1' or '?a=1').
const withQuery = q => (q ? `?${q.replace(/^\?/, '')}` : '');
let lastEnd = Date.now();
async function check(id, rule, fn) {
  if (!want(id)) return;
  const t0 = lane.getStore() ? Date.now() : lastEnd; // on the main page, with any shared setup since the previous check
  let r;
  try { const { pass, detail } = await fn(); r = { id, rule, pass, detail }; }
  catch (e) { r = { id, rule, pass: false, detail: `error: ${e.message.split('\n')[0]}` }; }
  results.push(r);
  await parkShared();
  r.ms = Date.now() - t0; if (!lane.getStore()) lastEnd = Date.now();
  console.log(line(r)); // now, so a run stopped halfway still shows what finished
}
const ID_W = Math.max(...IDS.map(id => id.length));
const line = r => `${r.pass ? 'PASS' : 'FAIL'}  ${r.id.padEnd(ID_W)}  ${(r.ms / 1000).toFixed(1).padStart(5)}s  ${r.detail}   (${r.rule})`;
// The main page's steps (main) run in order on one page. Checks that bring their own pages run in lanes, each group
// in a browser context of its own: a window of its own, so input and frames work in every lane at once (a background
// tab gets neither); newPage() opens a page in the running group's context. The rest (group) run beside the main page
// in LANES - 1 lanes (with --lanes 1, after it). Checks that time scroll gestures (late) misread a busy machine, so they wait
// for the main page, then take LANES - 1 lanes. Every late check animates page scrolls, and one that compares the speed
// of its scrolls (lateAlone: scroll-consistency's down against up) runs only once the others are done, so no other
// window animates a scroll beside it (two or three at once gave one direction's median a contended frame). All are only
// queued while this file runs top to bottom, and start at its end.
const LANES = +arg('--lanes', 3);
const lane = new AsyncLocalStorage(), groups = [], lates = [], latesAlone = [], steps = [];
const group = fn => groups.push(fn), late = fn => lates.push(fn), lateAlone = fn => latesAlone.push(fn), main = fn => steps.push(fn);
// Every page remembers the engine stream it opened (an open EventSource has no resource timing entry), so a check can
// ask the same engine for its stats (engineStats).
const watchStream = p => { p.on('request', r => { if (/\/stream$/.test(r.url())) p.__stream = r.url(); }); return p; };
const newPage = async () => watchStream(await (lane.getStore() ?? browser).newPage());
// Runs fn in a fresh browser context (its own window), beside whatever else is running.
const alone = async fn => { const ctx = await browser.createBrowserContext(); try { return await lane.run(ctx, fn); } finally { await ctx.close().catch(() => {}); } };
const drain = (fns, n) => Promise.all(Array.from({ length: n }, async () => { while (fns.length) await alone(fns.shift()).catch(e => console.error(e)); }));

// --changed: only the checks tied to the files changed against $BASE_REF (committed, uncommitted, untracked).
// A web file no rule names, or a change to this script outside a check's own block, selects every check.
const COVERS = [
  [/components\/(PokerTable|Player|TableFelt|TableMotion|ChipStack|Card|ReasoningPanel|WinningsPanel|SessionProgress|UsageIndicator|TypewriterText|SoundToggle|TabBar|StickyBar)\.tsx|hooks\/|lib\/(sound|amounts|phoneTable)\./, /^(seat-size|table-|phone-|no-currency|main-scroll|stats-type-scale|desktop-table-text|numbers-one-format|history-overtake-sound|a11y-axe|sound-switch-name)/],
  [/components\/CumulativeChart\.tsx|lib\/families\./, /^(history-|replay-|sync-|leader-|trends-|small-screens|stats-any-viewport|overview-history-leads|detail-alone|page-edges|handover-|glide-clean|numbers-one-format|a11y-axe|cards-top-aligned|segments-fill|no-stub-ellipsis|chart-text-11)/],
  [/lib\/timeline\./, /^(history-|replay-|sync-|leader-|profiles-rows-|matchups-cells-still)/],
  [/components\/ReplayBar\.tsx|lib\/replayDraft\./, /^(replay-|history-|sync-|trends-)/],
  [/components\/StatsTable\.tsx/, /^(profiles-|glide-smooth|handover-|glide-clean|stats-|sync-|small-screens|detail-alone|cards-no-scope|leader-scope|page-edges|numbers-one-format|a11y-axe|cards-top-aligned|phone-profiles-rows-whole|phone-tables-scroll-cue|preview-rows-whole|no-stub-ellipsis)/],
  [/components\/HeadToHead\.tsx/, /^(matchups-|glide-smooth|handover-|glide-clean|stats-|sync-|small-screens|detail-alone|cards-no-scope|tiles-no-scroll|leader-scope|overview-history-leads|page-edges|numbers-one-format|a11y-axe|cards-top-aligned|phone-tables-scroll-cue|preview-rows-whole|no-stub-ellipsis)/],
  [/components\/About\.tsx|components\/about\/|app\/about\/|lib\/systemPrompt\./, /^(about-|pages-|page-edges|main-scroll|no-stats-hash|scroll-consistency|dialogs-close-and-captions|focus-ring-keyboard-only|numbers-one-format|a11y-axe|cards-top-aligned|no-stub-ellipsis)/],
  [/components\/StickyBar\.tsx|lib\/amounts\./, /^(sticky-|table-bb-toggle|history-overtake-sound|a11y-axe|sound-switch-name)/],
  [/components\/(PokerTable|Player|TableFelt|WinningsPanel|UsageIndicator|ReasoningPanel|StickyBar|StatsTable|HeadToHead|CumulativeChart|About)\.tsx|lib\/boxes\./, /^skeleton-/],
  [/lib\/boxes\./, /^status-boxes-remembered$/], // useRememberedBox
  [/components\/(UsageIndicator|WinningsPanel)\.tsx|hooks\//, /^(usage-card-one-line|donate-apparent|watching-counts-me)$/],
  [/components\/(TypewriterText|ReasoningPanel)\.tsx|hooks\//, /^(reconnect-unseen|stats-while-typing|clock-after-load|clock-stops-at-move|countdown-follows-deal)$/],
  // TableFelt draws "Next hand in Ns" and PokerTable passes its deal time: only clock-after-load reads that figure.
  [/components\/(TableFelt|PokerTable)\.tsx/, /^(clock-after-load|countdown-follows-deal)$/],
  [/components\/TableMotion\.tsx/, /^table-shuffle-resume$/],
  [/components\/(TablesOverview|PokerTable|Fit|StackGlyph)\.tsx|hooks\/|lib\/(tableSwitches|overviewMachine|stream|amounts|chips|tableSet|shells|tableGrid)\./, /^(tables-|no-scrollbar-flicker$|desk-zoom-keeps-table$|pills-clear-at-zoom$)/],
  [/components\/(Section|TableNav)\.tsx/, /^buttons-one-size$/],
  // The desktop's picture (lib/layout's fitPicture, globals.css's --k): every screen at every zoom.
  [/components\/(Section|TableNav|StatsSections|StickyBar|ReplayBar|ModelDrawer|About)\.tsx|components\/about\/|app\/(about\/|globals\.css|layout\.tsx)|lib\/layout\./, /^(zoom-controls-scale|zoom-scrollbar-size|desk-zoom-keeps-(stats|about|table))$/],
  // Every page's text (app/page.tsx and StatsScreens.tsx are named by no row: an edit to either runs every check).
  [/components\/(?!StatsScreens\.)|app\/(?!page\.tsx)|lib\/type\./, /^type-scale$/],
  [/components\/CumulativeChart\.tsx/, /^no-scrollbar-flicker$/],
  [/components\/CumulativeChart\.tsx/, /^zoom-tolerable$/],
  [/(^|\/)AGENTS\.md$/, /(?!)/], // the file next dev writes: no check covers it
];
function changedChecks() { // a Set of ids, or null for every check
  const git = c => execSync(c, { cwd: new URL('../..', import.meta.url), encoding: 'utf8' }).split('\n').filter(Boolean);
  const ref = process.env.BASE_REF || 'origin/main', me = 'web/scripts/checks.mjs';
  const files = new Set(git(`git diff --name-only ${ref}...HEAD; git diff --name-only HEAD; git ls-files --others --exclude-standard --full-name`).filter(f => f.startsWith('web/')));
  const src = SRC, all = IDS, ids = new Set();
  for (const f of files) {
    if (f === me) {
      // Each changed line of this script belongs to the check whose block holds it, or to all of them.
      const lines = git(`git diff -U0 $(git merge-base ${ref} HEAD) -- ${me}`).flatMap(l => { const m = l.match(/^@@ .* \+(\d+)(?:,(\d+))? @@/); return m ? Array.from({ length: Math.max(1, +(m[2] ?? 1)) }, (_, i) => +m[1] + i - 1) : []; });
      for (const n of lines) {
        let i = n; while (i >= 0 && !CHECK.test(src[i]) && !(i < n && END.test(src[i]))) i--;
        // A one-line check above the changed line ends its own block there: the line is outside every check's block.
        const id = i >= 0 && !(i < n && ONE_LINE.test(src[i])) && src[i].match(CHECK)?.[1];
        if (!id) return null;
        ids.add(id);
      }
      continue;
    }
    const rules = COVERS.filter(([file]) => file.test(f));
    if (!rules.length) return null;
    for (const [, id] of rules) all.filter(x => id.test(x)).forEach(x => ids.add(x));
  }
  return ids;
}
if (process.argv.includes('--changed')) {
  const ids = changedChecks();
  if (ids && !ids.size) { console.log('--changed: no UI check covers the changed files'); process.exit(0); }
  if (ids) ids.forEach(id => ONLY.add(id));
  console.log(`--changed: ${ids ? [...ids].join(', ') : 'every check'}`);
}

const unknown = [...ONLY].filter(id => !IDS.includes(id));
if (unknown.length) { console.error(`unknown check id: ${unknown.join(', ')}`); process.exit(2); }

const goto = (pg, id) => pg.evaluate(id => { const el = document.getElementById(id); window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY, behavior: 'instant' }); }, id);
const clickText = (pg, t) => pg.evaluate(t => { const b = [...document.querySelectorAll('button')].find(e => e.textContent.trim() === t && e.getBoundingClientRect().width > 0); if (b) b.click(); return !!b; }, t);
// A button whose text starts with `t` (a label that carries a short form for narrow screens, e.g. "Back to overviewOverview").
const clickPrefix = (pg, t) => pg.evaluate(t => { const b = [...document.querySelectorAll('button, a')].find(e => e.textContent.trim().startsWith(t) && e.getBoundingClientRect().width > 0); if (b) b.click(); return !!b; }, t);
const clickCenter = async (pg, sel) => { const r = await pg.evaluate(s => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; }, sel); if (!r) throw new Error(`no ${sel}`); await pg.mouse.click(r[0], r[1]); };
// The biggest visible chart svg on screen: the Trends plot's, inside its [data-plot] box (the line labels' logos are far
// under 300px). Not "an svg with over 3 paths": while a replay shows one or two lines (a lineup whose models joined late), that found no chart and the tile/card checks threw.
const chartBox = pg => pg.evaluate(() => {
  const s = [...document.querySelectorAll('[data-plot] svg')].map(e => ({ e, r: e.getBoundingClientRect() }))
    .filter(({ r }) => r.width > 300 && r.bottom > 0 && r.top < innerHeight)
    .sort((a, b) => b.r.width * b.r.height - a.r.width * a.r.height)[0];
  return s && { w: s.r.width, h: s.r.height, x: s.r.left, y: s.r.top };
});
const hands = pg => pg.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-sync-hand]')]
  // A hook may sit on a display:contents wrapper (no box of its own): judge it by its panel's box.
  .filter(e => (e.closest('[id]') || e).getBoundingClientRect().width > 0)
  .map(e => [e.closest('[id]')?.id || 'x', { hand: +e.dataset.syncHand, step: +(e.dataset.syncStep || 0) }])));
const replayHand = async pg => {
  const h = await pg.evaluate(() => {
    const hook = [...document.querySelectorAll('[data-sync-hand]')].find(e => e.querySelector('svg') && e.getBoundingClientRect().width > 0);
    if (hook) return +hook.dataset.syncHand;
    const t = [...document.querySelectorAll('span')].find(e => /^Hand \d/.test(e.textContent) && / of /.test(e.textContent));
    return t ? +t.textContent.match(/\d[\d,]*/)[0].replace(/,/g, '') : null;
  });
  return h;
};

// The stats cards have their data (a loaded machine can take far longer than a fixed wait). The stats mount only once
// their screens come within a quarter of a window of it (StatsScreens: at once on a desktop, whose table screen is one
// window tall), so this scrolls down as a viewer would until they are that near, never into view (Trends' replay starts
// when it is first seen), and back to where the page was once they have mounted.
const waitStats = async p => {
  try {
    const y = await p.evaluate(() => scrollY);
    await p.waitForFunction(() => document.getElementById('stats'), { timeout: 90000 });
    await p.evaluate(() => { const s = document.getElementById('stats'); window.scrollTo({ top: Math.max(scrollY, s.getBoundingClientRect().top + scrollY - 1.2 * innerHeight), behavior: 'instant' }); });
    // A phone's page snaps (mandatory) and its table screen is taller than a window: the scroll above snapped back to the
    // table, the stats never mounted, and every phone page waited out both 90 s timeouts here (zoom-tolerable ran past
    // 400 s). A viewer's first gesture mounts them too (StatsScreens' useStatsMount): a wheel that moves nothing.
    if (!(await p.waitForFunction(() => document.getElementById('race-panel'), { timeout: 3000 }).then(() => true, () => false))) await p.mouse.wheel({ deltaY: 0 });
    await p.waitForFunction(() => document.getElementById('race-panel'), { timeout: 90000 });
    await p.evaluate(y => { if (scrollY !== y) window.scrollTo({ top: y, behavior: 'instant' }); }, y);
  } catch {}
  await p.waitForFunction(() => document.querySelector('#pairwise-card td[data-cell]') && document.querySelector('#stats-panel tbody tr') && document.querySelector('#race-panel svg'), { timeout: 90000 }).catch(() => {});
};
// A fresh page at a window size, on the screen `id` once the stats have loaded.
// `hold`: its stream scripted (scriptStream), so a check can hold it (__stream.scripted) while it films.
const pageAt = async (w, h, id = 'stats', ctx = lane.getStore() ?? browser, hold = false) => {
  const p = watchStream(await ctx.newPage()); await p.setViewport({ width: w, height: h });
  if (hold) await scriptStream(p);
  await p.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await waitStats(p);
  await sleep(3000); await goto(p, id); await sleep(2000);
  return p;
};
// One page per window size for the checks that only read it (each scrolls to its screen): a fresh page costs a load
// and 5 s of settling. Checks that click, page, replay or navigate keep a fresh page of their own.
// A parked page is a background tab behind a blank one (no frames, its timers throttled), so it takes little CPU from the
// check that is running; the page asked for is brought to the front again, where it draws (a page frozen through CDP came
// back hidden and drew nothing: its observers and scroll-driven state stood still at the screen it was left on). Shared
// pages live in a context of their own: a page left open in the main page's window would leave the main page a background
// tab, with no frames.
const shared = () => ((lane.getStore() ?? browser).__shared ??= new Map());
const sharedAt = async (w, h, id = 'stats') => {
  const p = shared().get(`${w}x${h}`), owner = lane.getStore() ?? browser;
  if (!p) {
    const ctx = owner === browser ? (browser.__sharedCtx ??= await browser.createBrowserContext()) : owner;
    const q = await pageAt(w, h, id, ctx);
    shared().__park ??= await ctx.newPage(); shared().set(`${w}x${h}`, q); await q.bringToFront(); return q;
  }
  await p.bringToFront();
  // A resumed page reconnects for a moment; measure once its connection bar is gone (--bar-h back to a phone's tab bar, or 0).
  await p.waitForFunction(() => { const s = getComputedStyle(document.querySelector('[data-page]')); return s.getPropertyValue('--bar-h').trim() === s.getPropertyValue('--tab-h').trim(); }, { polling: 250, timeout: 15000 }).catch(() => {});
  await goto(p, id); await sleep(2000);
  return p;
};
const parkShared = () => shared().__park?.bringToFront().catch(() => {});
// The table's game stream, scripted (test-only). Before the page's scripts run, EventSource is wrapped: the engine's
// messages reach the page until a check takes over, then only the messages the check plays, built from the engine's
// last state (a game_state or a snapshot's) and sent to its table. So a check can put bets out, end a hand and deal the
// next on cue, whatever the shared table is doing (it may be closed or at its daily call cap). Each of window.__stream's
// plays returns when it was fed (performance.now()).
// The engine runs several tables: the one followed is the one the page draws (the URL's ?t=, else the 5/10 one, else the
// first: useGameState), so a check's messages land on the table on screen.
const scriptStream = p => p.evaluateOnNewDocument(() => {
  const by = {}, drawn = () => new URLSearchParams(location.search).get('t') ?? Object.keys(by).find(k => by[k].stakes?.smallBlind === 5 && by[k].stakes.bigBlind === 10) ?? Object.keys(by)[0] ?? null;
  const Real = window.EventSource, s = window.__stream = { get last() { return by[drawn()] ?? null; }, set last(v) { by[drawn()] = v; }, get table() { return drawn(); }, keys: () => Object.keys(by), by, scripted: false, feed: null };
  window.EventSource = class extends Real {
    set onmessage(fn) {
      s.feed = m => fn(new MessageEvent('message', { data: JSON.stringify({ table: s.table, ...m }) }));
      super.onmessage = e => {
        if (s.scripted) return;
        try {
          const m = JSON.parse(e.data);
          if (m.type === 'game_state') by[m.table] = m.payload;
          if (m.type === 'snapshot') for (const [id, t] of Object.entries(m.payload.tables)) by[id] = t.state;
        } catch {}
        fn(e);
      };
    }
    get onmessage() { return super.onmessage; }
  };
  const play = (...msgs) => {
    s.scripted = true;
    for (const m of msgs) { if (m.type === 'game_state') s.last = m.payload; s.feed(m); }
    return performance.now();
  };
  const open = { type: 'table_notice', payload: { kind: '', message: '' } };
  // Bets out: 5, 10 and a raise to 35 in front of seats 1-3, the raise also in the reasoning panel ("35" in its words).
  s.bets = () => {
    const l = s.last, raiser = l.players[3].name, bet = [0, 5, 10, 35];
    return play(open, { type: 'game_state', payload: { ...l, street: 'preflop', pot: 50, currentBet: 35, winners: undefined, nextHandInMs: undefined,
      players: l.players.map((q, i) => ({ ...q, status: 'active', currentBet: bet[i] ?? 0, acted: i === 3, lastAction: i === 3 ? 'RAISE' : '', lastAmount: i === 3 ? 35 : 0 })) } },
    { type: 'llm_thinking', payload: { playerIdx: 3, playerName: raiser, budgetMs: 45000, elapsedMs: 0 } },
    { type: 'llm_action', payload: { playerIdx: 3, playerName: raiser, action: 'RAISE', amount: 35, reason: 'Raising to 35 with a strong hand.' } });
  };
  // The hand ends: seat 0 takes the pot at showdown, and the next hand is due in `ms`.
  s.end = ms => {
    const l = s.last;
    return play(open, { type: 'game_state', payload: { ...l, street: 'complete', nextHandInMs: ms, currentPlayerIdx: -1, communityCards: ['Kh', '7d', '2c', '9s', 'Ks'],
      players: l.players.map((q, i) => ({ ...q, currentBet: 0, stack: i === 0 ? q.stack + l.pot : q.stack })),
      winners: [{ playerIdx: 0, amount: l.pot, handType: 'Pair', handDesc: 'Pair of Kings', eligiblePlayers: l.players.map((_, i) => i), potNumber: 1 }] } });
  };
  // The next hand: the button and the engine's position names move on a seat, two cards to every seat, the blinds posted.
  s.deal = () => {
    const l = s.last, n = l.players.length, btn = (l.players.findIndex(q => q.isButton) + 1) % n;
    const deck = [...'23456789TJQKA'].flatMap(r => [...'hdcs'].map(x => r + x));
    const blind = i => (i === (btn + 1) % n ? 5 : i === (btn + 2) % n ? 10 : 0);
    return play({ type: 'hand_start', payload: { handNumber: l.handNumber + 1 } }, { type: 'game_state', payload: { ...l, handNumber: l.handNumber + 1, street: 'preflop',
      pot: 15, currentBet: 10, communityCards: [], winners: undefined, nextHandInMs: undefined, currentPlayerIdx: (btn + 3) % n,
      players: l.players.map((q, i) => ({ ...q, isButton: i === btn, position: l.players[(i + n - 1) % n].position, holeCards: [deck[2 * i], deck[2 * i + 1]], status: 'active', acted: false, lastAction: '', lastAmount: 0, currentBet: blind(i), stack: q.stack - blind(i) })) } });
  };
});
// A page at a window size on the live table, its game stream scripted, once the engine's state is in.
const scriptedTable = async (w, h, reduced = false, query = '') => {
  const p = await newPage(); await p.setViewport({ width: w, height: h });
  if (reduced) await p.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await scriptStream(p);
  await p.goto(`${BASE}/${withQuery(query)}`, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await p.waitForFunction(() => window.__stream?.last?.players?.length && document.querySelector('[data-seat]'), { timeout: 120000 });
  await sleep(2000);
  return p;
};
const rect = (p, sel) => p.evaluate(s => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom, w: b.width, h: b.height }; }, sel);

const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--mute-audio'] });
// Never leave a headless Chrome behind: close it on a crash or Ctrl-C too.
const bail = async e => { if (e) console.error(e); try { await browser.close(); } catch {} try { await (await deskBrowser)?.close(); } catch {} await closeZoomBrowsers(); process.exit(1); };
process.on('uncaughtException', bail); process.on('unhandledRejection', bail); process.on('SIGINT', () => bail()); process.on('SIGTERM', () => bail());
// Desktop Chrome as the owner runs it (round 9): a fine pointer that hovers, and scrollbars that take room. Headless
// Chrome reports neither pointer nor hover (lib/layout's DESK then goes by the window's width alone, as a touch screen's
// does) and puppeteer hides scrollbars; this second browser has both, so a check can see the desktop layout at any width
// (browser zoom) and every scrollbar the page would show. Each page is a window of its own (its own context: a
// background tab gets no frames), closed with it. `bars15`: scrollbars forced to 15px (the site draws them 10px), from
// the document's first frame.
const FINE_ARGS = ['--blink-settings=primaryPointerType=4,primaryHoverType=2,availablePointerTypes=4,availableHoverTypes=2'];
let deskBrowser = null;
const BARS_15 = () => {
  const put = () => { if (!document.head) return false; const st = document.createElement('style'); st.textContent = '::-webkit-scrollbar{width:15px!important;height:15px!important}'; document.head.prepend(st); return true; };
  if (!put()) new MutationObserver((_, o) => { if (put()) o.disconnect(); }).observe(document, { childList: true, subtree: true });
};
const deskPage = async (w, h, { bars15 = false } = {}) => {
  deskBrowser ??= puppeteer.launch({ executablePath: CHROME, headless: 'new', ignoreDefaultArgs: ['--hide-scrollbars'], args: ['--mute-audio', ...FINE_ARGS] });
  const ctx = await (await deskBrowser).createBrowserContext(), p = watchStream(await ctx.newPage()), close = p.close.bind(p);
  p.close = async () => { await close().catch(() => {}); await ctx.close().catch(() => {}); };
  await p.setViewport({ width: w, height: h });
  if (bars15) await p.evaluateOnNewDocument(BARS_15);
  return p;
};
// Every box that shows a scrollbar, per frame (the root's from the window's room it leaves, the rest from a scroll
// container's box beyond its client box and borders), and the root's clientWidth, from the document's first frame.
// Each box by its identity: a frame where a box present in the frame before shows another set of bars is a change.
const BAR_REC = () => {
  let n = 0; const ids = new WeakMap(), id = e => (ids.has(e) || ids.set(e, ++n), ids.get(e));
  const name = e => {
    if (e === document.documentElement) return 'html';
    const own = e.id ? `#${e.id}` : `${e.tagName.toLowerCase()}${typeof e.className === 'string' && e.className ? '.' + e.className.trim().split(/\s+/).slice(0, 3).join('.') : ''}`;
    const up = e.parentElement?.closest('[id]');
    return `${up ? `#${up.id} > ` : ''}${own}`;
  };
  const sample = () => {
    const de = document.documentElement, out = new Map(), seen = new Set();
    const put = (e, v, h) => out.set(id(e), { name: name(e), bars: `${v ? 'v' : ''}${h ? 'h' : ''}` });
    if (de) { seen.add(id(de)); put(de, innerWidth - de.clientWidth > 0, innerHeight - de.clientHeight > 0); }
    for (const e of document.body ? document.body.querySelectorAll('*') : []) {
      const dw = e.offsetWidth - e.clientWidth, dh = e.offsetHeight - e.clientHeight;
      const cs = (dw > 0 || dh > 0) && (e.clientWidth || e.clientHeight) ? getComputedStyle(e) : null;
      if (!cs || !/(auto|scroll)/.test(cs.overflowX + cs.overflowY)) { if (e.offsetParent !== undefined) seen.add(id(e)); continue; }
      seen.add(id(e));
      put(e, dw - parseFloat(cs.borderLeftWidth) - parseFloat(cs.borderRightWidth) > 0.5, dh - parseFloat(cs.borderTopWidth) - parseFloat(cs.borderBottomWidth) > 0.5);
    }
    return { out, seen };
  };
  const R = window.__bars = { frames: 0, changes: [], cw: [], on: true, t0: performance.now() };
  let last = null;
  R.reset = () => { R.frames = 0; R.changes = []; R.cw = []; R.t0 = performance.now(); };
  const tick = () => {
    if (R.on && document.documentElement) {
      const now = sample(), cw = document.documentElement.clientWidth, t = Math.round(performance.now() - R.t0);
      R.frames++;
      if (!R.cw.length || R.cw.at(-1).cw !== cw) R.cw.push({ t, cw });
      if (last) {
        // A box in both frames whose bars changed; a box that mounts or unmounts takes its bars with it.
        for (const [k, v] of now.out) { const was = last.out.get(k); if (last.seen.has(k) && (was?.bars ?? '') !== v.bars) R.changes.push(`${v.name}: ${was?.bars || 'none'} → ${v.bars || 'none'} at ${t} ms`); }
        for (const [k, v] of last.out) if (!now.out.has(k) && now.seen.has(k) && v.bars) R.changes.push(`${v.name}: ${v.bars} → none at ${t} ms`);
      }
      last = now;
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
};
const barsSince = p => p.evaluate(() => { const R = window.__bars, o = { frames: R.frames, changes: R.changes.slice(), cw: R.cw.slice() }; R.reset(); return o; });

const pg = await newPage();
main(async () => {
  await pg.setViewport({ width: 1440, height: 900 });
  await pg.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 });
  // A loaded machine can take longer than a fixed wait to deal the table: wait for it, then settle.
  await pg.waitForFunction(() => document.querySelector('td.w-\\[200px\\]'), { timeout: 60000 }).catch(() => {});
  await sleep(5000);
});

// --- Table screen (locked) ---
main(() => check('seat-size', 'Seat cells stay 200x128', async () => {
  // offsetWidth/offsetHeight: the unscaled CSS size (the stage's fit-to-screen zoom is uniform on top).
  const r = await pg.evaluate(() => { const b = document.querySelector('td.w-\\[200px\\]'); return [b.offsetWidth, b.offsetHeight]; });
  return { pass: Math.abs(r[0] - 200) <= 1 && Math.abs(r[1] - 128) <= 2, detail: r.join('x') };
}));
main(() => check('table-width', 'The table stays 1000px wide', async () => {
  const w = await pg.evaluate(() => document.querySelector('table').offsetWidth);
  return { pass: Math.abs(w - 1000) <= 1, detail: `${w}px` };
}));
main(() => check('no-currency', 'No ¤ sign anywhere on the table screen', async () => {
  const n = await pg.evaluate(() => (document.body.innerText.match(/¤/g) || []).length);
  return { pass: n === 0, detail: `${n} found` };
}));

// --- Table screen fit-to-screen and browser zoom (industry practice: respect browser zoom, reflow
// or scroll, never clip; a fixed-proportion canvas fits the window between a floor and a cap) ---
const FIT_FLOOR = 0.75, FIT_CAP = 1.25;
// [width, height, devicePixelRatio]: browser zoom N% of W x H is a W/N x H/N viewport at ratio N.
// The zooms between the desktop's floor and the phone layout (1440x900 at 125%, 150% and 175%; 1280x720 at 125%) and a
// phone held sideways (844x390) are here too: the audit found 175% cutting off Profits & Losses and 844x390 drawing the
// desktop page shrunk to unreadable; each now has to fit with no sideways scroll, or be the phone layout at 1.
const FIT_SIZES = [[1280, 720, 1], [1440, 900, 1], [1728, 1117, 1], [2560, 1440, 1], [720, 450, 2], [864, 558, 2], [1152, 720, 1.25], [960, 600, 1.5], [823, 514, 1.75], [1024, 576, 1.25], [992, 700, 1], [844, 390, 1]];
group(async () => {
  const fits = [];
  for (const [w, h, d] of FIT_SIZES) {
    if (!want('table-fit') && !want('table-reachable') && !want('table-no-hscroll')) break;
    const p2 = await newPage(); await p2.setViewport({ width: w, height: h, deviceScaleFactor: d });
    await p2.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 });
    // Wait for the live, hydrated table: the grid with its fitted zoom, or on phones the seat list
    // (its Hand # in the status row). A dev server on a loaded machine can take a minute or more.
    const loaded = await p2.waitForFunction(q => (document.querySelector('table') && document.querySelector('.stage-zoom')?.style.zoom) || (matchMedia(q).matches && /Hand #\d/.test(document.body.innerText)), { timeout: 150000 }, PHONE_Q).then(() => true, () => false);
    await sleep(2500);
    const m = await p2.evaluate(q => {
      const sec = document.querySelector('section[data-screen]'), stage = document.querySelector('.stage-zoom');
      const sr = sec.getBoundingClientRect(), sy = scrollY;
      const docH = document.documentElement.scrollHeight;
      // A clipped screen (overflow hidden/clip) reaches only its own width; a scrolling one, its scroll width.
      const reachW = ['auto', 'scroll'].includes(getComputedStyle(sec).overflowX) ? sec.scrollWidth : sec.clientWidth;
      // The pieces of the screen: header rows, the stage's boxes, the Stats button.
      const els = [...sec.children, ...stage.querySelectorAll('table, #table > *, .stage-zoom > *')].filter(e => e.getBoundingClientRect().width > 0);
      const bad = [];
      for (const e of els) {
        const r = e.getBoundingClientRect();
        const name = e.id || e.tagName.toLowerCase() + (e.className && typeof e.className === 'string' ? '.' + e.className.split(' ')[0] : '');
        // Reachable: inside the screen's scroll width sideways, inside the page's scroll height downwards.
        if (r.left < sr.left - 1 || r.right > sr.left + reachW + 1) bad.push(`${name} x ${Math.round(r.left)}..${Math.round(r.right)}`);
        if (r.top + sy < -1 || r.bottom + sy > docH + 1) bad.push(`${name} y ${Math.round(r.top + sy)}..${Math.round(r.bottom + sy)}`);
      }
      const zoom = parseFloat(getComputedStyle(stage).zoom) || 1;
      return { zoom, phone: matchMedia(q).matches, bad, pageScroll: document.documentElement.scrollWidth - innerWidth, screenScroll: sec.scrollWidth - sec.clientWidth,
        tallBy: Math.round(sec.getBoundingClientRect().height - document.documentElement.clientHeight), slackW: (sec.clientWidth - stage.getBoundingClientRect().width) / sec.clientWidth,
        slackH: (document.documentElement.clientHeight - (sec.lastElementChild.getBoundingClientRect().bottom + parseFloat(getComputedStyle(sec).paddingBottom))) / document.documentElement.clientHeight };
    }, PHONE_Q);
    await p2.close();
    fits.push({ size: `${w}x${h}${d > 1 ? `@${d}x` : ''}`, ...m, loaded });
  }
  await check('table-fit', `The table screen takes one uniform scale in [${FIT_FLOOR}, ${FIT_CAP}], fitting the window (phones: list layout at 1)`, async () => {
    const bad = [];
    for (const f of fits) {
      if (!f.loaded) { bad.push(`${f.size}: the table never loaded`); continue; }
      if (f.phone) { if (f.zoom !== 1) bad.push(`${f.size}: phone layout at ${f.zoom}`); continue; }
      if (f.zoom < FIT_FLOOR - 1e-3 || f.zoom > FIT_CAP + 1e-3) bad.push(`${f.size}: scale ${f.zoom}`);
      const floor = f.zoom <= FIT_FLOOR + 1e-3, cap = f.zoom >= FIT_CAP - 1e-3;
      // Above the floor the whole screen fits the window; between floor and cap one side is tight (it is the largest that fits).
      if (!floor && f.tallBy > 1) bad.push(`${f.size}: screen ${f.tallBy}px taller than the window at ${f.zoom}`);
      if (!floor && !cap && Math.min(f.slackW, f.slackH) > 0.02) bad.push(`${f.size}: ${f.zoom} leaves ${(Math.min(f.slackW, f.slackH) * 100).toFixed(1)}% spare`);
    }
    return { pass: fits.length > 0 && !bad.length, detail: bad.length ? bad.join(' | ') : fits.map(f => `${f.size} ${f.phone ? 'list' : f.zoom}`).join(', ') };
  });
  await check('table-reachable', 'Nothing on the table screen is clipped or off-screen-unreachable at any size or browser zoom', async () => {
    const bad = fits.filter(f => f.bad.length).map(f => `${f.size}: ${f.bad.slice(0, 3).join(', ')}`);
    return { pass: fits.length > 0 && !bad.length, detail: bad.length ? bad.join(' | ') : `${fits.length} sizes, all reachable` };
  });
  await check('table-no-hscroll', 'No sideways scroll on the page; the table screen scrolls sideways only at the floor', async () => {
    const bad = fits.filter(f => f.pageScroll > 0 || (f.screenScroll > 0 && (f.phone || f.zoom > FIT_FLOOR + 1e-3))).map(f => `${f.size}: page +${f.pageScroll}px, screen +${f.screenScroll}px at ${f.zoom}`);
    return { pass: fits.length > 0 && !bad.length, detail: bad.length ? bad.join(' | ') : fits.map(f => `${f.size}${f.screenScroll > 0 ? ' (scrolls at floor)' : ''}`).join(', ') };
  });
});

// The felt's edge bets line up with the desktop ring of seats; a phone draws each bet between its seat and the pot, on the
// oval (owner 2026-11-14). The old phone layouts (the grid, the ring, ?m=1) are gone, by the owner's new phone design.
group(() => check('phone-felt-no-bets', 'With bets out, the felt draws them at 1440x900 and on the phone oval at 390x844', async () => {
  const bad = [], seen = [];
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    const p = await scriptedTable(w, h);
    await p.evaluate(() => window.__stream.bets()); await sleep(1000);
    const r = await p.evaluate(() => { const all = [...document.querySelectorAll('[data-bet]')]; return { all: all.length, shown: all.filter(e => { const b = e.getBoundingClientRect(); return b.width > 0 || b.height > 0; }).length }; });
    seen.push(`${w}x${h}: ${r.shown} of ${r.all} bets drawn`);
    if (!r.all) bad.push(`${w}x${h}: no bets in the page`);
    else if (r.shown < 3) bad.push(`${w}x${h}: ${r.shown} of ${r.all} bets drawn on the felt`);
    await p.close();
  }
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : seen.join(' | ') };
}));

// Owner 2026-11-14, rejecting the phone grid and ring: "get rid of the grids and squares and just do logos with positions
// and stack sizes and cards then pot in the middle but nothing else ... based on industry standard uxui practices", then
// "make sure the UX/UI is all good". The phone design (mobile poker rooms, the iOS and Android guidelines): a tall oval,
// nine round logos on its rim, each with its position chip, stack and label; the shot clock a ring round the acting logo;
// a caption under the table; a bottom tab bar (Table, Stats, About). Scripted: bets out on seats 1-3, a full board, seat 4
// on the clock.
group(() => check('phone-table-oval', 'At 390x844 and 375x667 the table and its caption fit one screen between the top bar and the tab bar; nine logos sit on the oval\'s rim, none over another, the board or the pot; every position chip, stack and label is visible (painted on top), inside the window and not cut, and every position chip is one size; no text under 11px; the shot clock\'s ring is round the acting logo only; the top bar shows the hand and no pot; the tab bar is at the bottom with three targets at least 44px tall that switch to the table, the stats (Profits & Losses on top) and About; tapping a logo opens its stats popup (bb/100, hands, net, all-in EV) whose More stats goes to the Stats tab', async () => {
  const bad = [], seen = [];
  for (const [w, h] of [[390, 844], [375, 667]]) {
    const size = `${w}x${h}`, p = await scriptedTable(w, h);
    try {
      await p.evaluate(() => {
        window.__stream.bets(); const s = window.__stream;
        s.last = { ...s.last, communityCards: ['Kh', '7d', '2c', '9s', 'Ks'], currentPlayerIdx: 4 }; s.feed({ type: 'game_state', payload: s.last });
        s.feed({ type: 'llm_thinking', payload: { turn: 9, playerIdx: 4, playerName: s.last.players[4].name, budgetMs: 45000, elapsedMs: 0 } });
      });
      await sleep(2500); // the action's bubble has gone
      const r = await p.evaluate(() => {
        const vis = e => { const b = e?.getBoundingClientRect(); return !!b && b.width > 0 && b.height > 0; };
        const box = e => { const b = e.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom, w: b.width, h: b.height }; };
        const meet = (a, b) => Math.min(a.r, b.r) - Math.max(a.l, b.l) > 0.5 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 0.5;
        const oval = [...document.querySelectorAll('[data-oval]')].find(vis), caption = [...document.querySelectorAll('[data-caption]')].find(vis);
        const nav = document.querySelector('nav[aria-label=Sections]'), top = [...document.querySelectorAll('div.fixed.top-0')].find(vis);
        if (!oval || !caption || !vis(nav) || !top) return { missing: `${oval ? '' : 'table '}${caption ? '' : 'caption '}${vis(nav) ? '' : 'tab bar '}${top ? '' : 'top bar'}` };
        const out = [], felt = box(oval.querySelector('[data-felt-oval]'));
        const logos = [...oval.querySelectorAll('[data-seat] a[aria-label]')].filter(vis).map(e => ({ e, i: e.closest('[data-seat]').dataset.seat, b: box(e) }));
        const middle = [...oval.querySelectorAll('[data-felt-cards] [role=img], [aria-label^="Pot"]')].filter(vis).map(box);
        for (const s of logos) {
          const x = (s.b.l + s.b.r) / 2, y = (s.b.t + s.b.b) / 2, f = ((x - (felt.l + felt.r) / 2) / (felt.w / 2)) ** 2 + ((y - (felt.t + felt.b) / 2) / (felt.h / 2)) ** 2;
          if (Math.abs(f - 1) > 0.1) out.push(`logo ${s.i} off the rim (${f.toFixed(2)})`);
          for (const t of logos) if (t.i > s.i && meet(s.b, t.b)) out.push(`logos ${s.i} and ${t.i} overlap`);
          if (middle.some(m => meet(m, s.b))) out.push(`logo ${s.i} over the board or the pot`);
          if (s.b.w < 44 || s.b.h < 44) out.push(`logo ${s.i} is ${Math.round(s.b.w)}x${Math.round(s.b.h)}`);
          const seat = s.e.closest('[data-seat]');
          for (const [what, e] of [['position', seat.querySelector('[data-position]')], ['stack', seat.querySelector('[data-chips]')], ['label', seat.querySelector('[data-label]')]]) {
            if (!vis(e)) { out.push(`seat ${s.i} has no ${what}`); continue; }
            const b = box(e), hit = document.elementFromPoint((b.l + b.r) / 2, (b.t + b.b) / 2);
            if (!hit || !(e === hit || e.contains(hit))) out.push(`seat ${s.i}'s ${what} is covered`);
            if (b.l < 0 || b.r > innerWidth || b.t < 0 || b.b > innerHeight) out.push(`seat ${s.i}'s ${what} is outside the window`);
            if (e.scrollWidth > e.clientWidth + 1) out.push(`seat ${s.i}'s ${what} is cut`);
          }
        }
        // Text: every element with text of its own that shows (not under a layer at opacity 0, as a resting card's
        // corner index), at 11px at least.
        const shows = e => { for (let a = e; a; a = a.parentElement) if (+getComputedStyle(a).opacity === 0) return false; return true; };
        const small = [oval, caption, nav, top].flatMap(r => [...r.querySelectorAll('*')]).filter(e => vis(e) && shows(e) && [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 11);
        for (const e of small.slice(0, 3)) out.push(`"${e.textContent.trim().slice(0, 12)}" at ${getComputedStyle(e).fontSize}`);
        // Position chips: one fixed size whatever the name (owner 2026-11-15: "should not shorten or lengthen based on the text").
        const chipSizes = new Set(logos.map(s => s.e.closest('[data-seat]').querySelector('[data-position]')).filter(vis).map(e => `${e.getBoundingClientRect().width}x${e.getBoundingClientRect().height}`));
        if (chipSizes.size !== 1) out.push(`position chips in ${chipSizes.size} sizes (${[...chipSizes].join(', ')})`);
        // The top bar: the hand, not the pot (owner 2026-11-15: "there's no need to repeat the pot again").
        if (/\bPot\b/.test(top.textContent) || !/Hand #\d/.test(top.textContent)) out.push(`the top bar reads "${top.textContent.trim().slice(0, 40)}"`);
        const rings = [...document.querySelectorAll('[data-clock-ring]')].filter(vis).map(e => e.closest('[data-seat]').dataset.seat);
        const tabs = [...nav.querySelectorAll('button')].map(e => ({ t: e.textContent.trim(), h: e.getBoundingClientRect().height }));
        return { out, logos: logos.length, middle: middle.length, rings, tabs, oval: box(oval), caption: box(caption), nav: box(nav), top: box(top), H: innerHeight };
      });
      if (r.missing) { bad.push(`${size}: no ${r.missing}`); continue; }
      if (r.logos !== 9 || r.middle !== 6) bad.push(`${size}: ${r.logos} logos, ${r.middle} board cards and pot`);
      if (r.oval.t < r.top.b - 0.5 || r.caption.b > r.nav.t + 0.5) bad.push(`${size}: the table (${Math.round(r.oval.t)}..) and caption (..${Math.round(r.caption.b)}) do not fit between the bars (${Math.round(r.top.b)}, ${Math.round(r.nav.t)})`);
      if (Math.abs(r.nav.b - r.H) > 1) bad.push(`${size}: the tab bar ends at ${Math.round(r.nav.b)}, not the window's foot`);
      if (r.rings.join() !== '4') bad.push(`${size}: the clock's ring on seats [${r.rings}], want [4]`);
      if (r.tabs.map(t => t.t).join() !== 'Table,Stats,About' || r.tabs.some(t => t.h < 44)) bad.push(`${size}: tabs ${r.tabs.map(t => `${t.t} ${Math.round(t.h)}px`).join(', ')}`);
      if (r.out.length) bad.push(`${size}: ${r.out.slice(0, 6).join(', ')}${r.out.length > 6 ? ` and ${r.out.length - 6} more` : ''}`);
      // The tabs: each lands its part at the top, under the bar, and is the one marked current.
      const tab = async t => {
        await p.evaluate(t => [...document.querySelectorAll('nav[aria-label=Sections] button')].find(b => b.textContent.trim() === t).click(), t);
        await sleep(2000);
        return p.evaluate(() => {
          const at = s => { const e = document.querySelector(s); return e && Math.round(e.getBoundingClientRect().top); };
          return { current: document.querySelector('nav[aria-label=Sections] [aria-current=page]')?.textContent.trim(), oval: at('[data-oval]'), pnl: at('#phone-stats ol'), about: at('section[aria-label=About]') };
        });
      };
      const st = await tab('Stats'), ab = await tab('About'), ta = await tab('Table');
      if (st.current !== 'Stats' || !(st.pnl > 44 && st.pnl < r.H / 2)) bad.push(`${size}: Stats → ${st.current}, Profits & Losses at ${st.pnl}px`);
      if (ab.current !== 'About' || Math.abs(ab.about) > 1) bad.push(`${size}: About → ${ab.current}, About at ${ab.about}px`);
      if (ta.current !== 'Table' || Math.abs(ta.oval - r.oval.t) > 1) bad.push(`${size}: Table → ${ta.current}, the table at ${ta.oval}px`);
      // A logo opens its model's basic stats (owner 2026-11-15: "they should be able to see the basic stats: BB, 100 hands,
      // net, and all-in EV. For the more stats, they should be prompted to go to the stats page"): a popup named for the
      // model with those four, its text 11px at least and its buttons 44px tall; its More stats goes to the Stats tab.
      // The logo still links the model's drawer (#model=, the drawer's code kept) for a new tab.
      const logo = await p.evaluate(() => { const e = document.querySelector('[data-oval] [data-seat="2"] a[aria-label]'), b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2, name: e.getAttribute('aria-label'), href: e.getAttribute('href') }; });
      await p.mouse.click(logo.x, logo.y); await sleep(600);
      const pop = await p.evaluate(() => {
        const d = document.querySelector('[data-seat-stats][role=dialog]'), vis = e => { const b = e?.getBoundingClientRect(); return !!b && b.width > 0 && b.height > 0; };
        if (!vis(d)) return null;
        const b = d.getBoundingClientRect();
        return {
          title: d.querySelector('#seat-stats-title')?.textContent.trim(), facts: [...d.querySelectorAll('dt')].map(e => e.textContent.trim()),
          inside: b.left >= 0 && b.right <= innerWidth && b.top >= 0 && b.bottom <= innerHeight,
          small: [...d.querySelectorAll('*')].filter(e => vis(e) && [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 11).length,
          buttons: [...d.querySelectorAll('button')].map(e => ({ t: e.textContent.trim() || e.getAttribute('aria-label'), h: e.getBoundingClientRect().height })),
          drawer: !!document.querySelector('dialog[open]'),
        };
      });
      if (!pop) bad.push(`${size}: tapping ${logo.name}'s logo opened no stats popup`);
      else {
        if (pop.title !== logo.name) bad.push(`${size}: the popup for ${logo.name} is titled "${pop.title}"`);
        if (pop.facts.join() !== 'bb/100,Hands,Net,All-in EV bb/100') bad.push(`${size}: the popup shows ${pop.facts.join(', ') || 'no stats'}`);
        if (!pop.inside || pop.small) bad.push(`${size}: the popup ${pop.inside ? '' : 'leaves the window'}${pop.small ? ` has ${pop.small} texts under 11px` : ''}`);
        if (pop.buttons.some(x => x.h < 44) || !pop.buttons.some(x => x.t.startsWith('More stats'))) bad.push(`${size}: popup buttons ${pop.buttons.map(x => `${x.t} ${Math.round(x.h)}px`).join(', ')}`);
        if (pop.drawer) bad.push(`${size}: the drawer opened over the popup`);
        if (!/^#model=/.test(logo.href ?? '')) bad.push(`${size}: the logo no longer links the drawer (${logo.href})`);
        await p.evaluate(() => [...document.querySelectorAll('[data-seat-stats] button')].find(b => b.textContent.trim().startsWith('More stats')).click());
        await sleep(2000);
        const more = await p.evaluate(() => ({ open: !!document.querySelector('[data-seat-stats]'), current: document.querySelector('nav[aria-label=Sections] [aria-current=page]')?.textContent.trim(), pnl: Math.round(document.querySelector('#phone-stats ol')?.getBoundingClientRect().top) }));
        if (more.open || more.current !== 'Stats' || !(more.pnl > 44 && more.pnl < r.H / 2)) bad.push(`${size}: More stats → popup ${more.open ? 'still open' : 'closed'}, tab ${more.current}, Profits & Losses at ${more.pnl}px`);
      }
      seen.push(`${size}: table ${Math.round(r.oval.t)}-${Math.round(r.oval.b)}, caption to ${Math.round(r.caption.b)}, tab bar from ${Math.round(r.nav.t)}; 9 logos clear, ring on 4, tabs ${r.tabs.map(t => Math.round(t.h)).join('/')}px; ${logo.name} → popup (${pop?.facts.length} stats) → More stats → Stats`);
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.join(' | ') : seen.join(' | ') };
}));

// The phone table's seats (their logos and hole cards) and bets, as drawn.
const ovalParts = p => p.evaluate(() => {
  const box = e => { const b = e.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom, x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2 }; };
  const vis = e => e.getBoundingClientRect().width > 0;
  const oval = document.querySelector('[data-oval]');
  const seats = [...oval.querySelectorAll('[data-seat]')].map(s => ({ i: +s.dataset.seat, logo: box(s.querySelector('a[aria-label]')), cards: [...s.querySelectorAll('[data-hole] > *')].filter(vis).map(box) }));
  const bets = [...oval.querySelectorAll('[data-bet]')].filter(vis).map(e => ({ i: +e.dataset.bet, b: box(e) }));
  return { seats, bets };
});
// The phone table at 360, 375, 390 and 430 wide, with a bet at every seat and every card showing: face-down and face-up
// hole cards one size; between hands the deck 8px under the pot; each seat's action bubble clear of everything else.
group(async () => {
  const bad = [], seen = [];
  const SIZES = [[360, 640], [375, 667], [390, 844], [430, 932]];
  if (want('phone-table-places'))
  for (const [w, h] of SIZES) {
    const size = `${w}x${h}`, p = await scriptedTable(w, h);
    try {
      // As the live hand left them (face down but for the seats that have had their turn), then all face up: one size
      // whichever way up (the audit: face-down pairs drawn twice the face-up ones).
      const sizes = async () => p.evaluate(() => [...document.querySelectorAll('[data-oval] [data-hole] > *')].filter(e => e.getBoundingClientRect().width > 0).map(e => `${e.offsetWidth}x${e.offsetHeight}`));
      const down = await sizes();
      await p.evaluate(() => {
        const s = window.__stream, l = s.last;
        s.scripted = true; // the live table no longer overwrites the scripted one
        s.last = { ...l, street: 'river', communityCards: ['Kh', '7d', '2c', '9s', 'Ks'], currentPlayerIdx: -1,
          players: l.players.map((q, i) => ({ ...q, status: 'active', currentBet: 10 + 5 * i, acted: true, lastAction: 'CALL', lastAmount: 10 + 5 * i })) };
        s.feed({ type: 'game_state', payload: s.last });
      });
      await sleep(2500);
      const up = await sizes(), all = new Set([...down, ...up]);
      if (all.size !== 1) bad.push(`${size}: hole cards in ${all.size} sizes (${[...all].join(', ')})`);
      const out = [], r = await ovalParts(p);
      for (const s of r.seats) if (s.cards.length !== 2) out.push(`seat ${s.i} shows ${s.cards.length} cards`);
      if (r.bets.length !== 9) out.push(`${r.bets.length} of 9 bets drawn`);
      // Position chips: the name inside with 3px a side at least (the audit: UTG+1 squeezed into its chip).
      const chips = await p.evaluate(() => [...document.querySelectorAll('[data-oval] [data-position]')].map(e => { const r = document.createRange(); r.selectNodeContents(e); return { t: e.textContent, room: (e.clientWidth - r.getBoundingClientRect().width) / 2, over: e.scrollWidth > e.clientWidth }; }));
      for (const c of chips) if (c.over || c.room < 3) out.push(`chip ${c.t} has ${c.room.toFixed(1)}px a side`);
      // The bubble: each seat acts in turn and its action shows over it for a moment.
      // Each seat acts, all nine; a turn the page missed (a busy machine) is played once more under a new number.
      for (let k = 0; k < 18; k++) {
        const i = k % 9, missed = out.indexOf(`no bubble over seat ${i}`);
        if (k >= 9 && missed < 0) continue;
        if (k >= 9) out.splice(missed, 1);
        await p.evaluate(([i, k]) => {
          const s = window.__stream, name = s.last.players[i].name, turn = 100 + 10 * k + i;
          s.feed({ type: 'llm_thinking', payload: { turn, playerIdx: i, playerName: name, budgetMs: 45000, elapsedMs: 0 } });
          s.feed({ type: 'llm_action', payload: { turn, playerIdx: i, playerName: name, action: 'RAISE', amount: 632, reason: 'Raise.' } });
        }, [i, k]);
        // The table applies the action (the next state), which is when the bubble shows.
        await sleep(1200);
        await p.evaluate(i => { const s = window.__stream; s.last = { ...s.last, players: s.last.players.map((q, j) => (j === i ? { ...q, acted: true, lastAction: 'RAISE', lastAmount: 632 } : q)) }; s.feed({ type: 'game_state', payload: s.last }); }, i);
        await p.waitForFunction(() => document.querySelector('[data-oval] [data-bubble]'), { timeout: 8000 }).catch(() => {});
        await sleep(300);
        const hit = await p.evaluate(() => {
          const b = document.querySelector('[data-oval] [data-bubble]'); if (!b) return null;
          const seat = b.closest('[data-seat]'), r = b.getBoundingClientRect(), meet = e => { const o = e?.getBoundingClientRect(); return !!o && o.width > 0 && Math.min(r.right, o.right) - Math.max(r.left, o.left) > 0.5 && Math.min(r.bottom, o.bottom) - Math.max(r.top, o.top) > 0.5; };
          // The page's bars (the top seat's bubble sits over the table's top, under the top bar on a short window).
          const top = [...document.querySelectorAll('div.fixed.top-0')].find(e => e.getBoundingClientRect().width > 0), nav = document.querySelector('nav[aria-label=Sections]');
          // Every other seat's logo, label, stack and cards too.
          const kind = e => e.dataset.label !== undefined ? 'label' : e.dataset.position !== undefined ? 'chip' : e.dataset.chips !== undefined ? 'stack' : e.tagName === 'A' ? 'logo' : 'cards';
          const others = [...document.querySelectorAll('[data-oval] [data-seat]')].filter(e => e !== seat && e.getBoundingClientRect().width > 0)
            .flatMap(o => [...o.querySelectorAll('[data-hole] > *, a[aria-label], [data-label], [data-chips]')].filter(meet).map(e => `seat ${o.dataset.seat}'s ${kind(e)}`))
            // The pot and the board's cards.
            .concat([...document.querySelectorAll('[data-oval] [data-felt-cards] [role=img], [data-oval] [data-pot]')].filter(meet).map(e => (e.matches('[data-pot]') ? 'the pot' : 'a board card')))
            // Every bet, the acting seat's own too.
            .concat([...document.querySelectorAll('[data-oval] [data-bet]')].filter(e => e.getBoundingClientRect().width > 0 && meet(e)).map(e => (e.dataset.bet === seat.dataset.seat ? 'its own bet' : `seat ${e.dataset.bet}'s bet`)));
          return { seat: seat.dataset.seat, bars: [meet(top) && 'top bar', meet(nav) && 'tab bar'].filter(Boolean), others,
            on: [...seat.querySelectorAll('[data-hole] > *, a[aria-label], [data-position], [data-chips]:not([data-label])')].filter(meet).map(kind) };
        });
        if (hit?.on.length) out.push(`seat ${hit.seat}'s bubble over its ${[...new Set(hit.on)].join(', ')}`);
        if (hit?.others.length) out.push(`seat ${hit.seat}'s bubble over ${[...new Set(hit.others)].join(', ')}`);
        if (hit?.bars.length) out.push(`seat ${hit.seat}'s bubble under the ${hit.bars.join(' and ')}`);
        // The bubble is over the seat that acted (a mix-up of seat and spot would pass unseen otherwise).
        if (hit && hit.seat !== String(i)) out.push(`seat ${i}'s action shown over seat ${hit.seat}`);
        if (!hit) out.push(`no bubble over seat ${i}`);
        await p.waitForFunction(() => !document.querySelector('[data-oval] [data-bubble]'), { timeout: 5000 }).catch(() => {});
      }
      // Between hands: the deck over the pot, 8px clear.
      await p.evaluate(() => window.__stream.end(6000));
      await p.waitForFunction(() => [...document.querySelectorAll('[data-oval] [data-deck]')].some(e => e.getBoundingClientRect().width > 0), { timeout: 9000 }).catch(() => {}); await sleep(300);
      const dk = await p.evaluate(() => { const d = [...document.querySelectorAll('[data-oval] [data-deck]')].find(e => e.getBoundingClientRect().width > 0), q = document.querySelector('[data-oval] [data-pot]'); if (!d || !q) return null; const a = d.getBoundingClientRect(), b = q.getBoundingClientRect(); return { gap: Math.max(b.top - a.bottom, a.top - b.bottom), apart: a.right < b.left || a.left > b.right }; });
      if (!dk) out.push('no deck between hands');
      else if (!dk.apart && dk.gap < 8) out.push(`the deck ${dk.gap.toFixed(1)}px from the pot`);
      if (out.length) bad.push(`${size}: ${[...new Set(out)].slice(0, 6).join(', ')}${out.length > 6 ? ` and ${out.length - 6} more` : ''}`);
      else seen.push(`${size}: ${r.seats.length} seats, ${r.bets.length} bets in place${dk ? `, deck ${dk.gap.toFixed(0)}px from the pot` : ''}`);
    } finally { await p.close(); }
  }
  await check('phone-table-places', 'At 360x640, 375x667, 390x844 and 430x932, with a bet in front of every seat and all cards showing: all hole cards one size face down or up, every seat\'s bet drawn, every position chip holding its name with 3px a side, between hands the deck at least 8px under the pot, an action\'s bubble (each of the nine seats acting) over the seat that acted and never over its seat\'s cards, logo, chip or stack, any bet (its own too), any other seat\'s logo, label, stack or cards, the pot or a board card, or under the top or tab bar', async () => ({ pass: !bad.length && seen.length === SIZES.length, detail: bad.length ? bad.join(' | ') : seen.join(' | ') }));
});
// Crossing lib/layout's switch (a tablet rotated, a window resized across it, a zoom) mid-hand and between hands (the
// review, 2026-11-16): the other layout's table mounts showing the hand as it stands. No hole card fades out or shows its
// back again once face up, no second riffle or shuffle sound, and a seat's stats popup open before the switch does not
// come back after it. Scripted at 1100x900 (the desktop table) and 900x900 (the phone table).
group(() => check('table-switch-midhand', 'Resizing 1100x900 to 900x900 and back on the flop while the hole cards are out (all face up) and again while the deck riffles: no hole card fades out or loses its face, the felt\'s pot and board show as they stand (no fade from nothing), no second riffle or shuffle sound, and a seat popup opened on the phone table does not come back after a round trip', async () => {
  const bad = [], notes = [];
  const p = await newPage(); await p.setViewport({ width: 1100, height: 900 });
  try {
    await p.evaluateOnNewDocument(() => {
      window.__snd = 0;
      for (const N of [AudioScheduledSourceNode.prototype, AudioBufferSourceNode.prototype].filter(n => Object.hasOwn(n, 'start'))) {
        const start = N.start;
        N.start = function () { window.__snd++; return start.apply(this, arguments); };
      }
      try { localStorage.setItem('nollmit:sound', 'on'); } catch {}
    });
    await scriptStream(p);
    await p.goto(`${BASE}/`, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await p.waitForFunction(() => window.__stream?.last?.players?.length && document.querySelector('[data-seat]'), { timeout: 120000 });
    await sleep(2000);
    await p.mouse.click(4, 4); await sleep(300); // the first trusted click unlocks audio
    // A hand dealt while watching (not the first one seen): its cards face up.
    await p.evaluate(() => window.__stream.deal()); await sleep(4000);
    // On the flop (the review, table-fixes #5): the felt holds a pot and a board for the switch to show as they stand.
    await p.evaluate(() => { const s = window.__stream; s.last = { ...s.last, street: 'flop', communityCards: ['Kh', '7d', '2c'] }; s.feed({ type: 'game_state', payload: s.last }); });
    await sleep(3500);
    // Every frame: each visible hole card's opacity (with its seat's and the table's) and whether its back shows.
    const sample = () => p.evaluate(() => {
      const f = window.__frames = [];
      const look = () => {
        const cards = [...document.querySelectorAll('[data-seat] [data-hole] > *')].filter(e => e.getBoundingClientRect().width > 0).map(e => {
          let o = 1; for (let a = e; a; a = a.parentElement) o *= +getComputedStyle(a).opacity;
          // Its face does not show: no card's name ("Ace of hearts"), or a back (.card-back) over it.
          const back = !/ of /.test(e.querySelector('[role=img]')?.getAttribute('aria-label') ?? '') || !!e.querySelector('.card-back');
          return { k: `${e.closest('[data-seat]').dataset.seat}:${[...e.parentElement.children].indexOf(e)}`, o, back };
        });
        const deck = [...document.querySelectorAll('[data-deck]')].find(e => e.getBoundingClientRect().width > 0);
        const spread = deck ? Math.max(0, ...[...deck.children].map(c => Math.abs(new DOMMatrix(getComputedStyle(c).transform).m41))) : null;
        // The shown felt's pot and board: how many board cards, and which of its parts runs a fade from nothing (an
        // opacity animation starting at 0 on the felt or anything in it, lib/boxes' useFillIn).
        const felt = [...document.querySelectorAll('[data-felt]')].find(e => e.getBoundingClientRect().width > 0);
        const fading = felt ? [felt, ...felt.querySelectorAll('*')].filter(e => e.getAnimations().some(a => a.playState === 'running' && a.effect?.getKeyframes?.()[0]?.opacity === '0')).map(e => e.matches('[data-pot]') || e.querySelector('[data-pot]') ? 'pot' : e.matches('[data-felt-cards]') || e.querySelector('[data-felt-cards]') ? 'board' : e.tagName.toLowerCase()) : [];
        const board = felt ? [...(felt.querySelector('[data-felt-cards]')?.children ?? [])].filter(e => e.getBoundingClientRect().width > 0).length : 0;
        f.push({ t: performance.now(), phone: !!document.querySelector('[data-oval]'), cards, spread, popup: !!document.querySelector('[data-seat-stats]'), fading, board, pot: !!felt?.querySelector('[data-pot]') });
        if (!window.__stopSampling) requestAnimationFrame(look);
      };
      window.__stopSampling = false; requestAnimationFrame(look);
    });
    const frames = async () => p.evaluate(() => { window.__stopSampling = true; return window.__frames; });

    // Mid-hand: to the phone table, open a seat's stats there, back to the desktop and to the phone again, then back.
    await sample();
    const before = await p.evaluate(() => [...document.querySelectorAll('[data-seat] [data-hole] > *')].filter(e => e.getBoundingClientRect().width > 0).length);
    await sleep(300);
    await p.setViewport({ width: 900, height: 900 }); await sleep(1500);
    const opened = await p.evaluate(() => { const a = document.querySelector('[data-oval] [data-seat] a[aria-label]'); a?.click(); return !!a; });
    await sleep(800);
    const popupOpen = await p.evaluate(() => !!document.querySelector('[data-seat-stats]'));
    await p.setViewport({ width: 1100, height: 900 }); await sleep(1500);
    await p.setViewport({ width: 900, height: 900 }); await sleep(1500);
    const back = await p.evaluate(() => !!document.querySelector('[data-seat-stats]'));
    await p.setViewport({ width: 1100, height: 900 }); await sleep(1500);
    const mid = await frames();
    if (!opened || !popupOpen) bad.push('no seat popup opened on the phone table');
    if (back) bad.push('the seat popup came back after a round trip through the desktop table');
    const first = new Map(mid[0]?.cards.map(c => [c.k, c]) ?? []);
    const faded = new Set(), turned = new Set(), counts = new Set();
    let switches = 0;
    mid.forEach((fr, i) => {
      if (i && fr.phone !== mid[i - 1].phone) switches++;
      counts.add(fr.cards.length);
      for (const c of fr.cards) {
        const was = first.get(c.k); if (!was) continue;
        if (c.o < was.o - 0.02) faded.add(c.k);
        if (!was.back && c.back) turned.add(c.k);
      }
    });
    if (before !== 18 || first.size !== 18) bad.push(`${first.size} hole cards out before the switch`);
    if (switches < 4) bad.push(`only ${switches} layout switches seen`);
    if (faded.size) bad.push(`hole cards faded out on a switch (${[...faded].slice(0, 6).join(', ')})`);
    if (turned.size) bad.push(`hole cards lost their faces on a switch (${[...turned].slice(0, 6).join(', ')})`);
    if ([...counts].some(n => n !== 18)) bad.push(`frames with ${[...counts].filter(n => n !== 18).join('/')} hole cards`);
    const feltFades = new Set(mid.flatMap(f => f.fading));
    if (feltFades.size) bad.push(`the felt's ${[...feltFades].join(', ')} faded in from nothing on a switch`);
    if (mid.some(f => f.board !== 3 || !f.pot)) bad.push(`frames without the pot and the three-card board (${[...new Set(mid.map(f => `${f.board} cards${f.pot ? '' : ', no pot'}`))].join('/')})`);
    const up = [...first.values()].filter(c => !c.back).length;
    notes.push(`mid-hand on the flop: ${switches} switches over ${mid.length} frames, 18 cards (${up} face up) never faded or turned again, the pot and board never faded, popup closed for good`);

    // Between hands: the deck riffles; switch while it riffles and again while it waits squared.
    await p.evaluate(() => window.__stream.end(6000));
    const riffle = await p.waitForFunction(() => [...document.querySelectorAll('[data-deck=riffle]')].some(e => e.getBoundingClientRect().width > 0), { timeout: 9000 }).then(() => true).catch(() => false);
    if (!riffle) bad.push('no riffle between hands');
    else {
      await sleep(250);
      const n0 = await p.evaluate(() => window.__snd);
      await sample();
      await p.setViewport({ width: 900, height: 900 }); await sleep(700);
      await p.setViewport({ width: 1100, height: 900 }); await sleep(700);
      const fr = await frames(), n1 = await p.evaluate(() => window.__snd);
      if (n0 === 0) bad.push('no shuffle sound with sound on');
      if (n1 > n0) bad.push(`${n1 - n0} more sounds started after the switch (a second shuffle)`);
      // The deck mounted by the switch shows squared: no card of it spreads (the riffle's half-decks are 17px or more apart).
      const at = fr.findIndex((f, i) => i && f.phone !== fr[i - 1].phone);
      const spread = Math.max(0, ...fr.slice(at).filter(f => f.spread !== null).map(f => f.spread));
      if (at < 0) bad.push('no layout switch seen while the deck was out');
      else if (spread > 2) bad.push(`the deck riffled again after the switch (cards ${spread.toFixed(0)}px out)`);
      else notes.push(`between hands: switched twice during the riffle, deck squared after, no sound after the first ${n0}`);
    }
    return { pass: !bad.length, detail: bad.length ? bad.join('; ') : notes.join('; ') };
  } finally { await p.close(); }
}));
// The audit's phone chrome, at a phone, phones held sideways and a laptop at 200%, 300% and 500% (the phone layout,
// lib/layout): the phone layout shows (tab bar, no shrunk desktop page), no text under 11px, no sideways scroll; the bars
// opaque and together at most 25% of the height; the bar names the site and labels its count; every seat can be scrolled
// clear of both bars (the table never stuck under the tab bar); a seat's stats popup over a scrim (no seat fragments read
// round it), wholly inside the window with its More stats in view.
group(() => check('phone-chrome', 'At 375x667, 844x390, 932x430, 667x375 and 1440x900 at 200%, 300% and 500%: the phone layout with its tab bar, no text under 11px and no sideways scroll; the top and tab bars opaque and together at most 25% of the height; the top bar shows No-LLMit and a labelled watching count; every seat scrolls fully clear of both bars; a seat\'s stats popup sits over a scrim (at least 30% dark) that covers the seats around it, inside the window, its More stats button in view', async () => {
  const bad = [], seen = [];
  for (const [w, h, z] of [[375, 667, 1], [844, 390, 1], [932, 430, 1], [667, 375, 1], [720, 450, 2], [480, 300, 3], [288, 180, 5]]) {
    const size = `${w}x${h}${z > 1 ? `@${z}x` : ''}`, p = await newPage();
    try {
      await p.setViewport({ width: w, height: h, deviceScaleFactor: z });
      await scriptStream(p); // only watched (never scripted here): the stream's player count
      await p.goto(`${BASE}/`, { waitUntil: 'domcontentloaded', timeout: 120000 });
      // A table that never dealt (a blank placeholder oval) tests nothing: the size fails.
      const dealt = await p.waitForFunction(() => document.querySelectorAll('[data-oval] [data-seat] a[aria-label]').length >= 6, { timeout: 60000 }).then(() => true, () => false);
      await sleep(2500);
      const r = await p.evaluate(q => {
        const vis = e => { const b = e?.getBoundingClientRect(); return !!b && b.width > 0 && b.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
        const alpha = c => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return 1; const v = m[1].split(/[ ,/]+/).filter(Boolean); return v.length > 3 ? parseFloat(v[3]) : 1; };
        const nav = document.querySelector('[data-tab-bar]'), top = document.querySelector('[data-phone-bar]');
        const out = [];
        if (!matchMedia(q).matches) out.push('not the phone layout');
        if (!vis(nav)) out.push('no tab bar');
        if (document.querySelector('.stage-zoom')?.style.zoom) out.push(`the desktop stage at ${document.querySelector('.stage-zoom').style.zoom}`);
        // Only the shown layout's tree is mounted (the audit: the phone page carried the whole desktop table behind it).
        if (document.querySelector('table[role=presentation], [data-actor]')) out.push('the desktop table is mounted too');
        if (document.documentElement.scrollWidth > innerWidth) out.push(`page ${document.documentElement.scrollWidth - innerWidth}px wider than the window`);
        for (const [n, e] of [['tab bar', nav], ['top bar', top]]) if (vis(e)) { const cs = getComputedStyle(e), blur = parseFloat((cs.backdropFilter.match(/blur\(([\d.]+)px/) ?? [])[1] ?? 0); if (alpha(cs.backgroundColor) < 0.9 && blur < 20) out.push(`${n} see-through (${cs.backgroundColor})`); }
        const pinned = e => ['fixed', 'sticky'].includes(getComputedStyle(e).position);
        const fixed = [...document.querySelectorAll('body *')].filter(e => { if (!vis(e) || !pinned(e) || e.closest('[data-seat-stats], dialog')) return false; for (let a = e.parentElement; a && a !== document.body; a = a.parentElement) if (pinned(a)) return false; return true; })
          // In the window, drawn over the page (not a transparent layer for flying cards), and no sticky screen (a stats stage).
          .filter(e => { const b = e.getBoundingClientRect(); return b.bottom > 0 && b.top < innerHeight && getComputedStyle(e).pointerEvents !== 'none' && (getComputedStyle(e).position === 'fixed' || b.height < innerHeight / 2); });
        const share = fixed.reduce((a, e) => { const b = e.getBoundingClientRect(); return a + Math.max(0, Math.min(b.bottom, innerHeight) - Math.max(b.top, 0)); }, 0) / innerHeight;
        if (share > 0.25) out.push(`fixed bars take ${(share * 100).toFixed(0)}% of the height`);
        if (!/No-LLMit/.test(top?.querySelector('[data-brand]')?.textContent ?? '')) out.push('the top bar has no No-LLMit');
        const watch = top?.querySelector('[data-watching]');
        if (watch && /\d/.test(watch.textContent) && !/watching/.test(watch.getAttribute('aria-label') + watch.textContent)) out.push('the watching count has no label');
        const shows = e => { for (let a = e; a; a = a.parentElement) if (+getComputedStyle(a).opacity === 0) return false; return true; };
        const small = [...document.querySelectorAll('[data-oval] *, [data-tab-bar] *, [data-phone-bar] *, [data-caption] *')].filter(e => vis(e) && shows(e) && [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 11);
        for (const e of small.slice(0, 3)) out.push(`"${e.textContent.trim().slice(0, 12)}" at ${getComputedStyle(e).fontSize}`);
        const logos = [...document.querySelectorAll('[data-oval] [data-seat] a[aria-label]')].filter(vis).length;
        return { out, n: document.querySelectorAll('[data-oval] [data-seat]').length, logos, players: window.__stream?.last?.players?.length ?? 0, share };
      }, PHONE_Q);
      if (!dealt) r.out.push('the table never dealt in 60s (no six seat logos)');
      if (!r.players) r.out.push('no game state on the stream');
      else if (r.logos < r.players) r.out.push(`${r.logos} seat logos shown for ${r.players} players`);
      // Every seat (logo, chip, stack and label) can rest wholly between the bars: some scroll the table's screen allows
      // (it scrolls freely where it is taller than the window; mandatory snapping overrides a scripted scroll, so this is
      // worked out from the page's geometry, at the top of the page).
      await p.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' })); await sleep(300);
      const stuck = await p.evaluate(() => {
        const sec = document.querySelector('section[data-screen]').getBoundingClientRect(), nav = document.querySelector('[data-tab-bar]').getBoundingClientRect();
        const bar = document.querySelector('[data-phone-bar]'), tb = getComputedStyle(bar).position === 'fixed' ? bar.getBoundingClientRect().bottom : 0, y0 = scrollY;
        const lo = Math.max(0, sec.top + y0), hi = Math.max(lo, Math.min(document.documentElement.scrollHeight - innerHeight, sec.bottom + y0 - innerHeight));
        return [...document.querySelectorAll('[data-oval] [data-seat]')].map(s => {
          const bs = [...s.querySelectorAll('a[aria-label], [data-position], [data-chips], [data-label]')].map(e => e.getBoundingClientRect()).filter(b => b.width > 0);
          if (!bs.length) return `${s.dataset.seat} (no visible part)`;
          const t = Math.min(...bs.map(b => b.top)) + y0, b = Math.max(...bs.map(b => b.bottom)) + y0;
          // A scroll s shows it between the bars when t - s >= tb and b - s <= nav.top: s in [b - nav.top, t - tb].
          const from = Math.max(lo, b - nav.top), to = Math.min(hi, t - tb);
          return from <= to + 0.5 ? null : `${s.dataset.seat} (${Math.round(b - t)}px tall, room ${Math.round(nav.top - tb)}px, needs a scroll in ${Math.round(b - nav.top)}..${Math.round(t - tb)}, the screen allows ${Math.round(lo)}..${Math.round(hi)})`;
        }).filter(Boolean);
      });
      if (stuck.length) r.out.push(`seats stuck under a bar: ${stuck.slice(0, 3).join(', ')}`);
      // The popup: the seat nearest the window's middle.
      await p.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' })); await sleep(300);
      const pick = await p.evaluate(() => { const ls = [...document.querySelectorAll('[data-oval] [data-seat] a[aria-label]')].map(e => e.getBoundingClientRect()).filter(b => b.top > 0 && b.bottom < innerHeight - 60); const b = ls.sort((a, c) => Math.abs(a.top - innerHeight / 2) - Math.abs(c.top - innerHeight / 2))[0]; return b && { x: b.left + b.width / 2, y: b.top + b.height / 2 }; });
      if (pick) {
        await p.mouse.click(pick.x, pick.y); await sleep(700);
        const pop = await p.evaluate(() => {
          const d = document.querySelector('[data-seat-stats]'); if (!d) return null;
          const b = d.getBoundingClientRect(), more = [...d.querySelectorAll('button')].find(e => e.textContent.trim().startsWith('More stats'))?.getBoundingClientRect();
          // A seat part outside the popup: what is on top there must be the scrim, and the scrim dark enough.
          const outside = [...document.querySelectorAll('[data-oval] [data-seat] a[aria-label]')].map(e => e.getBoundingClientRect()).map(r => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 })).filter(c => c.y > 0 && c.y < innerHeight && c.x > 0 && c.x < innerWidth && (c.x < b.left || c.x > b.right || c.y < b.top || c.y > b.bottom));
          const tops = outside.map(c => document.elementFromPoint(c.x, c.y)).filter(Boolean);
          const unscrimmed = tops.filter(e => { const m = getComputedStyle(e).backgroundColor.match(/rgba?\(([^)]+)\)/), v = m ? m[1].split(/[ ,/]+/) : []; return !(e.getAttribute('aria-label') === 'Close stats' && v.length > 3 && parseFloat(v[3]) >= 0.3); }).length;
          return { inside: b.left >= -0.5 && b.top >= -0.5 && b.right <= innerWidth + 0.5 && b.bottom <= innerHeight + 0.5, more: !!more && more.top >= b.top - 0.5 && more.bottom <= b.bottom + 0.5 && more.bottom <= innerHeight + 0.5, unscrimmed, outside: outside.length };
        });
        if (!pop) r.out.push('a tap on a logo opened no popup');
        else {
          if (!pop.inside) r.out.push('the popup leaves the window');
          if (!pop.more) r.out.push('More stats out of view');
          if (pop.unscrimmed) r.out.push(`${pop.unscrimmed} of ${pop.outside} seats round the popup not under a 30% scrim`);
        }
        await p.keyboard.press('Escape');
      } else r.out.push('no seat logo to tap');
      if (r.out.length) bad.push(`${size}: ${r.out.slice(0, 5).join(', ')}${r.out.length > 5 ? ` and ${r.out.length - 5} more` : ''}`);
      else seen.push(`${size} bars ${(r.share * 100).toFixed(0)}%`);
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.join(' | ') : seen.join(', ') };
}));

// The audit's desktop table at laptop sizes: Profits & Losses and the seats show their models' whole names (they were cut
// to about nine letters with room to spare), no text on the table screen under 11px (the seat's position badge was 8px:
// it now fits UTG+1 at 11px inside the locked seat), and between turns the action bar names the hand's stage, never a
// bare dash.
group(() => check('desktop-table-text', 'At 1440x900, 1512x982 and 1728x1117: no model name cut short in Profits & Losses or on a seat, no text on the table screen under 11px (before the fit-to-screen scale), every position badge holding its name with 3px a side, and the action bar\'s name never a bare dash or empty', async () => {
  const bad = [], seen = [];
  for (const [w, h] of [[1440, 900], [1512, 982], [1728, 1117]]) {
    const p = await newPage();
    try {
      await p.setViewport({ width: w, height: h });
      await scriptStream(p); // only watched (never scripted here): the stream's player count
      await p.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 });
      // A table that never dealt (blank seats, an empty Profits & Losses) tests nothing: the size fails.
      const dealt = await p.waitForFunction(() => document.querySelectorAll('td [data-seat] [data-position]').length >= 6 && document.querySelector('#table ol li'), { timeout: 60000 }).then(() => true, () => false);
      await sleep(2500);
      const r = await p.evaluate(() => {
        const vis = e => { const b = e.getBoundingClientRect(); return b.width > 0 && b.height > 0; };
        const sec = document.querySelector('section[data-screen]'), out = [];
        const cut = [...sec.querySelectorAll('#table ol [title], td [data-seat] [title]')].filter(e => vis(e) && e.scrollWidth > e.clientWidth + 1);
        for (const e of cut.slice(0, 4)) out.push(`"${e.getAttribute('title')}" cut to ${e.clientWidth}px (needs ${e.scrollWidth})`);
        // A name shown in a shorter form (FitName) is counted in the detail; one shown shorter although whole it fits in
        // the room it has now (a shortened name that never came back) fails: put the full name in and see it fit.
        const playing = new Set((window.__stream?.last?.players ?? []).map(q => q.name)); // model names only (a badge's title is its position's)
        const shortened = [...sec.querySelectorAll('#table ol [title], td [data-seat] [title]')].filter(e => vis(e) && playing.has(e.getAttribute('title')) && e.firstChild?.nodeType === 3 && e.firstChild.textContent.trim() !== e.getAttribute('title'));
        // Fits: no overflow at all (an ellipsis shows from a fraction of a pixel), and nothing beside it in its row
        // squeezed to make room (the seat's badge gives way before it overflows).
        const stuckShort = shortened.filter(e => {
          const t = e.firstChild, was = t.textContent, row = e.closest('.justify-between') ?? e.parentElement;
          const others = [...row.querySelectorAll('*')].filter(x => !x.contains(e) && !e.contains(x)), w0 = others.map(x => x.getBoundingClientRect().width);
          t.textContent = e.getAttribute('title');
          const fits = e.scrollWidth <= e.clientWidth && row.scrollWidth <= row.clientWidth && others.every((x, i) => x.getBoundingClientRect().width >= w0[i] - 0.5);
          t.textContent = was; return fits;
        });
        for (const e of stuckShort.slice(0, 4)) out.push(`"${e.getAttribute('title')}" shown as "${e.firstChild.textContent.trim()}" although it fits whole`);
        const players = window.__stream?.last?.players?.length ?? 0;
        if (!players) out.push('no game state on the stream');
        const pnl = [...sec.querySelectorAll('#table ol [title]')].filter(vis).length, badges = [...sec.querySelectorAll('td [data-position]')].filter(vis).length;
        if (pnl < players) out.push(`${pnl} Profits & Losses names for ${players} players`);
        if (badges < players) out.push(`${badges} position badges for ${players} players`);
        const shows = e => { for (let a = e; a; a = a.parentElement) if (+getComputedStyle(a).opacity === 0) return false; return true; };
        const small = [...sec.querySelectorAll('*')].filter(e => vis(e) && shows(e) && [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 11);
        for (const e of small.slice(0, 4)) out.push(`"${e.textContent.trim().slice(0, 14)}" at ${getComputedStyle(e).fontSize}`);
        for (const b of [...sec.querySelectorAll('td [data-position]')].filter(vis)) {
          const r = document.createRange(); r.selectNodeContents(b); const t = r.getBoundingClientRect().width, z = b.getBoundingClientRect().width / b.offsetWidth;
          if (b.scrollWidth > b.clientWidth || (b.clientWidth - t / z) / 2 < 3) out.push(`badge ${b.textContent} cramped (${b.clientWidth}px for ${Math.round(t / z)}px)`);
        }
        if (document.querySelector('[data-oval], [data-tab-bar], [data-phone-bar]')) out.push('the phone table or its bars are mounted too');
        const actor = document.querySelector('[data-actor]');
        if (!actor || !vis(actor) || /^[-–—\s]*$/.test(actor.textContent)) out.push(`the action bar's name reads "${actor?.textContent ?? ''}"`);
        return { out, names: sec.querySelectorAll('#table ol [title]').length, actor: actor?.textContent, short: shortened.map(e => `${e.getAttribute('title')} as ${e.firstChild.textContent.trim()}`) };
      });
      if (!dealt) r.out.unshift('the table never dealt in 60s');
      if (r.out.length) bad.push(`${w}x${h}: ${r.out.slice(0, 6).join(', ')}`);
      else seen.push(`${w}x${h}: ${r.names} names (${r.short.length ? `shortened to fit: ${[...new Set(r.short)].join(', ')}` : 'all whole'}), action bar "${r.actor}"`);
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.join(' | ') : seen.join(' | ') };
}));

// R2: the desktop status row's remembered boxes (the status label, the hand number) are recorded even when the page
// loaded in the phone layout and the window then widened past the switch (the row mounts late; its hooks must too).
group(() => check('status-boxes-remembered', 'Loaded at 900x800 (phone layout) and widened to 1300x800, the status label and hand number boxes are remembered for 1300x800', async () => {
  const p = await newPage();
  try {
    await p.setViewport({ width: 900, height: 800 });
    await p.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await p.evaluate(() => { try { localStorage.removeItem('nollmit:boxes:2'); } catch {} });
    await p.waitForFunction(() => document.querySelector('[data-oval] [data-seat] a[aria-label]'), { timeout: 60000 }).catch(() => {});
    await sleep(2000);
    await p.setViewport({ width: 1300, height: 800 });
    await p.waitForFunction(() => /Hand #[1-9]/.test(document.querySelector('[data-box="hand-no"]')?.textContent ?? ''), { timeout: 60000 }).catch(() => {});
    await sleep(1500);
    const r = await p.evaluate(() => { try { return JSON.parse(localStorage.getItem('nollmit:boxes:2') || 'null'); } catch { return null; } });
    const miss = ['status-label', 'hand-no'].filter(k => !(r && r.size === '1300x800' && r.boxes?.[k]?.[0] > 0));
    return { pass: !miss.length, detail: miss.length ? `not remembered at 1300x800: ${miss.join(', ')} (stored for ${r?.size ?? 'nothing'})` : `remembered: status-label ${r.boxes['status-label'].join('x')}, hand-no ${r.boxes['hand-no'].join('x')}` };
  } finally { await p.close(); }
}));

// R5/R20: each sound switch keeps one name whatever its state (aria-pressed carries the state), and both layouts' switches
// share that name.
group(() => check('sound-switch-name', 'At 1440x900 and 390x844 the sound switch ([data-sound]) has the same accessible name on and off, aria-pressed following its state, and the same name in both layouts', async () => {
  const bad = [], names = new Set();
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    const p = await newPage();
    try {
      await p.setViewport({ width: w, height: h });
      await p.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 });
      await p.waitForSelector('[data-sound]', { visible: true, timeout: 60000 }).catch(() => {});
      await sleep(1000);
      const read = () => p.evaluate(() => { const b = [...document.querySelectorAll('[data-sound]')].find(e => e.getBoundingClientRect().width > 0); return b && { name: (b.getAttribute('aria-label') || b.textContent).trim(), pressed: b.getAttribute('aria-pressed') }; });
      const a = await read();
      if (!a) { bad.push(`${w}x${h}: no sound switch`); continue; }
      await p.click('[data-sound]').catch(() => p.evaluate(() => [...document.querySelectorAll('[data-sound]')].find(e => e.getBoundingClientRect().width > 0).click()));
      await sleep(400);
      const b = await read();
      if (a.name !== b.name) bad.push(`${w}x${h}: named "${a.name}" ${a.pressed === 'true' ? 'on' : 'off'}, "${b.name}" ${b.pressed === 'true' ? 'on' : 'off'}`);
      if (a.pressed === b.pressed) bad.push(`${w}x${h}: aria-pressed stays ${a.pressed}`);
      names.add(a.name);
    } finally { await p.close(); }
  }
  if (names.size > 1) bad.push(`two names across layouts: ${[...names].join(', ')}`);
  return { pass: !bad.length, detail: bad.length ? bad.join(' | ') : `one name "${[...names][0]}" on and off, both layouts` };
}));

// R3: a phone Stats window's card keeps its whole ring and side shadow: nothing between the card and the page clips it
// (paint containment, content-visibility, overflow) where the card touches that box's edge.
group(() => check('phone-card-ring', 'At 390x844 and 375x667 (touch), no ancestor of the Trends, Profiles or Matchups card clips it (overflow, contain: paint or content-visibility: auto) within 2px of the card\'s sides, so its 1px ring and side shadow show', async () => {
  const bad = [], seen = [];
  for (const [w, h] of [[390, 844], [375, 667]]) {
    const p = await polishPage(w, h, { phone: true });
    try {
      for (const s of ['race', 'stats-table', 'pairwise']) {
        await polishGo(p, s);
        const r = await p.evaluate(s => {
          const c = document.getElementById(s)?.querySelector('.card-chrome'); if (!c) return 'no card';
          const b = c.getBoundingClientRect();
          for (let a = c.parentElement; a && a !== document.body; a = a.parentElement) {
            const cs = getComputedStyle(a), clips = cs.overflowX !== 'visible' || /paint|strict|content/.test(cs.contain) || cs.contentVisibility === 'auto';
            if (!clips) continue;
            const r = a.getBoundingClientRect();
            if (b.left - r.left < 2 || r.right - b.right < 2) return `${a.tagName.toLowerCase()}#${a.id || ''}.${[...a.classList].slice(0, 2).join('.')} clips it (${cs.contentVisibility === 'auto' ? 'content-visibility' : cs.contain !== 'none' ? `contain ${cs.contain}` : `overflow ${cs.overflowX}`}) ${Math.round(b.left - r.left)}px/${Math.round(r.right - b.right)}px from its sides`;
          }
          return '';
        }, s);
        if (r) bad.push(`${w}x${h} ${s}: ${r}`); else seen.push(`${w}x${h} ${s}`);
      }
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.join(' | ') : seen.join(', ') };
}));

// R18: a phone Matchups cell never clips its figure (a 3-digit bb/100 drawn in its widest form read "+485.").
// Two seated pairs are given the widest figures a pair reaches (fix-final #0): one hand together where the row model
// won a 185bb all-in (+18,500 bb/100: +18.5k was clipped to "+18.5"), and +999.6 bb/100 over 50 hands (+1,000 was
// clipped to "+1,00"). The stream is held from then on, so a live hand cannot replace them while the check reads.
group(() => check('matchups-cells-fit', 'At 390x844 and 375x667 (touch), with the seated and with all models, and with pairs at +18,500, +999.6 and +1,450 bb/100, no Matchups cell\'s figure is wider than its cell, and +1,450 reads +1.5k (or fuller)', async () => {
  const bad = [], seen = [];
  for (const [w, h] of [[390, 844], [375, 667]]) {
    const p = await polishPage(w, h, { phone: true, script: true });
    try {
      await polishGo(p, 'pairwise');
      const e = await engineStats(p);
      if (!e) { bad.push(`${w}x${h}: the page never opened the engine stream`); continue; }
      const st = e.stats, at = seatedOf(st), bb = st.scope?.big_blind ?? 10;
      if (at.length < 3) { bad.push(`${w}x${h}: fewer than 3 seated models`); continue; }
      const pair = (a, b, hands, net) => { a.vs = { ...a.vs, [b.name]: { ...(a.vs?.[b.name] ?? {}), hands, net_chips: net } }; b.vs = { ...b.vs, [a.name]: { ...(b.vs?.[a.name] ?? {}), hands, net_chips: -net } }; };
      // And +1,450 bb/100 over 10 hands (review 3, finding 8): the 34px room fits no full form, but +1.5k fits the cell; it
      // read +1k, 31% under the engine.
      pair(at[0], at[1], 1, 185 * bb); pair(at[2], at[0], 50, 4998 * bb / 10); pair(at[1], at[2], 10, 145 * bb);
      const keys = [`${at[0].name}|${at[1].name}`, `${at[1].name}|${at[0].name}`, `${at[2].name}|${at[0].name}`, `${at[0].name}|${at[2].name}`, `${at[1].name}|${at[2].name}`, `${at[2].name}|${at[1].name}`];
      await p.evaluate(st => { window.__stream.scripted = true; window.__stream.feed({ type: 'stats', payload: st }); }, st); await sleep(1500);
      const drawn = await p.evaluate(keys => keys.map(k => document.querySelector(`#pairwise td[data-cell="${CSS.escape(k)}"] [aria-hidden]`)?.textContent ?? null), keys);
      if (drawn.some(d => d === null)) bad.push(`${w}x${h}: a fixture pair is not drawn (${drawn.join(', ')})`);
      else seen.push(`${w}x${h} fixture ${drawn.join(' ')}`);
      // The engine's ±1,450 in the most precise form that fits: never +1k or +2k.
      for (const d of drawn.slice(4)) if (d !== null && !/^[+−](1,450(\.0)?|1\.5k)$/.test(d)) bad.push(`${w}x${h}: the engine's ${d[0]}1,450 drawn ${d}`);
      for (const lineup of ['Seated now', 'All models']) {
        await p.evaluate(l => [...document.querySelectorAll('#pairwise button')].find(b => b.textContent.trim() === l && b.getBoundingClientRect().width > 0)?.click(), lineup); await sleep(1200);
        const r = await p.evaluate(() => { const cells = [...document.querySelectorAll('#pairwise td[data-cell]')].filter(c => c.getBoundingClientRect().width > 0 && c.textContent.trim()); return { n: cells.length, over: cells.filter(c => c.scrollWidth > c.clientWidth + 0.5 || [...c.querySelectorAll('span')].some(s => s.getBoundingClientRect().width > c.getBoundingClientRect().width + 0.5)).map(c => `${c.textContent.trim()} in ${c.clientWidth}px`) }; });
        if (!r.n) bad.push(`${w}x${h} ${lineup}: no figures`);
        else if (r.over.length) bad.push(`${w}x${h} ${lineup}: ${r.over.length} clipped (${r.over.slice(0, 3).join(', ')})`);
        else seen.push(`${w}x${h} ${lineup}: ${r.n} whole`);
      }
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.join(' | ') : seen.join(', ') };
}));

// The audit's leftovers (FIX-REVIEW). A phone Stats card wider than its window: a scroll cue (its right edge fades while
// more lies that way), never a column cut mid-text with nothing saying more is there (A1, A3).
group(() => check('phone-tables-scroll-cue', 'At 375x667, 390x844 and 430x932 (touch), the Profiles table and the Matchups matrix, where wider than their box, fade at the right edge (data-more-right with a mask) while more lies that way, and the fade goes once scrolled to the end', async () => {
  const bad = [], seen = [];
  for (const [w, h] of [[375, 667], [390, 844], [430, 932]]) {
    const p = await polishPage(w, h, { phone: true });
    try {
      for (const s of ['stats-table', 'pairwise']) {
        await polishGo(p, s);
        const r = await p.evaluate(s => {
          const sc = [...document.getElementById(s).querySelectorAll('.panel-scroll, .panel-scroll *')].find(e => /auto|scroll/.test(getComputedStyle(e).overflowX) && e.scrollWidth > e.clientWidth + 1);
          if (!sc) return { fits: true };
          const cue = () => sc.hasAttribute('data-more-right') && /gradient/.test(getComputedStyle(sc).maskImage || getComputedStyle(sc).webkitMaskImage);
          const at0 = cue();
          sc.scrollLeft = sc.scrollWidth; return new Promise(res => setTimeout(() => res({ at0, atEnd: cue(), over: sc.scrollWidth - sc.clientWidth }), 300));
        }, s);
        if (r.fits) { seen.push(`${w}x${h} ${s}: fits`); continue; }
        if (!r.at0) bad.push(`${w}x${h} ${s}: ${r.over}px more to the right with no fade at its edge`);
        else if (r.atEnd) bad.push(`${w}x${h} ${s}: still fades when scrolled to the end`);
        else seen.push(`${w}x${h} ${s}: cue`);
      }
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.join(' | ') : seen.join(', ') };
}));

// A4: the phone Profiles table shows whole rows at rest: none cut by the foot of its box (above "All models").
// With All models on too (fix-final #3): its "Not at the table" divider among the rows in view cut the last one to a sliver.
group(() => check('phone-profiles-rows-whole', 'At 375x667, 390x844 and 430x932 (touch), at rest on the Profiles window, with the seated and with all models, no table row is cut by the bottom of the box that clips it', async () => {
  const bad = [], seen = [];
  for (const [w, h, lineup] of [[375, 667], [390, 844], [430, 932]].flatMap(s => [[...s, 'seated'], [...s, 'all']])) {
    const p = await polishPage(w, h, { phone: true });
    try {
      await polishGo(p, 'stats-table');
      if (lineup === 'all') {
        const on = await p.evaluate(() => { const b = [...document.querySelectorAll('#stats-table button, #stats-table a')].find(b => /^All models/.test(b.textContent.trim())); b?.click(); return !!b; });
        if (!on) { bad.push(`${w}x${h}: no All models switch`); continue; }
        await sleep(1200); await polishGo(p, 'stats-table');
      }
      const r = await p.evaluate(() => {
        const rows = [...document.querySelectorAll('#stats-table tbody tr')].filter(e => e.getBoundingClientRect().height > 0);
        const cut = [];
        for (const tr of rows) {
          const b = tr.getBoundingClientRect();
          for (let a = tr.parentElement; a && a.id !== 'stats-table'; a = a.parentElement) {
            const cs = getComputedStyle(a); if (cs.overflowY === 'visible') continue;
            const c = a.getBoundingClientRect(), vis = Math.min(b.bottom, c.bottom) - Math.max(b.top, c.top);
            if (vis > 0.5 && vis < b.height - 0.5) cut.push(`${tr.textContent.trim().slice(0, 16)} (${Math.round(vis)} of ${Math.round(b.height)}px)`);
            break;
          }
        }
        return { n: rows.length, cut };
      });
      if (!r.n) bad.push(`${w}x${h} ${lineup}: no rows`); else if (r.cut.length) bad.push(`${w}x${h} ${lineup}: ${r.cut.join(', ')}`); else seen.push(`${w}x${h} ${lineup}: ${r.n} rows whole`);
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.join(' | ') : seen.join(', ') };
}));

// A5: a phone Profiles name shows a whole form that fits (Nemotron Super), never four dots after a version's point.
group(() => check('profiles-names-fit', 'At 375x667, 390x844 and 430x932 (touch), with all models, no Profiles name reads ".…" or "...." and none is cut where a shorter form of it (lib/names) would fit', async () => {
  const bad = [], seen = [];
  for (const [w, h] of [[375, 667], [390, 844], [430, 932]]) {
    const p = await polishPage(w, h, { phone: true });
    try {
      await polishGo(p, 'stats-table');
      await p.evaluate(() => [...document.querySelectorAll('#stats-table button, #stats-table a')].find(b => /^All models/.test(b.textContent.trim()))?.click()); await sleep(1200);
      const r = await p.evaluate(() => {
        const names = [...document.querySelectorAll('#stats-table tbody th [translate=no]')].filter(e => e.getBoundingClientRect().width > 0);
        const out = [];
        for (const e of names) {
          const cut = e.scrollWidth > e.clientWidth + 1, t = e.textContent;
          if (/\.{4,}|\.…/.test(t)) out.push(`"${t}" ends in dots`);
          if (cut) {
            // A shorter form (versions dropped, then the maker's word) that would fit whole.
            const full = e.closest('[title]')?.getAttribute('title') ?? t, w0 = full.split(' ');
            // lib/names: versions dropped, then the maker's word where two words are left, not all sizes (never 120B or Flash).
            const short = w0.filter((x, i) => i === 0 || !/^V?\d+(\.\d+)*$/.test(x)).join(' '), rest = short.split(' ').slice(1);
            // And a size after a size dropped (Qwen3 235B A22B → Qwen3 235B).
            const SZ = /^[A-Z]?\d+(\.\d+)?[BMK]$/i, sw = short.split(' '), fewer = sw.length >= 3 && SZ.test(sw.at(-1)) && SZ.test(sw.at(-2)) ? sw.slice(0, -1).join(' ') : '';
            const forms = [short, rest.length >= 2 && !rest.every(x => SZ.test(x)) ? rest.join(' ') : '', fewer].filter(f => f && f !== t);
            // Tried in place (the cell's own font and figures), the text put back.
            const tn = [...e.querySelectorAll('*'), e].map(x => x.firstChild).find(n => n?.nodeType === 3), was = tn?.textContent;
            // The dots as drawn (fix-final #10): text-overflow's ellipsis is never in textContent, so find the last character
            // drawn whole before it (each character's box against the box's right edge, less the ellipsis's width).
            if (tn) {
              // The ellipsis measured inside the name's own box, in its font (review 3, finding 15: cs.font is '' for a
              // tabular-nums cell, so a probe on <body> took the body's 16px and the room came out about 2px short).
              const cs = getComputedStyle(e), m = document.createElement('span'); m.textContent = '…'; m.style.position = 'absolute'; m.style.visibility = 'hidden'; e.append(m);
              const room = e.getBoundingClientRect().right - parseFloat(cs.paddingRight) - m.getBoundingClientRect().width; m.remove();
              let last = '';
              for (let i = 0; i < tn.textContent.length; i++) { const r = document.createRange(); r.setStart(tn, i); r.setEnd(tn, i + 1); if (r.getBoundingClientRect().right <= room + 0.5) last = tn.textContent[i]; else break; }
              if (last === '.') out.push(`"${full}" reads ".…" (a point before the ellipsis)`);
            }
            const fit = tn && forms.find(f => { tn.textContent = f; return e.scrollWidth <= e.clientWidth; }); if (tn) tn.textContent = was;
            out.push(fit ? `"${full}" cut although "${fit}" fits` : `"${full}" cut (no shorter form fits)`);
          }
        }
        return { n: names.length, out };
      });
      const hard = r.out.filter(x => !/no shorter form fits/.test(x));
      if (!r.n) bad.push(`${w}x${h}: no names`); else if (hard.length) bad.push(`${w}x${h}: ${hard.slice(0, 4).join(', ')}`); else seen.push(`${w}x${h}: ${r.n} names${r.out.length ? ` (${r.out.length} cut with no shorter form: ${r.out.slice(0, 2).join(', ')})` : ' whole'}`);
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.join(' | ') : seen.join(', ') };
}));

// A6: Profiles' column headers at most two lines at any zoom (a narrow zoomed card wrapped them a word a line).
group(() => check('profiles-header-lines', 'At 1440x900 at 100%, 125%, 150% and 175%, on the Profiles card or window, no column header runs past two lines', async () => {
  const bad = [], seen = [];
  for (const z of [1, 1.25, 1.5, 1.75]) {
    const p = await polishPage(1440, 900, { z });
    try {
      await polishGo(p, 'stats-table');
      const r = await p.evaluate(() => {
        const ths = [...document.querySelectorAll('#stats-card thead th[scope=col], #stats-table thead th[scope=col]')].filter(e => e.getBoundingClientRect().width > 0 && e.textContent.trim());
        return { n: ths.length, tall: ths.map(th => { const b = th.querySelector('button') ?? th; const r = document.createRange(); r.selectNodeContents(b); const lines = new Set([...r.getClientRects()].filter(q => q.width > 1).map(q => Math.round(q.top))).size; return { t: th.textContent.trim(), lines }; }).filter(x => x.lines > 2) };
      });
      const at = `${Math.round(z * 100)}%`;
      if (!r.n) bad.push(`${at}: no column headers`); else if (r.tall.length) bad.push(`${at}: ${r.tall.map(x => `"${x.t}" ${x.lines} lines`).slice(0, 4).join(', ')}`); else seen.push(`${at}: ${r.n} headers`);
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.join(' | ') : seen.join(', ') };
}));

// A9: the Trends chart's text (ticks, axis titles, end labels, the clock) never under 11px on screen, however the chart
// is scaled to its box.
// The floor acts only where the chart is drawn under 0.56 of its design size: the overview's Trends tile on a short
// desktop window (fix-final #6: the opened card and the phone window never get there, so the check could not fail).
group(() => check('chart-text-11', 'At 1440x900 at 100%, 125%, 175%, 200% and 300%, on Trends (card or window), and on the overview\'s Trends tile at 1024x576 and 1280x600, every chart svg text, end label (pill) and the clock renders at 11px or more (font size times the chart\'s own scale to its box, before the wide stats\' fit-to-window zoom)', async () => {
  const bad = [], seen = [];
  for (const [w, h, z, tile] of [[1440, 900, 1], [1440, 900, 1.25], [1440, 900, 1.75], [1440, 900, 2], [1440, 900, 3], [1024, 576, 1, true], [1280, 600, 1, true]]) {
    const p = await polishPage(w, h, { z });
    try {
      if (tile) { await goto(p, 'stats'); await sleep(1500); } else await polishGo(p, 'race');
      await clickText(p, 'Skip'); await sleep(800);
      const r = await p.evaluate(tile => {
        const host = document.getElementById('race-panel') ?? document.getElementById('race');
        const small = [];
        let n = 0;
        // The pills and the clock are HTML in the chart's scaled box: their size times every transform's scale above them.
        for (const t of host.querySelectorAll('[data-pill-name], [data-pill-value], [data-pill-rank], [data-race-clock]')) {
          if (!t.textContent.trim() || t.getBoundingClientRect().width === 0 || t.closest('.sr-only')) continue;
          n++;
          let k = 1; for (let a = t; a && a !== document.body; a = a.parentElement) { const tf = getComputedStyle(a).transform; if (tf && tf !== 'none') k *= Math.hypot(...new DOMMatrix(tf).toFloat64Array().slice(0, 2)); }
          const px = parseFloat(getComputedStyle(t).fontSize) * k;
          if (px < 10.95) small.push(`"${t.textContent.trim().slice(0, 10)}" ${px.toFixed(1)}px`);
        }
        for (const t of host.querySelectorAll('svg text')) {
          if (!t.textContent.trim() || t.getBoundingClientRect().width === 0) continue;
          n++;
          const svg = t.ownerSVGElement, k = svg.getBoundingClientRect().width / (svg.width.baseVal.value || svg.getBoundingClientRect().width);
          // The chart's own scale (its transform to the box) counts; the wide stats' fit-to-window zoom (CSS zoom, in the
          // rect too) does not, as everywhere else in these checks ("before the fit-to-screen scale").
          const px = parseFloat(getComputedStyle(t).fontSize) * k / (t.currentCSSZoom ?? 1);
          if (px < 10.95) small.push(`"${t.textContent.trim().slice(0, 10)}" ${px.toFixed(1)}px`);
        }
        return { n, small };
      }, !!tile);
      const at = tile ? `${w}x${h} overview tile` : `${Math.round(z * 100)}%`;
      if (!r.n) bad.push(`${at}: no chart text`); else if (r.small.length) bad.push(`${at}: ${r.small.length} under 11px (${r.small.slice(0, 3).join(', ')})`); else seen.push(`${at}: ${r.n} texts`);
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.join(' | ') : seen.join(', ') };
}));

// A10: an overview preview tile never shows a row cut through by its foot.
group(() => check('preview-rows-whole', 'At 1440x900 at 100% and 125% and 1728x1117, on the stats overview, no row of the Profiles or Matchups preview tile is cut by the tile\'s bottom edge (inside its padding)', async () => {
  const bad = [], seen = [];
  for (const [w, h, z] of [[1440, 900, 1], [1440, 900, 1.25], [1728, 1117, 1]]) {
    const p = await polishPage(w, h, { z });
    try {
      await goto(p, 'stats'); await sleep(1500);
      const r = await p.evaluate(() => {
        const out = []; let n = 0;
        for (const id of ['stats-panel', 'pairwise-panel']) {
          const tile = document.getElementById(id); if (!tile || tile.getBoundingClientRect().height === 0) continue;
          const sc = tile.querySelector('.panel-scroll'), b = sc.getBoundingClientRect();
          for (const tr of tile.querySelectorAll('tbody tr, [data-row-name]')) {
            const q = tr.getBoundingClientRect(); if (q.height === 0) continue; n++;
            if (q.top < b.bottom - 0.5 && q.bottom > b.bottom + 0.5) out.push(`${id} "${tr.textContent.trim().slice(0, 14)}" cut (${Math.round(b.bottom - q.top)} of ${Math.round(q.height)}px)`);
          }
        }
        return { n, out };
      });
      const at = `${w}x${h}@${Math.round(z * 100)}%`;
      if (!r.n) bad.push(`${at}: no preview rows`); else if (r.out.length) bad.push(`${at}: ${r.out.slice(0, 3).join(', ')}`); else seen.push(`${at}: ${r.n} rows whole`);
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.join(' | ') : seen.join(', ') };
}));

// A7: the Trends chart fills its card's width in the phone window on a zoomed laptop (it stopped two thirds across).
group(() => check('trends-chart-fills', 'At 1440x900 at 200% and 300% (the phone layout), the Trends chart (plot and end labels) spans at least 90% of its card\'s content width', async () => {
  const bad = [], seen = [];
  for (const z of [2, 3]) {
    const p = await polishPage(1440, 900, { z });
    try {
      await polishGo(p, 'race');
      await clickText(p, 'Skip'); await sleep(1000);
      const r = await p.evaluate(() => {
        const card = document.querySelector('#race .card-chrome'); if (!card) return null;
        const cs = getComputedStyle(card), cb = card.getBoundingClientRect(), inner = cb.width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
        const svg = [...card.querySelectorAll('svg')].sort((a, b) => b.getBoundingClientRect().width - a.getBoundingClientRect().width)[0];
        const box = svg?.parentElement?.parentElement ?? svg;
        const marks = [...card.querySelectorAll('svg, [data-pill]')].map(e => e.getBoundingClientRect()).filter(q => q.width > 0);
        const right = Math.max(...marks.map(q => q.right)), left = Math.min(...marks.map(q => q.left));
        return { share: (right - left) / inner, svg: svg && svg.getBoundingClientRect().width / inner };
      });
      const at = `${z * 100}%`;
      if (!r) bad.push(`${at}: no Trends card`); else if (r.share < 0.9) bad.push(`${at}: the chart spans ${(r.share * 100).toFixed(0)}% of the card`); else seen.push(`${at}: ${(r.share * 100).toFixed(0)}%`);
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.join(' | ') : seen.join(', ') };
}));

// A2, A8: the phone Matchups names: no more than one in five cut on a phone, and none cut while the matrix leaves room at
// the card's right (a zoomed laptop's 720px window). Phones head the rows with logos (2026-11-22): the names are the key's.
group(() => check('matchups-row-names', 'At 375x667 and 390x844 (touch), at most 20% of the names in the Matchups key (the rows are logos) are cut, and at 1440x900 at 200% and 300% none is cut while the grid ends more than 48px short of the card\'s right edge', async () => {
  const bad = [], seen = [];
  for (const [w, h, z] of [[375, 667, 1], [390, 844, 1], [1440, 900, 2], [1440, 900, 3]]) {
    const p = await polishPage(w, h, { phone: z === 1, z });
    try {
      await polishGo(p, 'pairwise');
      const r = await p.evaluate(() => {
        const card = document.querySelector('#pairwise .card-chrome'); if (!card) return null;
        const names = [...card.querySelectorAll('[data-key-name]')].filter(e => e.getBoundingClientRect().width > 0);
        const cut = names.filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.closest('a').title);
        const cs = getComputedStyle(card), right = card.getBoundingClientRect().right - parseFloat(cs.paddingRight);
        const grid = Math.max(...[...card.querySelectorAll('table, [data-cell]')].map(e => e.getBoundingClientRect().right));
        return { n: names.length, cut, room: right - grid };
      });
      const at = `${w}x${h}${z > 1 ? `@${z * 100}%` : ''}`;
      if (!r || !r.n) { bad.push(`${at}: no row names`); continue; }
      if (z === 1 && r.cut.length > 0.2 * r.n) bad.push(`${at}: ${r.cut.length} of ${r.n} names cut (${r.cut.slice(0, 3).join(', ')})`);
      else if (z > 1 && r.cut.length && r.room > 48) bad.push(`${at}: ${r.cut.length} names cut (${r.cut.slice(0, 3).join(', ')}) with ${Math.round(r.room)}px free at the right`);
      else seen.push(`${at}: ${r.n - r.cut.length} of ${r.n} whole`);
    } finally { await p.close(); }
  }
  // A phone turned (fix-final #1): the names refit against the new window's cap, not the one before the turn, so each row
  // shows the form a page loaded at that size shows ('Cohere Comman…' after a turn upright where 'Command R7B' fits).
  const forms = p => p.evaluate(() => Object.fromEntries([...document.querySelectorAll('#pairwise [data-key-name]')].filter(a => a.getBoundingClientRect().width > 0).map(a => [a.title, a.textContent])));
  for (const [[w0, h0], [w1, h1]] of [[[844, 390], [390, 844]], [[390, 844], [844, 390]]]) {
    const fresh = await polishPage(w1, h1, { phone: true, script: true }), turned = await polishPage(w0, h0, { phone: true, script: true });
    try {
      for (const q of [fresh, turned]) await q.evaluate(() => { window.__stream.scripted = true; }); // one set of names on both
      await polishGo(fresh, 'pairwise'); await polishGo(turned, 'pairwise');
      await turned.setViewport({ width: w1, height: h1, isMobile: true, hasTouch: true, deviceScaleFactor: 1 }); await sleep(1500);
      await polishGo(turned, 'pairwise');
      const [a, b] = [await forms(fresh), await forms(turned)];
      const diff = Object.keys(a).filter(k => k in b && a[k] !== b[k]).map(k => `${k}: "${b[k]}", fresh "${a[k]}"`);
      if (!Object.keys(a).length) bad.push(`${w0}x${h0}→${w1}x${h1}: no row names`);
      else if (diff.length) bad.push(`${w0}x${h0}→${w1}x${h1}: ${diff.slice(0, 3).join('; ')}`);
      else seen.push(`${w0}x${h0}→${w1}x${h1}: ${Object.keys(a).length} names as fresh`);
    } finally { await fresh.close(); await turned.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.join(' | ') : seen.join(', ') };
}));

// Owner, 2026-11-15: "for the stats page, we just had one window taking up the screen. For example, trends, and then if I
// scroll a little bit down, I see profiles ... matchups", then About; and "when I click into trends, it actually kicks me
// out a few times". On a phone (touch) every stats part is a window of its own, reached by a swipe, and no tap or small
// swipe on a window (its card, the gutters beside it, the page under it) moves the page off it.
group(() => check('phone-stats-windows', 'At 390x844 and 375x667 with touch, from the Stats tab one swipe up at a time shows Trends, Profiles, Matchups, then About, each window\'s card filling the space between the top bar and the tab bar (85% at least); on each card window, taps on the gutters beside the card, on the page above and under it and inside it, and a 20px drag, leave the page on that window (no kick-out to an overview); on About the tab bar\'s Table tab (44px at least, no floating button) takes the page to the table\'s top', async () => {
  const bad = [], seen = [];
  const PARTS = ['Trends', 'Profiles', 'Matchups'];
  for (const [w, h] of [[390, 844], [375, 667]]) {
    const size = `${w}x${h}`, p = await newPage();
    await p.emulate({ viewport: { width: w, height: h, isMobile: true, hasTouch: true, deviceScaleFactor: 1 }, userAgent: (await browser.userAgent()) });
    try {
      await p.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 });
      await p.waitForFunction(() => [...document.querySelectorAll('h2')].some(e => e.textContent.trim() === 'Matchups') && document.querySelector('td[data-cell]') && document.querySelector('tbody tr'), { timeout: 90000 }).catch(() => {});
      await sleep(2500);
      // The window on screen: a stats card titled Trends, Profiles or Matchups, shown (no opacity 0 on the way up), fully
      // inside the window and at least 85% of the room between the bars; or About, at the window's top.
      const where = () => p.evaluate(PARTS => {
        const shown = e => { for (let a = e; a; a = a.parentElement) if (+getComputedStyle(a).opacity === 0 || getComputedStyle(a).visibility === 'hidden') return false; return true; };
        const top = [...document.querySelectorAll('div.fixed.top-0')].map(e => e.getBoundingClientRect()).find(b => b.height > 0)?.bottom ?? 0;
        const nav = document.querySelector('nav[aria-label=Sections]').getBoundingClientRect().top;
        const room = nav - top;
        const cards = [...document.querySelectorAll('h2')].filter(e => PARTS.includes(e.textContent.trim())).map(e => ({ t: e.textContent.trim(), c: e.closest('.card-chrome') })).filter(x => x.c && shown(x.c))
          .map(x => ({ t: x.t, b: x.c.getBoundingClientRect() })).filter(x => x.b.width > 0 && x.b.top >= top - 1 && x.b.bottom <= nav + 1 && x.b.height >= 0.85 * room);
        const about = document.querySelector('section[aria-label=About]')?.getBoundingClientRect();
        const b = cards[0]?.b;
        return { at: cards.length === 1 ? cards[0].t : about && Math.abs(about.top) < 2 ? 'About' : cards.length ? cards.map(c => c.t).join('+') : 'none', card: b && { l: b.left, r: b.right, t: b.top, b: b.bottom }, top, nav, y: Math.round(scrollY) };
      }, PARTS);
      // `rest`: the finger stays still before it lifts (a drag, not a flick: a flick's speed pages on its own).
      // After the finger lifts, the page is read once it has come to rest (scrollY and the window on screen unchanged for
      // 300 ms, 6 s at most), not at a fixed time: beside other lanes the snap can still be moving at 1.4 s.
      // Returns how long the gesture took to deliver (12 moves 16 ms apart: about 200 ms on an idle machine).
      const settle = async () => { await sleep(1400); let last = null; for (let t = 0, same = 0; t < 6000 && same < 3; t += 100) { const r = JSON.stringify(await where()); same = r === last ? same + 1 : 0; last = r; await sleep(100); } };
      const swipe = async (y0, y1, rest = 0, x = w / 2) => { const t0 = Date.now(); await p.touchscreen.touchStart(x, y0); for (let i = 1; i <= 12; i++) { await p.touchscreen.touchMove(x, y0 + ((y1 - y0) * i) / 12); await sleep(16); } await sleep(rest); await p.touchscreen.touchEnd(); const took = Date.now() - t0 - rest; await settle(); return took; };
      await p.evaluate(() => [...document.querySelectorAll('nav[aria-label=Sections] button')].find(b => b.textContent.trim() === 'Stats').click());
      await sleep(2000);
      const order = [];
      for (const want of [...PARTS, 'About']) {
        const from = (await where()).at, took = await swipe(h * 0.85, h * 0.12);
        let r = await where();
        // A flick the machine delivered at under half its speed (a stalled lane) is not the gesture this tests; when the
        // page stayed put after one, the flick is given again, once.
        if (r.at === from && took > 400) { seen.push(`${size}: the flick to ${want} took ${took} ms, given again`); await swipe(h * 0.85, h * 0.12); r = await where(); }
        order.push(r.at);
        if (r.at !== want) { bad.push(`${size}: swiped to ${r.at}, want ${want}`); continue; }
        if (want === 'About') break;
        // Taps around and on the card, then a short swipe: still on this window.
        const c = r.card, taps = [[4, (c.t + c.b) / 2, 'left gutter'], [w - 4, (c.t + c.b) / 2, 'right gutter'], [w / 2, (c.t + r.top) / 2, 'above'], [w / 2, (c.b + r.nav) / 2, 'under'], [w / 2, (c.t + c.b) / 2, 'inside'], [w / 2, c.t + 16, 'header']];
        for (const [x, y, what] of taps) {
          if (y <= r.top + 1 || y >= r.nav - 1) continue; // no page there to tap
          await p.touchscreen.tap(x, y); await sleep(1300);
          const now = await where();
          if (now.at !== want) { bad.push(`${size}: a tap ${what} the ${want} card moved the page to ${now.at}`); break; }
        }
        await swipe(h / 2, h / 2 - 20, 300); await sleep(300);
        const after = await where();
        if (after.at !== want) bad.push(`${size}: a 20px drag on ${want} moved the page to ${after.at}`);
      }
      // On About, the back-to-the-table control: the tab bar's Table tab (no floating button over the content: fix-polish),
      // shown, 44px at least, and a tap brings the table's top back.
      const up = await p.evaluate(() => { const e = [...document.querySelectorAll('nav[aria-label=Sections] button')].find(b => b.textContent.trim() === 'Table'), b = e?.getBoundingClientRect(); return b && { x: b.left + b.width / 2, y: b.top + b.height / 2, w: b.width, h: b.height, shown: +getComputedStyle(e).opacity > 0.9 && b.bottom <= innerHeight + 1 }; });
      if (!up || !up.shown || up.w < 44 || up.h < 44) bad.push(`${size}: no back-to-the-table control on About${up ? ` (${Math.round(up.w)}x${Math.round(up.h)}${up.shown ? '' : ', hidden'})` : ''}`);
      else {
        await p.touchscreen.tap(up.x, up.y); await sleep(2000);
        const back = await p.evaluate(() => ({ y: Math.round(scrollY), current: document.querySelector('nav[aria-label=Sections] [aria-current=page]')?.textContent.trim() }));
        if (back.y > 1 || back.current !== 'Table') bad.push(`${size}: back to the table left the page at ${back.y}px, tab ${back.current}`);
        else order.push('Table (back to top)');
      }
      seen.push(`${size}: ${order.join(' → ')}`);
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.join(' | ') : seen.join(' | ') };
}));

// The table's amounts in chips or in big blinds (owner 2026-11-08: "a toggle view if someone cares about looking at the
// game by big blinds versus just the absolute size of the stack"). One switch in the header's status row, kept across a
// reload. Every amount on the table screen follows it in one format: seat stacks and actions, bets, the pot, Profits &
// Losses (bare, its unit in the panel's header) and the reasoning panel's action; the model's own words stay as written.
// Text only: the locked sizes never move (seats 200x128, 250x160 at 1870x1200; the table 1000px), and big blinds wrap,
// clip or cut short nothing that chips leave whole, phones included. Bets and a raise are scripted (scriptStream).
group(() => check('table-positions', 'Each seat\'s badge is the position the engine sent for it (the name the model is told), in one of the nine engine names\' own colours with a full name, and it moves with the button on the next deal', async () => {
  const p = await scriptedTable(1440, 900), bad = [], seen = [];
  const NAMES = ['BTN', 'SB', 'BB', 'UTG', 'UTG+1', 'MP', 'MP+1', 'HJ', 'CO'];
  const read = () => p.evaluate(() => ({ want: window.__stream.last.players.map(q => q.position ?? ''),
    got: [...document.querySelectorAll('td [data-seat]')].map(e => { const b = e.querySelector('[data-position]'); return { seat: +e.dataset.seat, text: b?.textContent.trim() ?? '', title: b?.title ?? '', grey: !!b?.className.includes('bg-gray-600') }; }) }));
  const test = async when => {
    const { want, got } = await read();
    seen.push(`${when}: ${want.join(' ')}`);
    if (got.length !== want.length) bad.push(`${when}: ${got.length} seats drawn for ${want.length} players`);
    for (const g of got) {
      if (g.text !== want[g.seat]) bad.push(`${when}: seat ${g.seat} shows '${g.text}', the engine sent '${want[g.seat]}'`);
      if (g.text && !NAMES.includes(g.text)) bad.push(`${when}: seat ${g.seat}: '${g.text}' is not an engine name`);
      if (g.text && (g.grey || !g.title || g.title === g.text)) bad.push(`${when}: seat ${g.seat}: '${g.text}' has ${g.grey ? 'the grey fallback' : 'no full name'}`);
    }
  };
  try {
    // Dealt from the engine's last state (its hand_start ends any draw for the button, which hides the badges).
    await p.evaluate(() => window.__stream.deal()); await sleep(1500);
    await test('deal');
    await p.evaluate(() => window.__stream.deal()); await sleep(1500);
    await test('next deal');
  } finally { await p.close(); }
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : seen.join(' | ') };
}));

group(() => check('table-shot-clock', 'The shot clock shows the turn\'s budgetMs - elapsedMs from the stream (a viewer who joins mid-turn sees the time really left) and counts down; with no budgetMs there is no clock', async () => {
  const p = await scriptedTable(1440, 900), bad = [], seen = [];
  const read = () => p.evaluate(() => { const c = document.querySelector('[data-clock]'); return c && !c.closest('.invisible') ? parseInt(c.textContent, 10) : null; });
  const think = (budgetMs, elapsedMs) => p.evaluate((budgetMs, elapsedMs) => { const s = window.__stream; s.scripted = true;
    s.feed({ type: 'llm_thinking', payload: { turn: 1, playerIdx: 2, playerName: s.last.players[2].name, budgetMs, elapsedMs } }); }, budgetMs, elapsedMs);
  const near = (got, want) => got !== null && Math.abs(got - want) <= 1;
  try {
    for (const [budget, elapsed] of [[45000, 0], [45000, 20480], [30000, 0]]) {
      await think(budget, elapsed); await sleep(300);
      const want = Math.ceil((budget - elapsed) / 1000), now = await read();
      await sleep(2200);
      const later = await read();
      seen.push(`${budget}/${elapsed}: ${now}s, then ${later}s`);
      if (!near(now, want)) bad.push(`budgetMs ${budget}, elapsedMs ${elapsed}: shows ${now ?? 'no clock'}, want ${want}s`);
      if (!near(later, want - 2)) bad.push(`budgetMs ${budget}, elapsedMs ${elapsed}: 2.2 s later shows ${later ?? 'no clock'}, want ${want - 2}s`);
    }
    await think(undefined, undefined); await sleep(1300);
    const none = await read();
    seen.push(`no budget: ${none ?? 'no clock'}`);
    if (none !== null) bad.push(`no budgetMs: a ${none}s clock is shown`);
  } finally { await p.close(); }
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : seen.join('; ') };
}));

group(() => check('table-no-turn-glow', 'The seat on the clock glows; once the hand is complete no seat does, through the next-hand pause', async () => {
  const p = await scriptedTable(1440, 900), seen = [];
  const glowing = () => p.evaluate(() => [...document.querySelectorAll('td [data-seat].border-animation')].map(e => +e.dataset.seat));
  try {
    await p.evaluate(() => window.__stream.bets()); await sleep(1000);
    const during = await glowing();
    await p.evaluate(() => window.__stream.end(8000)); await sleep(500);
    const after = await glowing();
    await sleep(3000);
    const later = await glowing();
    seen.push(`seat 3 acting: [${during}]`, `hand complete: [${after}]`, `3.5 s into the pause: [${later}]`);
    return { pass: during.length === 1 && during[0] === 3 && !after.length && !later.length, detail: seen.join('; ') };
  } finally { await p.close(); }
}));

group(() => check('table-notice-says-why', 'Closed for the day or at the daily call cap, the felt says which, and when the table reopens in the viewer\'s time and how long that is, inside the window at 1440x900 and 390x844; no next-hand countdown; the card goes when the table runs again', async () => {
  const bad = [], seen = [];
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    const p = await scriptedTable(w, h);
    // The card on screen (the page keeps a felt per layout; the other one is not drawn).
    const card = () => p.evaluate(() => {
      const e = [...document.querySelectorAll('[data-felt-cards] [role=status]')].find(x => x.getBoundingClientRect().width > 0), b = e?.getBoundingClientRect();
      return { text: e?.innerText.replace(/\s+/g, ' ').trim() ?? null, inside: !!b && b.left >= 0 && b.right <= innerWidth, countdown: /Next hand in/.test(document.body.innerText) };
    });
    try {
      await p.evaluate(() => window.__stream.end(1500)); await sleep(2500);
      for (const [kind, message, headline] of [['closed', 'The table is closed.', 'Table closed.'], ['cap', 'Daily LLM call limit reached.', 'Daily LLM call limit reached.']]) {
        // Reopens 13h 30m (and a little) from now, as the engine's RFC3339 reopensAt.
        const want = await p.evaluate((kind, message) => {
          const at = new Date(Date.now() + (13 * 60 + 30) * 60000 + 20000);
          window.__stream.feed({ type: 'table_notice', payload: { kind, message, reopensAt: at.toISOString() } });
          return `Reopens at ${new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(at)} your time (in 13h 30m).`;
        }, kind, message);
        await sleep(800);
        const r = await card(), tag = `${w}x${h} ${kind}`;
        seen.push(`${tag}: '${r.text}'`);
        if (!r.text?.startsWith(headline) || !r.text.includes(want)) bad.push(`${tag}: '${r.text}', want '${headline}' and '${want}'`);
        if (r.text && !r.inside) bad.push(`${tag}: the card runs past the window`);
        if (r.countdown) bad.push(`${tag}: a next-hand countdown is shown`);
      }
      await p.evaluate(() => window.__stream.feed({ type: 'table_notice', payload: { kind: '', message: '' } })); await sleep(800);
      const after = await card();
      if (after.text !== null) bad.push(`${w}x${h} after the table runs again: '${after.text}' still shown`);
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : seen.join('; ') };
}));

// A hand saved while Trends replays stretches the chart to the new hand count (an axis tween, overtakes not counted while
// it runs). It cleared the splashes as a Skip does: every one in flight vanished in one frame, and the queued were dropped.
group(() => check('history-splash-survives-hand', 'A hand saved while Trends replays leaves the overtake splashes in flight: none vanishes with its dots still out', async () => {
  const p = await scriptedTable(1440, 900);
  try {
    const e = await engineStats(p);
    if (!e) return { pass: false, detail: 'no engine stream seen' };
    await goto(p, 'race'); await sleep(2000);
    await clickText(p, 'Skip'); await sleep(1000);
    await p.evaluate(() => {
      window.__replaySpeed = 4; const log = window.__splash = { cut: 0, gone: 0, tween: false };
      new MutationObserver(ms => { for (const m of ms) for (const n of m.removedNodes) if (n.dataset?.burst != null && log.armed) { log.gone++; if (n.childElementCount) log.cut++; } }).observe(document.body, { childList: true, subtree: true });
      const plot = () => [...document.querySelectorAll('[data-plot]')].find(x => x.getBoundingClientRect().width > 0);
      const f = () => { if (log.armed && plot()?.dataset.live == null) log.tween = true; requestAnimationFrame(f); }; requestAnimationFrame(f);
    });
    if (!await clickText(p, 'Replay')) return { pass: false, detail: 'no Replay button' };
    await p.evaluate(() => { window.__replaySpeed = 1; });
    // A splash on screen, then the next hand's stats (its count one up), as the engine sends them.
    const flying = await p.waitForFunction(() => document.querySelector('[data-burst]'), { timeout: 20000 }).then(() => true, () => false);
    if (!flying) return { pass: false, detail: 'no splash in 20 s of replay' };
    // The stream held first, then the engine's stats read again: read at the start, the live table had often dealt a
    // hand since, the page already had that count, and "one up" was no change (no tween: the check tested nothing).
    await p.evaluate(() => { window.__stream.scripted = true; });
    const { models, ...envelope } = (await engineStats(p))?.stats ?? e.stats;
    await p.evaluate(m => { window.__splash.armed = true; window.__stream.feed(m); },
      { type: 'stats', payload: { ...envelope, scope: { ...envelope.scope, hands: envelope.scope.hands + 1 }, model_names: models.map(m => m.name), changed: [] } });
    await sleep(1500);
    const r = await p.evaluate(() => window.__splash);
    return { pass: r.tween && !r.cut, detail: `${r.tween ? 'the axis retweened' : 'no axis tween seen (nothing tested)'}; ${r.gone} splashes ended, ${r.cut} of them with their dots still out` };
  } finally { await p.close(); }
}));

group(() => check('table-reason-empty', 'An action that came with no reason still shows in the reasoning panel (its label and the action), and is announced', async () => {
  const p = await scriptedTable(1440, 900);
  try {
    await p.evaluate(() => { const s = window.__stream, q = s.last.players[2]; s.scripted = true;
      s.feed({ type: 'llm_thinking', payload: { turn: 1, playerIdx: 2, playerName: q.name, budgetMs: 45000, elapsedMs: 0 } });
      s.feed({ type: 'llm_action', payload: { turn: 1, playerIdx: 2, playerName: q.name, action: 'CALL', amount: 10, reason: '' } }); });
    await sleep(800);
    const r = await p.evaluate(() => { const live = [...document.querySelectorAll('p.sr-only[aria-live]')].find(e => e.closest('.h-\\[100px\\]'));
      const panel = live?.parentElement; return { text: panel ? panel.innerText.replace(/\s+/g, ' ').trim() : null, said: live?.textContent ?? '' }; });
    const ok = !!r.text && /Reasoning/i.test(r.text) && /CALL/.test(r.text) && /call/.test(r.said);
    return { pass: ok, detail: `panel: '${r.text}'; announced: '${r.said}'` };
  } finally { await p.close(); }
}));

group(() => check('history-timeline-fetches', 'Thirty hands of stats events fetch the replay timeline at most twice (every 25 hands, not after every hand), and every synced card\'s last hand is still the stream\'s hand count', async () => {
  const p = await scriptedTable(1440, 900), urls = [];
  try {
    const e = await engineStats(p);
    if (!e) return { pass: false, detail: 'no engine stream seen' };
    await sleep(1500);
    p.on('request', r => { if (/\/api\/stats\/timeline/.test(r.url())) urls.push(r.url()); });
    const base = e.stats.scope.hands, { models, ...envelope } = e.stats;
    for (let h = base + 1; h <= base + 30; h++) {
      await p.evaluate(m => { window.__stream.scripted = true; window.__stream.feed(m); },
        { type: 'stats', payload: { ...envelope, scope: { ...envelope.scope, hands: h }, model_names: models.map(m => m.name), changed: [] } });
      await sleep(150);
    }
    await sleep(2500);
    const ends = await p.evaluate(() => [...new Set([...document.querySelectorAll('[data-sync-hand]')].map(e => +e.dataset.syncHand))]);
    const ok = urls.length <= 2 && ends.length > 0 && ends.every(h => h === base + 30);
    return { pass: ok, detail: `hands ${base + 1}-${base + 30}: ${urls.length} timeline fetches; synced cards end at ${ends.join(', ') || 'none'}` };
  } finally { await p.close(); }
}));

group(() => check('table-bb-toggle', 'A Chips/BB switch in the status row turns every amount on the table screen (stacks, actions, bets, pot, P&L, the reasoning action) into big blinds and back, the model\'s words aside; kept across a reload; no size changes, nothing newly cut, wrapped or clipped', async () => {
  const bad = [], seen = [];
  const fmt = (chips, bb, unit) => { const v = chips / bb; return v.toLocaleString('en-US', { maximumFractionDigits: v < 100 ? 1 : 0 }) + (unit ? ' BB' : ''); };
  // The switch's two buttons (null without it), and every visible amount with its chips (data-chips) and its place.
  const read = () => {
    const group = document.querySelector('[role=group][aria-label="Amounts in"]');
    const btn = t => group && [...group.querySelectorAll('button')].find(b => b.textContent.trim() === t);
    const sec = document.querySelector('section[data-screen]'), vis = e => e.getBoundingClientRect().width > 0;
    const box = e => { const r = e.getBoundingClientRect(); return `${Math.round(r.width * 10) / 10}x${Math.round(r.height * 10) / 10}`; };
    // Line boxes: a rect that starts below the line before it starts a new one (mixed sizes on one line stay one line).
    const lines = e => { const r = document.createRange(); r.selectNodeContents(e); let n = 0, low = -Infinity; for (const c of [...r.getClientRects()].filter(c => c.width > 0).sort((a, b) => a.top - b.top)) { if (c.top >= low - 1) { n++; low = c.bottom; } else low = Math.max(low, c.bottom); } return n; };
    const clipped = e => { const r = e.getBoundingClientRect(); for (let a = e.parentElement; a && a !== sec; a = a.parentElement) { if (getComputedStyle(a).overflowX === 'visible') continue; const b = a.getBoundingClientRect(); if (r.left < b.left - 1 || r.right > b.right + 1) return true; } return false; };
    return {
      // Beside the sound switch: the status row's on desktop, the phone bar's (its controls' row) on a phone, where only the
      // phone bar is mounted now (lib/layout: one layout's tree).
      ok: !!(btn('Chips') && btn('BB')) && !!group.parentElement.closest('div')?.querySelector('button[data-sound]'),
      pressed: group && btn('BB')?.getAttribute('aria-pressed') === 'true',
      amounts: [...sec.querySelectorAll('[data-chips]')].filter(vis).map(e => ({
        chips: +e.dataset.chips, text: (e.getAttribute('aria-label')?.replace(/^Pot /, '') ?? e.textContent).trim().replace(/^[+−-]/, ''),
        // A seat's first amount is its stack; any after it is the seat's own bet line (BET 35, RAISE 35; desktop: a phone
        // seat has none, its action is a moment's bubble). The felt's bets show on phones too, on the oval (owner 2026-11-14).
        where: e.closest('[data-seat]') ? (e === e.closest('[data-seat]').querySelector('[data-chips]') ? 'seat' : 'seat bet') : e.closest('[data-bet]') ? 'bet' : e.closest('ol') ? 'pnl' : e.hasAttribute('aria-label') ? 'pot' : e.closest('[data-pot]') ? 'collected' : 'reasoning',
        lines: lines(e), clipped: clipped(e),
      })),
      unit: !!sec.querySelector('[data-unit]'),
      // The model's words: the desktop's reasoning panel, or a phone's caption (the only one mounted there now).
      words: [...sec.querySelectorAll('p, [data-caption] > span:last-child')].map(e => e.textContent).find(t => t.includes('Raising to')) ?? '',
      seats: [...new Set([...sec.querySelectorAll('td.w-\\[200px\\]')].map(td => `${td.offsetWidth}x${td.offsetHeight}`))],
      cell: sec.querySelector('td.w-\\[200px\\]') && box(sec.querySelector('td.w-\\[200px\\]')), // desktop only: a phone mounts no grid
      table: sec.querySelector('table')?.offsetWidth,
      boxes: [...sec.querySelectorAll('[data-seat], table, ol, h2')].filter(vis).map(box).concat([...sec.children].map(box)),
      // Text cut short with an ellipsis (kept on the page to tell which only BB cuts).
      cut: (window.__cut = [...sec.querySelectorAll('*')].filter(e => vis(e) && getComputedStyle(e).textOverflow === 'ellipsis' && e.scrollWidth > e.clientWidth + 1)).length,
    };
  };
  for (const [w, h] of [[1440, 790], [1870, 1200], [390, 844]]) {
    const size = `${w}x${h}`, p = await scriptedTable(w, h), phone = phoneAt(w, h);
    try {
      await p.evaluate(() => window.__stream.bets());
      await sleep(2000); // the reasoning panel types the model's words
      const bb = await p.evaluate(() => window.__stream.last.stakes?.bigBlind || 10);
      // Both modes from one state (the engine's messages are held back): chips, then big blinds, a frame after each click.
      const m = await p.evaluate(async read => {
        read = eval(`(${read})`);
        const frame = () => new Promise(r => requestAnimationFrame(() => setTimeout(r, 50)));
        const click = t => [...document.querySelectorAll('[role=group][aria-label="Amounts in"] button')].find(b => b.textContent.trim() === t)?.click();
        if (!read().ok) return null;
        click('Chips'); await frame(); const chips = read(), cut = new Set(window.__cut);
        click('BB'); await frame(); const big = read();
        return { chips, big, newlyCut: window.__cut.filter(e => !cut.has(e)).map(e => e.textContent.trim().slice(0, 24)) };
      }, read.toString());
      if (!m) { bad.push(`${size}: no Chips/BB switch beside the sound switch`); continue; }
      const { chips, big, newlyCut } = m;
      for (const [mode, r] of [['chips', chips], ['BB', big]]) {
        for (const a of r.amounts) {
          const want = mode === 'chips' ? a.chips.toLocaleString('en-US') : fmt(a.chips, bb, a.where !== 'pnl');
          if (a.text !== want) bad.push(`${size} ${mode}: ${a.where} ${a.chips} shows "${a.text}", not "${want}"`);
        }
        if (phone) continue; // the phone layout has no grid
        // seat-size's tolerance: the grid's rows round to 128 or 129 on some windows, in either mode.
        if (r.seats.some(c => { const [cw, ch] = c.split('x').map(Number); return Math.abs(cw - 200) > 1 || Math.abs(ch - 128) > 2; })) bad.push(`${size} ${mode}: seat cells ${r.seats.join(', ')}`);
        if (r.table !== 1000) bad.push(`${size} ${mode}: table ${r.table}px`);
      }
      // The same amounts in the same order in both modes: what only big blinds wrap or clip.
      big.amounts.forEach((a, i) => {
        const c = chips.amounts[i];
        if (a.lines > (c?.lines ?? 1)) bad.push(`${size} BB: ${a.where} "${a.text}" wraps`);
        if (a.clipped && !c?.clipped) bad.push(`${size} BB: ${a.where} "${a.text}" is clipped`);
      });
      const where = new Set(big.amounts.map(a => a.where));
      for (const k of ['seat', 'bet', 'pot', 'pnl', 'reasoning']) if (!where.has(k)) bad.push(`${size}: no ${k} amount to check`);
      if (!big.unit || chips.unit) bad.push(`${size}: Profits & Losses header unit ${chips.unit ? 'shown in chips' : 'missing in BB'}`);
      if (!/Raising to 35\b/.test(big.words)) bad.push(`${size}: the model's words changed in BB ("${big.words.slice(0, 40)}")`);
      const moved = big.boxes.filter((b, i) => b !== chips.boxes[i]).length;
      if (moved || big.boxes.length !== chips.boxes.length) bad.push(`${size}: ${moved} boxes changed size in BB`);
      if (w === 1870 && big.cell !== '250x160') bad.push(`${size}: seat cell drawn ${big.cell}, not 250x160`);
      if (newlyCut.length) bad.push(`${size}: cut short only in BB: ${newlyCut.join(', ')}`);
      // Kept: a reload opens in big blinds.
      await p.reload({ waitUntil: 'domcontentloaded', timeout: 120000 });
      await p.waitForFunction(() => document.querySelector('[data-seat]'), { timeout: 120000 });
      await sleep(1500);
      const kept = await p.evaluate(read);
      const stacks = kept.amounts.filter(a => a.where === 'seat');
      if (!kept.pressed || !stacks.length || stacks.some(a => !a.text.endsWith(' BB'))) bad.push(`${size}: BB not kept across a reload (${stacks[0]?.text})`);
      seen.push(`${size}: ${big.amounts.length} amounts (${[...where].join(', ')}), e.g. ${big.amounts.slice(0, 3).map(a => `${a.chips}→${a.text}`).join(', ')}${phone ? '' : `; seat cells ${big.seats}, drawn ${big.cell} in both`}`);
      await p.evaluate(() => [...document.querySelectorAll('[role=group][aria-label="Amounts in"] button')].find(b => b.textContent.trim() === 'Chips')?.click());
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.slice(0, 6).join(' | ') : seen.join(' | ') };
}));

// The tables overview (?tables=1, lib/tableSwitches): the landing shows every table the engine runs, a click zooms one into
// the stage exactly where the page without the switch draws it, and Back, Esc and the edges move between them.
const TABLE_SIZES = [[1440, 790], [1280, 720]];
const deskBox = p => p.evaluate(() => { const b = document.querySelector('.stage-zoom [data-desk-table]').getBoundingClientRect(); return [b.left, b.top, b.width, b.height]; });
const cellsOf = p => p.evaluate(() => [...document.querySelectorAll('[data-overview-cell]')].map(a => {
  const t = a.querySelector('[data-small-table]'), d = t?.querySelector('[data-desk-table]'), r = d?.getBoundingClientRect();
  const lab = a.querySelector('[data-cell-label] > span'), item = a.closest('[data-overview-item]');
  return { key: a.dataset.overviewCell, name: a.getAttribute('aria-label'), label: lab?.textContent ?? '', text: a.textContent, bottom: item.getBoundingClientRect().bottom, right: item.getBoundingClientRect().right, seats: t?.querySelectorAll('[data-seat]').length ?? 0,
    sx: r && r.width / d.offsetWidth, sy: r && r.height / d.offsetHeight, w: d?.offsetWidth, lod: d?.dataset.lod, panel: !!item.querySelector('[data-box="pnl"], [data-overview-pnl], [data-pnl-row]'),
    labelBottom: lab?.parentElement.getBoundingClientRect().bottom, tableTop: t?.getBoundingClientRect().top };
}));
group(() => check('tables-overview-shows-all', 'With ?tables=1 at 1440x790 and 1280x720 the landing shows every table the engine runs, in its order, each a link named by its stakes and depth, labelled on one line over its table with stakes and depth, its table the 1000px desktop table drawn at one scale both ways with its seats and seen from far away (data-lod=far), no Profits & Losses with it, all inside the first screen with no scroll', async () => {
  const bad = [], seen = [];
  for (const [w, h] of TABLE_SIZES) {
    const p = await scriptedTable(w, h, false, 'tables=1');
    try {
      const keys = await p.evaluate(() => window.__stream.keys()), cells = await cellsOf(p), size = `${w}x${h}`;
      const scroll = await p.evaluate(() => [document.documentElement.scrollWidth > innerWidth, scrollY]);
      if (cells.map(c => c.key).join() !== keys.join()) bad.push(`${size}: cells ${cells.map(c => c.key)} for tables ${keys}`);
      for (const c of cells) {
        const [, sb, bb, depth] = c.key.match(/^(\d+)-(\d+)-(\d+)bb$/) ?? [];
        if (c.name !== `Table ${sb}/${bb}, ${depth} bb`) bad.push(`${size} ${c.key}: named '${c.name}'`);
        if (c.label !== `${sb}/${bb} · ${depth} bb` || !(c.labelBottom <= c.tableTop + 0.5)) bad.push(`${size} ${c.key}: label '${c.label}' (its foot ${c.labelBottom}, the table's top ${c.tableTop})`);
        if (c.w !== 1000 || !c.sx || Math.abs(c.sx - c.sy) > 0.003 || c.lod !== 'far') bad.push(`${size} ${c.key}: table ${c.w}px drawn at ${c.sx?.toFixed(3)} x ${c.sy?.toFixed(3)}, lod ${c.lod}`);
        if (c.seats < 6) bad.push(`${size} ${c.key}: ${c.seats} seats`);
        if (c.panel) bad.push(`${size} ${c.key}: a Profits & Losses panel with it`);
        if (c.bottom > h || c.right > w) bad.push(`${size} ${c.key}: runs past the window (${Math.round(c.right)}, ${Math.round(c.bottom)})`);
      }
      if (scroll[0] || scroll[1]) bad.push(`${size}: the page scrolled ${scroll}`);
      seen.push(`${size}: ${cells.map(c => `${c.label.replace(/\s+/g, ' ')} at ${c.sx?.toFixed(3)}`).join('; ')}`);
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : seen.join(' | ') };
}));
// The tables are the picture: the grid fills the first screen between the header and the Stats button (no band over 48px
// above or below it, no scroll) at the common laptop window sizes, for 4 tables (TABLES_N, the engine's TABLES, for the
// others); at 1440x790 each of the four small tables, with no Profits & Losses beside it any more, is at least 32% of the
// window wide (it was 31% with the panels); every piece of overview text is on one line.
group(() => check('tables-fill-screen', 'With ?tables=1 at 1280x720, 1440x790, 1440x900 and 1728x1117 the overview grid fills the first screen: no band over 48px between the header and the grid or between the grid and the Stats button, no page scroll; at 1440x790 each small table is at least 32% of the window wide; every overview text is on one line', async () => {
  const bad = [], seen = [];
  for (const [w, h] of [[1280, 720], [1440, 790], [1440, 900], [1728, 1117]]) {
    const p = await scriptedTable(w, h, false, 'tables=1');
    try {
      await sleep(800);
      const r = await p.evaluate(() => {
        const g = document.querySelector('[data-overview-grid]').getBoundingClientRect(), main = document.querySelector('.stage-zoom').parentElement;
        const head = main.previousElementSibling.getBoundingClientRect();
        const stats = [...document.querySelectorAll('button')].find(b => /^Stats/.test(b.textContent.trim()) && !b.closest('[data-overview]')).getBoundingClientRect();
        const tables = [...document.querySelectorAll('[data-overview-cell] [data-small-table]')].map(e => e.getBoundingClientRect().width);
        const texts = [...document.querySelectorAll('[data-overview] span')].filter(e => !e.closest('[data-small-table]') && getComputedStyle(e).visibility !== 'hidden' && e.textContent.trim() && e.getClientRects().length)
          .filter(e => { const lh = parseFloat(getComputedStyle(e).lineHeight) || 18; return e.getBoundingClientRect().height > lh * 1.5 || e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflow !== 'visible'; }).map(e => e.textContent.trim().slice(0, 24));
        return { above: g.top - head.bottom, below: stats.top - g.bottom, tables, texts, scroll: [document.documentElement.scrollWidth > innerWidth, scrollY, document.querySelector('[data-overview]').scrollHeight > document.querySelector('[data-overview]').clientHeight + 1] };
      });
      const size = `${w}x${h}`, n = +(process.env.TABLES_N || 4);
      if (r.above > 48 || r.below > 48 || r.above < 0 || r.below < 0) bad.push(`${size}: bands ${Math.round(r.above)} above, ${Math.round(r.below)} below`);
      if (r.scroll.some(Boolean)) bad.push(`${size}: scroll ${r.scroll}`);
      if (r.tables.length !== n) bad.push(`${size}: ${r.tables.length} tables (want ${n})`);
      if (w === 1440 && h === 790 && n === 4 && r.tables.some(t => t < 0.32 * w)) bad.push(`${size}: tables ${r.tables.map(Math.round)} px across (want ${0.32 * w} or more)`);
      if (r.texts.length) bad.push(`${size}: text over one line: ${r.texts.join(', ')}`);
      seen.push(`${size}: bands ${Math.round(r.above)}/${Math.round(r.below)}, tables ${r.tables.map(Math.round).join(',')}`);
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : seen.join(' | ') };
}));
// The owner's review of the overview: centred, no all-tables column, nothing drawn under the legibility floor, the far
// table's seats drawn as their logos only (no name, stack, status or bet amount) but each named for screen readers.
const OVERVIEW_SIZES = [[1280, 720], [1440, 790], [1440, 900], [1728, 1117]];
group(() => check('tables-grid-centred', 'With ?tables=1 at 1280x720, 1440x790, 1440x900 and 1728x1117 the overview grid is centred across the window within 2px', async () => {
  const bad = [], seen = [];
  for (const [w, h] of OVERVIEW_SIZES) {
    const p = await scriptedTable(w, h, false, 'tables=1');
    try {
      const r = await p.evaluate(() => {
        const items = [...document.querySelectorAll('[data-overview-item]')].map(e => e.getBoundingClientRect());
        return { l: Math.min(...items.map(b => b.left)), r: Math.max(...items.map(b => b.right)), win: document.documentElement.clientWidth };
      });
      const off = (r.l + r.r) / 2 - r.win / 2;
      if (Math.abs(off) > 2) bad.push(`${w}x${h}: the grid's middle is ${off.toFixed(1)}px off the window's`);
      seen.push(`${w}x${h}: ${Math.round(r.l)}..${Math.round(r.r)} (off ${off.toFixed(1)})`);
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : seen.join(' | ') };
}));
group(() => check('tables-no-all-tables', 'With ?tables=1 at 1440x790 there is no all-tables Profits & Losses and no "All tables" control on the overview: no [data-all-tables], no "All tables" text in the overview, no visible "All tables" button', async () => {
  const p = await scriptedTable(1440, 790, false, 'tables=1');
  try {
    const r = await p.evaluate(() => [document.querySelectorAll('[data-all-tables]').length, /all tables/i.test(document.querySelector('[data-overview]')?.textContent ?? ''),
      [...document.querySelectorAll('button, a')].filter(b => /all tables/i.test(b.textContent) && b.getClientRects().length && getComputedStyle(b).visibility !== 'hidden' && +getComputedStyle(b).opacity > 0.05).length]);
    return { pass: !r[0] && !r[1] && !r[2], detail: `${r[0]} all-tables panels, ${r[1] ? '' : 'no '}"All tables" text, ${r[2]} visible "All tables" buttons` };
  } finally { await p.close(); }
}));
// Seen from far away a small table fades the text too small to read (names, stacks, statuses, position letters, bet
// amounts, the countdown; the pot's amount where under 11px) and grows its logos and hole cards in place: what shows is
// 11px or more, logos 24px or more, hole cards 22px wide or more, each pair inside its seat box and clear of its logo.
// Card faces are judged by the card's size (a rank on a 22px card is about 8px), not as text.
const OVERVIEW_LOD = () => {
  const out = { small: [], names: [], texts: 0, logos: [], holes: [], boards: [], out: [], touch: [], pots: [] };
  const names = new Set(window.__stream.last.players.map(q => q.name));
  const seen = e => { let o = 1; for (let x = e; x && !x.matches('[data-overview]'); x = x.parentElement) { const c = getComputedStyle(x); o *= +c.opacity; if (c.visibility === 'hidden' || c.display === 'none') return 0; } return o; };
  const walk = document.createTreeWalker(document.querySelector('[data-overview]'), NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const e = n.parentElement, t = n.textContent.trim();
    if (!t || !e.getClientRects().length || e.closest('[aria-hidden=true]') || seen(e) < 0.05) continue;
    const c = getComputedStyle(e), col = c.color.match(/[\d.]+/g); if (col?.length === 4 && +col[3] < 0.05) continue;
    const d = e.closest('[data-small-table]')?.querySelector('[data-desk-table]'), z = d ? d.getBoundingClientRect().width / d.offsetWidth : 1, px = parseFloat(c.fontSize) * z;
    out.texts++;
    if (px < 10.95) out.small.push(`${t.slice(0, 16)} ${px.toFixed(1)}px`);
    if (e.closest('[data-small-table]') && names.has(t)) out.names.push(t);
    if (e.closest('[data-lod-pot]')) out.pots.push(px);
  }
  for (const seat of document.querySelectorAll('[data-small-table] [data-desk-seat]')) {
    const sb = seat.getBoundingClientRect(), logo = seat.querySelector('[data-lod-logo]')?.getBoundingClientRect(), cards = [...seat.querySelectorAll('[data-hole] [role=img]')].map(c => c.getBoundingClientRect());
    if (logo) out.logos.push(logo.width);
    for (const c of cards) {
      out.holes.push(c.width);
      if (c.left < sb.left - 0.5 || c.right > sb.right + 0.5 || c.top < sb.top - 0.5 || c.bottom > sb.bottom + 0.5) out.out.push('card');
      if (logo && c.left < logo.right + 1 && c.right > logo.left - 1 && c.top < logo.bottom + 1 && c.bottom > logo.top - 1) out.touch.push('card on logo');
    }
    if (logo && (logo.left < sb.left - 0.5 || logo.right > sb.right + 0.5 || logo.top < sb.top - 0.5 || logo.bottom > sb.bottom + 0.5)) out.out.push('logo');
    for (let i = 1; i < cards.length; i++) if (cards[i].left < cards[i - 1].right + 0.5) out.touch.push('cards overlap');
  }
  for (const c of document.querySelectorAll('[data-small-table] [data-felt-cards] [role=img]')) out.boards.push(c.getBoundingClientRect().width);
  return out;
};
group(() => check('tables-legibility', 'With ?tables=1 at 1280x720, 1440x790, 1440x900 and 1728x1117, mid-hand with bets out: no visible text in a small table or the overview under 11px (seat names, stacks, statuses, position letters, bet amounts faded out), every logo 24px or more, every hole card 22px wide or more, each inside its seat box, side by side, clear of its logo', async () => {
  const bad = [], seen = [];
  for (const [w, h] of OVERVIEW_SIZES) {
    const p = await scriptedTable(w, h, false, 'tables=1');
    try {
      await p.evaluate(() => window.__stream.bets());
      await sleep(600);
      const r = await p.evaluate(OVERVIEW_LOD);
      const size = `${w}x${h}`, min = a => (a.length ? Math.min(...a) : NaN);
      if (r.small.length) bad.push(`${size}: small text ${r.small.slice(0, 5).join(', ')}`);
      if (r.names.length) bad.push(`${size}: seat names drawn: ${r.names.slice(0, 3).join(', ')}`);
      if (!r.logos.length || min(r.logos) < 23.95) bad.push(`${size}: a logo ${min(r.logos).toFixed(1)}px`);
      if (!r.holes.length || min(r.holes) < 21.95) bad.push(`${size}: a hole card ${min(r.holes).toFixed(1)}px wide`);
      if (r.out.length || r.touch.length) bad.push(`${size}: ${[...new Set([...r.out.map(x => `${x} out of its seat`), ...r.touch])].join(', ')}`);
      seen.push(`${size}: ${r.texts} texts (pot ${r.pots.length ? `${min(r.pots).toFixed(1)}px` : 'faded'}), logos ${min(r.logos).toFixed(1)}px, hole cards ${min(r.holes).toFixed(1)}px, board ${r.boards.length ? min(r.boards).toFixed(1) + 'px' : '-'}`);
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : seen.join(' | ') };
}));
// The small table is the real table at its real proportions: each seat box, divided by the table's scale, is the
// single-table page's (place in the table and size), and no Profits & Losses is in the overview.
const seatGeometry = sel => document.querySelectorAll(sel).length && [...document.querySelectorAll(sel)].map(d => {
  const r = d.getBoundingClientRect(), z = r.width / d.offsetWidth;
  return [...d.querySelectorAll('[data-desk-seat]')].map(s => { const b = s.getBoundingClientRect(); return [(b.left - r.left) / z, (b.top - r.top) / z, b.width / z, b.height / z]; });
});
group(() => check('tables-real-proportions', 'With ?tables=1 at 1280x720, 1440x790, 1440x900 and 1728x1117 each small table\'s seat boxes, divided by its scale, equal the single-table page\'s seat boxes (place and size) within 1px, and no Profits & Losses or winnings element is in the overview', async () => {
  const bad = [], seen = [];
  for (const [w, h] of OVERVIEW_SIZES) {
    const plain = await scriptedTable(w, h), want = (await plain.evaluate(seatGeometry, '.stage-zoom [data-desk-table]').finally(() => plain.close()))[0];
    const p = await scriptedTable(w, h, false, 'tables=1');
    try {
      const got = await p.evaluate(seatGeometry, '[data-overview] [data-desk-table]');
      const pnl = await p.evaluate(() => document.querySelectorAll('[data-overview] :is([data-box="pnl"], [data-box^="pnl:"], [data-overview-pnl], [data-pnl-row], [data-testid*=pnl i], [data-testid*=winnings i], [aria-label^="Profits"])').length);
      let worst = 0;
      if (!got || !want) { bad.push(`${w}x${h}: no tables`); continue; }
      got.forEach((t, i) => { if (t.length !== want.length) bad.push(`${w}x${h} table ${i}: ${t.length} seats, the page ${want.length}`); t.forEach((b, j) => b.forEach((v, k) => { worst = Math.max(worst, Math.abs(v - (want[j]?.[k] ?? 1e9))); })); });
      if (worst > 1) bad.push(`${w}x${h}: a seat box ${worst.toFixed(2)}px off the page's`);
      if (pnl) bad.push(`${w}x${h}: ${pnl} P&L elements in the overview`);
      seen.push(`${w}x${h}: ${got.length} tables x ${want.length} seats, worst ${worst.toFixed(2)}px`);
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : seen.join(' | ') };
}));
group(() => check('tables-seat-names', 'With ?tables=1 at 1440x790 every seat of every small table keeps an accessible name, its model\'s (the accessibility tree: the seat\'s name, faded but not removed), and each table\'s link is named "Table SB/BB, N bb"', async () => {
  const p = await scriptedTable(1440, 790, false, 'tables=1');
  try {
    const names = await p.evaluate(() => window.__stream.last.players.map(q => q.name));
    const tree = await p.accessibility.snapshot({ interestingOnly: false });
    const links = [];
    let named = 0;
    const texts = (n, acc) => { if (n.name) acc.push(n.name); (n.children ?? []).forEach(c => texts(c, acc)); return acc; };
    const walk = n => { if (n.role === 'link' && /^Table /.test(n.name)) { links.push(n.name); const t = texts(n, []); named += names.filter(m => t.includes(m) || t.includes(`${m} logo`)).length; } else (n.children ?? []).forEach(walk); };
    walk(tree);
    const n = await p.evaluate(() => window.__stream.keys().length);
    return { pass: named >= n * names.length && links.length === n, detail: `${named} named seats (want ${n * names.length}), ${links.length} links (want ${n}): ${links.join(', ')}` };
  } finally { await p.close(); }
}));
// The header's status row: on the overview Live, the units and Sound are one group in the middle (the per-table items
// folded away); inside a table every item is where the page without the switch puts it.
const statusParts = p => p.evaluate(() => {
  const row = document.querySelector('[data-status-table]')?.parentElement ?? [...document.querySelectorAll('div')].find(d => d.querySelector('[role=group][aria-label="Amounts in"]') && /Live|Offline|Closed|Paused/.test(d.textContent) && d.className.includes('flex-wrap'));
  const box = e => { const b = e.getBoundingClientRect(); return [b.left, b.top, b.width]; };
  const live = row.firstElementChild, units = row.querySelector('[role=group][aria-label="Amounts in"]'), sound = row.lastElementChild;
  const title = document.querySelector('h1:not(.sr-only)').getBoundingClientRect();
  // The overview holds each per-table text at the widest table's (page.tsx's StatusRow `held`): what that adds to the row.
  const held = [...row.querySelectorAll('[data-status-hand] .inline-grid')].reduce((a, g) => a + g.getBoundingClientRect().width - g.firstElementChild.getBoundingClientRect().width, 0);
  // The screen's own zoom (fitStage's k, where it draws the screen as one picture): owner round 11's room for a table's
  // pills can draw a table's screen at another k than the landing's, so rows are compared in the screen's own px.
  const sec = document.querySelector('section[data-screen]'), k = sec.getBoundingClientRect().width / sec.offsetWidth || 1;
  return { live: box(live), units: box(units), sound: box(sound), win: 2 * (title.left + title.width / 2), mid: document.querySelector('[data-status-table]')?.getBoundingClientRect().width ?? null, held, k };
});
// A status part across, in the screen's own px from the window's middle (x, width): the same row at any k.
const ownPx = (s, k) => [(s[k][0] - s.win / 2) / s.k, s[k][2] / s.k];
group(() => check('tables-status-row', 'With ?tables=1 at 1440x790 and 1280x720: on the overview the status row\'s Live, Chips/BB and Sound are one group centred under the title within 2px with the per-table items folded to nothing; inside a table (after the zoom) Live, Chips/BB and Sound are within 1px of where the page without the switch draws them, but for the room the row holds for the widest table\'s hand number and stakes (so a slide moves nothing; tables-view-stable): the row is that much wider, half each side', async () => {
  const bad = [], seen = [];
  for (const [w, h] of TABLE_SIZES) {
    const size = `${w}x${h}`, plain = await scriptedTable(w, h);
    const want = await statusParts(plain).finally(() => plain.close());
    const p = await scriptedTable(w, h, false, 'tables=1');
    try {
      const o = await statusParts(p);
      const l = o.live[0], r = o.sound[0] + o.sound[2], off = (l + r) / 2 - o.win / 2;
      if (Math.abs(off) > 2 || o.mid > 0.5) bad.push(`${size} overview: group ${Math.round(l)}..${Math.round(r)} (${off.toFixed(1)} off the middle), per-table items ${o.mid}px`);
      await clickCenter(p, '[data-overview-cell="5-10-200bb"] [data-small-table]'); await sleep(1200);
      const t = await statusParts(p);
      // The held room: what the row grows by against the page's, which must be exactly the held texts' own.
      // Across only, in the screen's own px (ownPx): the room for a table's pills (owner round 11) may draw the table's
      // screen at another zoom and height than the landing's.
      const held = t.held / t.k, extra = (ownPx(t, 'units')[0] - ownPx(t, 'live')[0]) - (ownPx(want, 'units')[0] - ownPx(want, 'live')[0]);
      if (Math.abs(extra - held) > 1) bad.push(`${size} in a table: the row is ${extra.toFixed(1)}px wider than the page's, its held texts ${held.toFixed(1)}px`);
      const by = { live: -held / 2, units: held / 2, sound: held / 2 };
      for (const k of ['live', 'units', 'sound']) if (ownPx(t, k).some((v, i) => Math.abs(v - ownPx(want, k)[i] - (i ? 0 : by[k])) > 1)) bad.push(`${size} in a table: ${k} at ${ownPx(t, k).map(Math.round)}, the page's ${ownPx(want, k).map(Math.round)} (held room ${held.toFixed(1)}px)`);
      seen.push(`${size}: overview group ${Math.round(l)}..${Math.round(r)} (off ${off.toFixed(1)}); in a table units at ${Math.round(t.units[0])} (page ${Math.round(want.units[0])}, held room ${t.held.toFixed(1)}px)`);
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : seen.join(' | ') };
}));
// Owner, round 11: the overview and a table opened from it keep the room for the table's pills (the landing does not), so
// Stats is compared with a table's, where the overview zooms in to.
group(() => check('tables-stats-button', 'With ?tables=1 at 1280x720, 1440x790, 1440x900 and 1728x1117 the Stats button on the overview is the one inside a table opened from it (?tables=1&t=1-2-100bb), its box the same within 1px', async () => {
  const bad = [], seen = [];
  const statsBox = p => p.evaluate(() => { const b = [...document.querySelectorAll('button')].filter(b => /^Stats/.test(b.textContent.trim()) && b.getClientRects().length && getComputedStyle(b).visibility !== 'hidden'); return b.map(e => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; }); });
  for (const [w, h] of OVERVIEW_SIZES) {
    const plain = await scriptedTable(w, h, false, 'tables=1&t=1-2-100bb'), want = await statsBox(plain).finally(() => plain.close());
    const p = await scriptedTable(w, h, false, 'tables=1');
    try {
      const got = await statsBox(p);
      if (got.length !== 1 || want.length !== 1 || got[0].some((v, i) => Math.abs(v - want[0][i]) > 1)) bad.push(`${w}x${h}: ${JSON.stringify(got.map(b => b.map(Math.round)))} vs in 1/2 ${JSON.stringify(want.map(b => b.map(Math.round)))}`);
      seen.push(`${w}x${h}: ${got[0]?.map(Math.round)}`);
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : seen.join(' | ') };
}));
group(() => check('tables-zoom-lands', 'With ?tables=1 at 1440x790 and 1280x720, a click on the 5/10 cell ends with the table box a load of ?tables=1&t=5-10-200bb draws (within 1px; owner round 11: a table shown from the overview keeps the room for its pills, the landing does not) and ?t=5-10-200bb in the URL; Esc, then Back after another click, return to the overview with no ?t', async () => {
  const bad = [], seen = [];
  for (const [w, h] of TABLE_SIZES) {
    const size = `${w}x${h}`, plain = await scriptedTable(w, h, false, 'tables=1&t=5-10-200bb');
    const want = await deskBox(plain).finally(() => plain.close());
    const p = await scriptedTable(w, h, false, 'tables=1');
    try {
      const open = async () => { await clickCenter(p, '[data-overview-cell="5-10-200bb"] [data-small-table]'); await sleep(1200); };
      await open();
      const got = await deskBox(p), url = await p.evaluate(() => location.search);
      if (got.some((v, i) => Math.abs(v - want[i]) > 1)) bad.push(`${size}: landed at ${got.map(Math.round)}, a load of the table draws ${want.map(Math.round)}`);
      if (!/[?&]t=5-10-200bb\b/.test(url)) bad.push(`${size}: URL ${url}`);
      for (const [how, back] of [['Esc', () => p.keyboard.press('Escape')], ['Back', () => p.goBack()]]) {
        if (how === 'Back') await open();
        await back(); await sleep(1200);
        const r = await p.evaluate(() => [document.querySelectorAll('[data-overview-cell]').length, location.search, getComputedStyle(document.querySelector('.stage-zoom')).visibility]);
        if (!r[0] || /[?&]t=/.test(r[1]) || r[2] !== 'hidden') bad.push(`${size} ${how}: ${r[0]} cells, URL ${r[1]}, stage ${r[2]}`);
      }
      seen.push(`${size}: landed at ${got.map(v => Math.round(v * 10) / 10)} (page ${want.map(v => Math.round(v * 10) / 10)})`);
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : seen.join(' | ') };
}));
group(() => check('tables-edges', 'With ?tables=1&t=25-50-500bb at 1280x720, 1440x790, 1440x900 and 1728x1117, by default: an arrow button for every neighbour in the overview grid (named "Go to table …"), each as tall as the Stats button, none over a seat, a bet, the sidebar, the reasoning panel, the header, the Stats button or another button, every one at least 8px inside the window, no faded edge; "All tables" at the page\'s top-left (16,16) and About at its top-right (the page box\'s right edge, 16px down), neither cut, both clear of the header\'s text, one About link; every pill (arrows, Stats, All tables, About) the same height and type size; the table\'s box the one 1/2 draws (within 1px: the room for the pills is the same in every table). In 1/2 (a table below): its pill centred under the table, Stats where the overview draws it (within 1px). At 1440x790 and 1280x720 with edges=live and edges=outline the faded edges show instead (the table faded, or a tab with its label), none over those. Every way: a click on the right one moves to 100/200 (?t=100-200-100bb), and ← back to 25/50', async () => {
  const bad = [], seen = [];
  const runs = [...[[1280, 720], [1440, 790], [1440, 900], [1728, 1117]].map(s => [...s, 'buttons']), ...TABLE_SIZES.flatMap(s => ['live', 'outline'].map(v => [...s, v]))];
  const plainBox = {};
  for (const [w, h, variant] of runs) {
    const size = `${w}x${h} ${variant}`, buttons = variant === 'buttons';
    // The table's box: the one every table opened from the overview draws (owner, round 11: the room for its pills is
    // kept whatever its neighbours), here 1/2's.
    if (buttons) { const plain = await scriptedTable(w, h, false, 'tables=1&t=1-2-100bb'); plainBox[size] = await deskBox(plain).finally(() => plain.close()); }
    const p = await scriptedTable(w, h, false, `tables=1&t=25-50-500bb${buttons ? '' : `&edges=${variant}`}`);
    try {
      await sleep(700);
      const r = await p.evaluate(sel => {
        const box = e => { const b = e.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom]; };
        const meets = (a, b) => a[0] < b[2] - 0.5 && b[0] < a[2] - 0.5 && a[1] < b[3] - 0.5 && b[1] < a[3] - 0.5;
        const main = document.querySelector('.stage-zoom').parentElement;
        const stats = [...document.querySelectorAll('section[data-screen] button')].find(b => /^Stats/.test(b.textContent.trim()));
        const keep = [...document.querySelectorAll('.stage-zoom [data-seat], .stage-zoom [data-bet], #phone-stats, [data-reasoning]'), ...[...main.parentElement.children].slice(0, [...main.parentElement.children].indexOf(main)).filter(e => e.offsetHeight), stats, ...document.querySelectorAll('[data-all-tables-button], [data-about-pill]')];
        const els = [...document.querySelectorAll(sel)];
        return {
          stats: stats.getBoundingClientRect().height, faded: document.querySelectorAll('[data-edge]').length,
          edges: els.map(e => ({ dir: e.dataset.edge ?? e.dataset.tableNav, tab: e.dataset.edgeTab !== undefined, name: e.getAttribute('aria-label'), h: e.getBoundingClientRect().height, w: e.getBoundingClientRect().width, vertical: getComputedStyle(e).writingMode !== 'horizontal-tb',
            out: (([l, t, r, b]) => l < 8 - 0.5 || t < 8 - 0.5 || r > Math.min(document.documentElement.clientWidth, document.documentElement.getBoundingClientRect().right) - 8 + 0.5 || b > innerHeight - 8 + 0.5)(box(e)), font: getComputedStyle(e).fontSize,
            // Not cut by anything round it (a clipping parent): its four inner corners are its own.
            cut: (([l, t, r, b]) => [[l + 4, (t + b) / 2], [r - 4, (t + b) / 2], [(l + r) / 2, t + 4], [(l + r) / 2, b - 4]].some(([x, y]) => !e.contains(document.elementFromPoint(x, y))))(box(e)),
            over: [...keep, ...els.filter(o => o !== e)].filter(k => meets(box(e), box(k))).map(k => k.dataset.seat ?? k.dataset.tableNav ?? (k === stats ? 'Stats' : k.id || k.className.slice(0, 20))) })),
          pills: [stats, ...document.querySelectorAll('[data-all-tables-button], [data-about-pill]')].map(e => ({ h: e.getBoundingClientRect().height, font: getComputedStyle(e).fontSize, name: e.textContent.trim() })),
          corners: (() => { const a = document.querySelector('[data-all-tables-button]')?.getBoundingClientRect(), b = document.querySelector('[data-about-pill]')?.getBoundingClientRect();
            const head = [...main.parentElement.children].slice(0, [...main.parentElement.children].indexOf(main)).flatMap(x => [...x.querySelectorAll('h1, p, button, a, span, [role=group]')]).filter(x => x.getClientRects().length && !x.closest('[data-all-tables-button], [data-about-pill]') && x.offsetWidth < innerWidth * 0.8);
            const hit = r => r && head.filter(x => meets(box(x), [r.left, r.top, r.right, r.bottom])).map(x => x.textContent.trim().slice(0, 16));
            const sec = document.querySelector('section[data-screen]').getBoundingClientRect(), mine = (el, r) => r && [[r.left + 4, r.top + r.height / 2], [r.right - 4, r.top + r.height / 2]].every(([x, y]) => el.contains(document.elementFromPoint(x, y)));
            return { k: document.querySelector('section[data-screen]').getBoundingClientRect().width / document.querySelector('section[data-screen]').offsetWidth || 1, all: a && [a.left, a.top], about: b && [sec.right - b.right, b.top], cut: !mine(document.querySelector('[data-all-tables-button]'), a) || !mine(document.querySelector('[data-about-pill]'), b), hits: [...(hit(a) ?? []), ...(hit(b) ?? [])],
              abouts: [...document.querySelectorAll('a[href="/about"]')].filter(x => x.getClientRects().length && getComputedStyle(x).visibility !== 'hidden' && x.getBoundingClientRect().bottom < innerHeight).length };
          })(),
          back: (() => { const b = document.querySelector('[data-all-tables-button]')?.getBoundingClientRect(), pg = document.querySelector('[data-page]'), sec = document.querySelector('section[data-screen]');
            return b && { dx: b.left - (pg.getBoundingClientRect().left + parseFloat(getComputedStyle(pg).paddingLeft)), dy: b.top - (sec.getBoundingClientRect().top + parseFloat(getComputedStyle(sec).paddingTop)) }; })(),
        };
      }, buttons ? '[data-table-nav]' : '[data-edge]');
      // Every neighbour in the overview's grid (the hidden overview's cells: same row beside it, same column above and below).
      const want = await p.evaluate(() => {
        const cells = [...document.querySelectorAll('[data-overview-cell]')].map(a => { const b = a.getBoundingClientRect(); return { key: a.dataset.overviewCell, x: Math.round(b.left), y: Math.round(b.top) }; });
        const me = cells.find(c => c.key === new URLSearchParams(location.search).get('t')), xs = [...new Set(cells.map(c => c.x))].sort((a, b) => a - b), ys = [...new Set(cells.map(c => c.y))].sort((a, b) => a - b);
        const at = (dx, dy) => cells.find(c => c.x === xs[xs.indexOf(me.x) + dx] && c.y === ys[ys.indexOf(me.y) + dy]);
        return Object.entries({ left: at(-1, 0), right: at(1, 0), up: at(0, -1), down: at(0, 1) }).filter(([, c]) => c).map(([d]) => d).sort();
      });
      const got = r.edges.map(e => e.dir).sort();
      if (want.join() !== got.join()) bad.push(`${size}: neighbours ${want} but ${buttons ? 'buttons' : 'edges'} ${got}`);
      const right = r.edges.find(e => e.dir === 'right');
      if (!right || right.name !== (buttons ? 'Go to table 100/200, 100 bb' : 'Table 100/200, 100 bb')) bad.push(`${size}: right ${right?.name}`);
      for (const e of r.edges) if (e.over.length) bad.push(`${size}: the ${e.dir} ${buttons ? 'button' : 'edge'} covers ${e.over.join(', ')}`);
      if (buttons) {
        if (r.faded) bad.push(`${size}: ${r.faded} faded edges by default`);
        for (const e of r.edges) {
          const tall = e.vertical ? e.w : e.h;
          if (Math.abs(tall - r.stats) > 0.5) bad.push(`${size}: the ${e.dir} button is ${tall.toFixed(1)}px, Stats ${r.stats.toFixed(1)}px`);
          if (e.out) bad.push(`${size}: the ${e.dir} button is less than 8px inside the window`);
          if (e.cut) bad.push(`${size}: the ${e.dir} button is cut or covered`);
          if (e.font !== r.pills[0].font) bad.push(`${size}: the ${e.dir} button's type ${e.font}, Stats ${r.pills[0].font}`);
        }
        for (const q of r.pills) if (Math.abs(q.h - r.stats) > 0.5 || q.font !== r.pills[0].font) bad.push(`${size}: ${q.name} ${q.h.toFixed(1)}px tall, type ${q.font} (Stats ${r.stats.toFixed(1)}px, ${r.pills[0].font})`);
        const c = r.corners;
        // The screen's top padding, drawn smaller where the screen is drawn as one picture (fitStage's k).
        const top = 16 * c.k;
        if (!c.all || Math.abs(c.all[0] - 16) > 1 || Math.abs(c.all[1] - top) > 1) bad.push(`${size}: All tables at ${c.all?.map(Math.round)} (want 16,${Math.round(top)})`);
        if (!c.about || Math.abs(c.about[0]) > 1 || Math.abs(c.about[1] - top) > 1) bad.push(`${size}: About ${c.about?.map(Math.round)} from the page's top-right (want 0,${Math.round(top)})`);
        if (c.cut) bad.push(`${size}: a corner pill is cut or covered`);
        if (c.hits.length) bad.push(`${size}: a corner pill over the header's ${c.hits.join(', ')}`);
        if (c.abouts !== 1) bad.push(`${size}: ${c.abouts} About links on the first screen`);
        if (!r.back || Math.hypot(r.back.dx, r.back.dy) > 24) bad.push(`${size}: All tables ${r.back ? `${r.back.dx.toFixed(1)},${r.back.dy.toFixed(1)}px` : 'missing'} from the page's top-left content corner`);
        const got = await deskBox(p), wantBox = plainBox[size];
        if (got.some((v, i) => Math.abs(v - wantBox[i]) > 1)) bad.push(`${size}: table at ${got.map(Math.round)}, in 1/2 ${wantBox.map(Math.round)}`);
      }
      await clickCenter(p, buttons ? '[data-table-nav="right"]' : '[data-edge="right"]'); await sleep(1200);
      const moved = await p.evaluate(() => location.search);
      if (!/t=100-200-100bb/.test(moved)) bad.push(`${size}: after the right ${buttons ? 'button' : 'edge'}, URL ${moved}`);
      await p.keyboard.press('ArrowLeft'); await sleep(1200);
      const back = await p.evaluate(() => location.search);
      if (!/t=25-50-500bb/.test(back)) bad.push(`${size}: after ←, URL ${back}`);
      seen.push(`${size}: ${r.edges.map(e => `${e.dir}${e.tab ? ' (tab)' : ''}${e.vertical ? ' (on its side)' : ''} ${e.name}${buttons ? ` ${Math.round(e.w)}x${Math.round(e.h)}` : ''}`).join(', ')}${buttons ? `; Stats ${r.stats.toFixed(1)}px, All tables at +${r.back?.dx.toFixed(0)},+${r.back?.dy.toFixed(0)}` : ''}`);
    } finally { await p.close(); }
    if (!buttons) continue;
    // The table below (from 1/2): owner round 11, centred under the table (tables-pills-in-place judges its place); Stats
    // stays where it is on the overview (it no longer moves down under it).
    const statsOf = q => q.evaluate(() => { const b = document.querySelector('[data-stats-button]').getBoundingClientRect(); return [b.left, b.top, b.width, b.height]; });
    const ov = await scriptedTable(w, h, false, 'tables=1'), ovStats = await statsOf(ov).finally(() => ov.close());
    const q = await scriptedTable(w, h, false, 'tables=1&t=1-2-100bb');
    try {
      await sleep(900);
      const st = await statsOf(q), d = await q.evaluate(() => { const e = document.querySelector('[data-table-nav="down"]'); if (!e) return null; const b = e.getBoundingClientRect(), t = document.querySelector('.stage-zoom [data-desk-table]').getBoundingClientRect(); return [b.left, b.top, b.width, b.height, t.left + t.width / 2, t.bottom]; });
      if (!d) { bad.push(`${size} in 1/2: no button to the table below`); continue; }
      if (st.some((v, i) => Math.abs(v - ovStats[i]) > 1)) bad.push(`${size} in 1/2: Stats at ${st.map(Math.round)}, on the overview ${ovStats.map(Math.round)}`);
      if (Math.abs(d[0] + d[2] / 2 - d[4]) > 1 || d[1] < d[5] - 0.5) bad.push(`${size} in 1/2: down ${d.slice(0, 4).map(Math.round)} not centred under the table`);
      seen.push(`${size} in 1/2: down at ${d.slice(0, 2).map(Math.round)}, Stats ${st.slice(0, 2).map(Math.round)}`);
    } finally { await q.close(); }
    // In every table: no button cut by the page's edge or closer than 8px to the window's.
    for (const key of ['1-2-100bb', '5-10-200bb', '100-200-100bb']) {
      const k = await scriptedTable(w, h, false, `tables=1&t=${key}`);
      try {
        await sleep(900);
        const cut = await k.evaluate(() => [...document.querySelectorAll('[data-table-nav]')].filter(e => {
          const { left: l, top: t, right: r, bottom: b } = e.getBoundingClientRect(), edge = Math.min(document.documentElement.clientWidth, document.documentElement.getBoundingClientRect().right);
          return l < 7.5 || t < 7.5 || r > edge - 7.5 || b > innerHeight - 7.5 || [[l + 4, (t + b) / 2], [r - 4, (t + b) / 2]].some(([x, y]) => !e.contains(document.elementFromPoint(x, y)));
        }).map(e => e.dataset.tableNav));
        if (cut.length) bad.push(`${size} in ${key}: ${cut.join(', ')} cut or under 8px from the window's edge`);
      } finally { await k.close(); }
    }
  }
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : seen.join(' | ') };
}));
// Owner, round 9, fault 1: the right (and left) neighbour's pill was drawn on its side ([writing-mode:vertical-rl]).
const PILL_SIZES = [[1280, 720], [1440, 790], [1440, 900], [1728, 1117], [1000, 625]];
const TABLE_KEYS = ['1-2-100bb', '5-10-200bb', '25-50-500bb', '100-200-100bb'];
group(() => check('tables-pills-horizontal', 'Inside every table opened from the overview (?tables=1&t=KEY, each of the four) at 1280x720, 1440x790, 1440x900, 1728x1117 and 1000x625: no pill of the first screen (the arrows, All tables, About, Stats) nor anything in one has a writing mode other than horizontal-tb or a rotating transform, and every pill is wider than it is tall', async () => {
  const bad = [], seen = [];
  for (const [w, h] of PILL_SIZES) for (const key of TABLE_KEYS) {
    const p = await scriptedTable(w, h, false, `tables=1&t=${key}`);
    try {
      await p.waitForFunction(() => document.querySelector('[data-table-nav]'), { timeout: 30000 }).catch(() => {});
      await sleep(900);
      const r = await p.evaluate(() => {
        const turned = x => {
          const cs = getComputedStyle(x);
          if (cs.rotate && cs.rotate !== 'none') return true;
          const t = cs.transform; if (!t || t === 'none') return false;
          const v = t.match(/\(([^)]+)\)/)[1].split(',').map(Number);
          return t.startsWith('matrix3d') ? Math.abs(v[1]) > 1e-3 || Math.abs(v[4]) > 1e-3 : Math.abs(v[1]) > 1e-3 || Math.abs(v[2]) > 1e-3;
        };
        return [...document.querySelectorAll('section[data-screen] [data-pill]')].filter(e => e.getClientRects().length).map(e => {
          const b = e.getBoundingClientRect(), all = [e, ...e.querySelectorAll('*')];
          return { name: e.dataset.tableNav ? `${e.dataset.tableNav} "${e.textContent.trim()}"` : e.textContent.trim(), w: b.width, h: b.height, round: e.dataset.pillForm === 'round',
            vertical: all.filter(x => getComputedStyle(x).writingMode !== 'horizontal-tb').length, turned: all.filter(turned).length };
        });
      });
      const arrows = r.filter(q => /^(left|right|up|down) /.test(q.name));
      if (!arrows.length) bad.push(`${w}x${h} ${key}: no arrow pill`);
      for (const q of r) {
        if (q.vertical) bad.push(`${w}x${h} ${key}: ${q.name} has ${q.vertical} element(s) in a vertical writing mode`);
        if (q.turned) bad.push(`${w}x${h} ${key}: ${q.name} has ${q.turned} rotated element(s)`);
        // An arrow-only round pill (owner round 11, at the tightest sizes) is a circle: as wide as tall.
        if (!(q.round ? q.w >= q.h - 0.5 : q.w > q.h)) bad.push(`${w}x${h} ${key}: ${q.name} is ${q.w.toFixed(1)}x${q.h.toFixed(1)} (not wider than tall)`);
      }
      seen.push(`${w}x${h} ${key}: ${arrows.map(q => `${q.name} ${Math.round(q.w)}x${Math.round(q.h)}`).join(', ')}`);
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.slice(0, 30).join('; ') : seen.join(' | ') };
}));

// Owner, round 11: more tables than the engine's four, so a table has four neighbours. MORE_TABLES copies the engine
// snapshot's first table under every supported key the engine lacks (lib/tableSet's priority order: 100 bb at every
// stake, then 200, 500, 1000 bb), its stakes, stacks and pot in that key's big blind, up to `n` tables. The copies are
// still (no later message names them); the engine's own tables play on. Live tables, so each has its arrows.
const MORE_TABLES = n => {
  const KEYS = [100, 200, 500, 1000].flatMap(d => [[1, 2], [5, 10], [25, 50], [100, 200]].map(([sb, bb]) => `${sb}-${bb}-${d}bb`));
  const Real = window.EventSource;
  window.EventSource = class extends Real {
    set onmessage(fn) {
      super.onmessage = e => {
        let m = null; try { m = JSON.parse(e.data); } catch { return fn(e); }
        if (m.type === 'snapshot' && m.payload?.tables) {
          const t = m.payload.tables, first = t[Object.keys(t)[0]];
          for (const k of KEYS) {
            if (Object.keys(t).length >= n) break;
            if (t[k] || !first) continue;
            const [sb, bb, d] = k.match(/^(\d+)-(\d+)-(\d+)bb$/).slice(1).map(Number), st = first.state, f = bb / (st.stakes?.bigBlind || bb);
            t[k] = { ...first, key: k, startingStack: d * bb, turn: null, turnApplied: false, state: { ...st, stakes: { smallBlind: sb, bigBlind: bb }, pot: Math.round(st.pot * f),
              players: st.players.map(q => ({ ...q, stack: Math.round(q.stack * f), currentBet: Math.round(q.currentBet * f) })) } };
          }
          return fn(new MessageEvent('message', { data: JSON.stringify(m), lastEventId: e.lastEventId }));
        }
        fn(e);
      };
    }
    get onmessage() { return super.onmessage; }
  };
};
// A page with `n` live tables at a window size (`fine`: desktop Chrome's fine pointer and scrollbars, deskPage), on `query`.
const moreTablesAt = async (w, h, query, { fine = false, n = 16 } = {}) => {
  const p = fine ? await deskPage(w, h) : await newPage();
  if (!fine) await p.setViewport({ width: w, height: h });
  if (n > 4) await p.evaluateOnNewDocument(MORE_TABLES, n);
  await p.goto(`${BASE}/${withQuery(query)}`, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await p.waitForFunction(() => document.querySelector('.stage-zoom [data-desk-table] [data-seat]'), { timeout: 120000 });
  await p.waitForFunction(q => !/[?&]t=/.test(q) || document.querySelector('[data-table-nav]'), { timeout: 30000 }, query).catch(() => {});
  await sleep(2000);
  return p;
};
// The overview's cells as drawn (live and shells), row by row (by their tops), each row left to right; and each one's
// neighbours on the grid as drawn: left and right in its row; up and down the cell of the row above or below nearest
// across (two as near: the left one). With `live`, only the live tables (a shell is no way in).
const GRID_AS_DRAWN = () => {
  const cells = [...document.querySelectorAll('[data-overview-cell], [data-overview-shell]')].filter(e => e.getClientRects().length).map(e => {
    const b = e.getBoundingClientRect();
    return { key: e.dataset.overviewCell ?? e.dataset.overviewShell, live: e.dataset.overviewCell !== undefined, x: (b.left + b.right) / 2, y: Math.round(b.top), label: e.querySelector('[data-cell-label] span')?.textContent.trim() };
  });
  const ys = [...new Set(cells.map(c => c.y))].sort((a, b) => a - b);
  const rows = ys.map(y => cells.filter(c => Math.abs(c.y - y) < 2).sort((a, b) => a.x - b.x));
  const nb = {};
  rows.forEach((row, r) => row.forEach((c, j) => {
    const near = other => other?.length ? other.reduce((a, o) => (Math.abs(o.x - c.x) < Math.abs(a.x - c.x) - 1 ? o : a)) : null;
    nb[c.key] = { left: row[j - 1] ?? null, right: row[j + 1] ?? null, up: near(rows[r - 1]), down: near(rows[r + 1]) };
    for (const d of Object.keys(nb[c.key])) nb[c.key][d] = nb[c.key][d] && { key: nb[c.key][d].key, live: nb[c.key][d].live, label: nb[c.key][d].label };
  }));
  return { order: rows.flat().map(c => c.key), live: cells.filter(c => c.live).map(c => c.key), rows: rows.map(r => r.map(c => c.key)), nb, mode: document.querySelector('[data-overview]')?.dataset.overviewRows };
};
// Every pill round the table and what it must clear, as drawn.
const PILLS_AS_DRAWN = () => {
  const box = e => { const b = e.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom]; };
  const shown = e => e && e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden';
  const turned = x => {
    const cs = getComputedStyle(x);
    if (cs.rotate && cs.rotate !== 'none') return true;
    const t = cs.transform; if (!t || t === 'none') return false;
    const v = t.match(/\(([^)]+)\)/)[1].split(',').map(Number);
    return t.startsWith('matrix3d') ? Math.abs(v[1]) > 1e-3 || Math.abs(v[4]) > 1e-3 : Math.abs(v[1]) > 1e-3 || Math.abs(v[2]) > 1e-3;
  };
  const sec = document.querySelector('section[data-screen]'), stage = document.querySelector('.stage-zoom'), main = stage.parentElement;
  const table = stage.querySelector('[data-desk-table]'), side = stage.querySelector('#phone-stats'), reason = stage.querySelector('[data-reasoning]');
  const pills = [...document.querySelectorAll('[data-table-nav]')].filter(shown).map(e => ({ dir: e.dataset.tableNav, form: e.dataset.pillForm, text: e.textContent.trim(), name: e.getAttribute('aria-label'), title: e.title, b: box(e),
    vertical: [e, ...e.querySelectorAll('*')].some(x => getComputedStyle(x).writingMode !== 'horizontal-tb'), turned: [e, ...e.querySelectorAll('*')].some(turned) }));
  const parts = [];
  const add = (name, e) => { if (shown(e)) parts.push({ name, b: box(e) }); };
  add('the table', table); add('Profits & Losses', side.children[0]); add('the API usage', side.children[1]); add('the reasoning panel', reason);
  // The header (the screen's children before the stage): each text run as drawn, its controls.
  const head = [...sec.children].slice(0, [...sec.children].indexOf(main));
  for (const k of head) {
    const walk = document.createTreeWalker(k, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      if (!n.textContent.trim() || n.parentElement.closest('[data-pill], [data-session-progress]') || !shown(n.parentElement) || +getComputedStyle(n.parentElement).opacity === 0) continue;
      const rg = document.createRange(); rg.selectNodeContents(n);
      for (const b of rg.getClientRects()) if (b.width > 0.5) parts.push({ name: `header text "${n.textContent.trim().slice(0, 24)}"`, b: [b.left, b.top, b.right, b.bottom] });
    }
    for (const c of k.querySelectorAll('button, a, [role=group], [role=switch]')) if (!c.closest('[data-pill]')) add(`header control "${c.textContent.trim().slice(0, 16)}"`, c);
  }
  // Today's session line: its box whether or not it is shown (hidden while the table has no hours, as the local engine
  // runs it; shown in production, in that box).
  const sp = sec.querySelector('[data-session-progress]');
  if (sp?.getClientRects().length) parts.push({ name: 'the session line', b: box(sp) });
  add('Stats', sec.querySelector('[data-stats-button]')); add('About', sec.querySelector('[data-about-pill]')); add('All tables', sec.querySelector('[data-all-tables-button]'));
  return { T: box(table), S: box(side), R: box(reason), ST: box(stage), pills, parts, cw: document.documentElement.clientWidth, ih: innerHeight, form: document.documentElement.dataset.navForm ?? null };
};
// The four judgements of a pill's place: up over the table, down under it (over the reasoning panel or under the stage),
// left at its left, right at the right of Profits & Losses; centred on the cross axis within 8px.
const judgePills = (tag, r, bad) => {
  const [tl, tt, tr, tb] = r.T, cx = (tl + tr) / 2, cy = (tt + tb) / 2;
  const meets = (a, b) => Math.min(a[2], b[2]) - Math.max(a[0], b[0]) > 0.5 && Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > 0.5;
  for (const q of r.pills) {
    const [l, t, rr, b] = q.b, mx = (l + rr) / 2, my = (t + b) / 2, name = `${q.dir} "${q.text || q.title}"`;
    if (q.dir === 'up' && !(b <= tt + 0.5 && Math.abs(mx - cx) <= 8)) bad.push(`${tag}: ${name} not centred above the table (${q.b.map(Math.round)}; table ${r.T.map(Math.round)})`);
    if (q.dir === 'down' && !(t >= tb - 0.5 && Math.abs(mx - cx) <= 8 && (b <= r.R[1] + 0.5 || t >= r.ST[3] - 0.5))) bad.push(`${tag}: ${name} not centred below the table (${q.b.map(Math.round)}; table ${r.T.map(Math.round)}, reasoning top ${Math.round(r.R[1])})`);
    if (q.dir === 'left' && !(rr <= tl + 0.5 && Math.abs(my - cy) <= 8)) bad.push(`${tag}: ${name} not at the table's left, centred (${q.b.map(Math.round)}; table ${r.T.map(Math.round)})`);
    if (q.dir === 'right' && !(l >= r.S[2] - 0.5 && Math.abs(my - cy) <= 8)) bad.push(`${tag}: ${name} not right of Profits & Losses, centred on the table (${q.b.map(Math.round)}; P&L right ${Math.round(r.S[2])})`);
    if (q.vertical || q.turned) bad.push(`${tag}: ${name} not horizontal`);
    if (l < -0.5 || t < -0.5 || rr > r.cw + 0.5 || b > r.ih + 0.5) bad.push(`${tag}: ${name} outside the window`);
    // Its label: the full "stakes · depth", the stakes alone (compact) or none (round); the full one its name and title.
    const want = q.title.replace(' · ', ', ');
    if (!/ · \d+ bb$/.test(q.title) || q.name !== `Go to table ${want}`) bad.push(`${tag}: ${name} named "${q.name}", title "${q.title}"`);
    const okText = q.form === 'full' ? q.text === q.title : q.form === 'compact' ? q.text === q.title.split(' · ')[0] : q.form === 'round' ? q.text === '' : false;
    if (!okText) bad.push(`${tag}: ${name} reads "${q.text}" as a ${q.form} pill`);
    for (const x of r.parts) if (meets(q.b, x.b)) bad.push(`${tag}: ${name} over ${x.name}`);
    for (const o of r.pills) if (o !== q && q.dir < o.dir && meets(q.b, o.b)) bad.push(`${tag}: ${name} over the ${o.dir} pill`);
  }
};
const PLACE_SIZES = [...PILL_SIZES.map(([w, h]) => [w, h, '', false]), [1152, 720, ' (125%)', true], [960, 600, ' (150%)', true], [720, 450, ' (200%)', true], [480, 300, ' (300%)', true]];
group(() => check('tables-pills-in-place', 'With 16 live tables, inside a table with four neighbours and one with two (opened from the overview) at 1280x720, 1440x790, 1440x900, 1728x1117 and 1000x625 and at browser zoom 125%, 150%, 200% and 300% of 1440x900 (desktop Chrome): the up pill above the table, the down pill below it (over the reasoning panel or under the stage), the left pill at the table\'s left and the right pill at the right of Profits & Losses, each centred on the table within 8px on the cross axis, reading across, whole inside the window, named and titled "stakes · depth" (its text that, the stakes alone when compact, none when round), and none over the table, a panel, the header\'s text and controls, the status row, today\'s session line (its box, shown or not), Stats, About, All tables or another pill; the stage\'s and the table\'s boxes the same (within 0.5px) in the table with four neighbours and the one with two', async () => {
  const bad = [], seen = [];
  for (const [w, h, z, fine] of PLACE_SIZES) {
    const size = `${w}x${h}${z}`;
    const o = await moreTablesAt(w, h, 'tables=1', { fine });
    let four = null, two = null;
    try {
      await o.waitForFunction(() => document.querySelectorAll('[data-overview-cell]').length >= 16, { timeout: 30000 }).catch(() => {});
      const g = await o.evaluate(GRID_AS_DRAWN), count = k => Object.values(g.nb[k]).filter(Boolean).length;
      four = g.order.find(k => count(k) === 4); two = g.order.find(k => count(k) === 2);
      if (!four || !two) { bad.push(`${size}: the grid (${g.rows.map(r => r.length).join('+')}) has no table with ${four ? 'two' : 'four'} neighbours`); continue; }
    } finally { await o.close(); }
    const boxes = {};
    for (const key of [four, two]) {
      const p = await moreTablesAt(w, h, `tables=1&t=${key}`, { fine });
      try {
        const r = await p.evaluate(PILLS_AS_DRAWN);
        const tag = `${size} in ${key}`;
        if (r.pills.length !== (key === four ? 4 : 2)) bad.push(`${tag}: ${r.pills.length} pills (${r.pills.map(q => q.dir)})`);
        judgePills(tag, r, bad);
        boxes[key] = [...r.ST, ...r.T];
        seen.push(`${tag}: ${r.pills.map(q => `${q.dir} ${q.form} ${Math.round(q.b[2] - q.b[0])}x${Math.round(q.b[3] - q.b[1])}`).join(', ')}`);
      } finally { await p.close(); }
    }
    if (boxes[four] && boxes[two] && boxes[four].some((v, i) => Math.abs(v - boxes[two][i]) > 0.5)) bad.push(`${size}: the stage and table at ${boxes[four].map(Math.round)} with four neighbours, ${boxes[two].map(Math.round)} with two`);
  }
  return { pass: !bad.length, detail: bad.length ? bad.slice(0, 40).join('; ') : seen.join(' | ') };
}));
// Owner, round 11: the overview reads by stakes (1/2, 5/10, 25/50, 100/200), then starting stack (100, 200, 500, 1000
// bb), left to right, top to bottom, the live tables among the shells; which tables a draft of N has is the priority rule
// (100 and 200 bb at every stake, then 500, then 1000 bb). The arrows round a table are its neighbours on that grid.
const PRIORITY = [100, 200, 500, 1000].flatMap(d => [[1, 2], [5, 10], [25, 50], [100, 200]].map(([sb, bb]) => `${sb}-${bb}-${d}bb`));
const byStakes = (a, b) => { const [x, y] = [a, b].map(k => k.match(/^(\d+)-(\d+)-(\d+)bb$/).slice(1).map(Number)); return x[1] - y[1] || x[2] - y[2]; };
group(() => check('tables-order', 'The overview (?tables=1, the engine\'s four tables) and its drafts ?shells=5 to 16 at 1440x900 (10 and 16 also at 1280x720 and 1728x1117) draw their tables by stakes, then starting stack, left to right and top to bottom, the live tables among the shells; the tables of a draft of N are the engine\'s and the first of the supported tables in priority order; with 16 live tables, and with ?shells=10, the arrows of a corner, an edge and an inner table are its neighbours on the grid as drawn (a shell none), and an arrow key goes to that neighbour', async () => {
  const bad = [], seen = [];
  const runs = [[1440, 900, 0], ...Array.from({ length: 12 }, (_, i) => [1440, 900, i + 5]), [1280, 720, 10], [1280, 720, 16], [1728, 1117, 10], [1728, 1117, 16]];
  for (const [w, h, n] of runs) {
    const p = await moreTablesAt(w, h, n ? `tables=1&shells=${n}` : 'tables=1', { n: 4 });
    try {
      await p.waitForFunction(n => document.querySelectorAll('[data-overview-cell], [data-overview-shell]').length >= (n || 4), { timeout: 30000 }, n).catch(() => {});
      const g = await p.evaluate(GRID_AS_DRAWN), live = await p.evaluate(() => [...document.querySelectorAll('[data-overview-cell]')].map(e => e.dataset.overviewCell));
      const want = [...live, ...PRIORITY.filter(k => !live.includes(k))].slice(0, Math.max(n, live.length)).sort(byStakes);
      const tag = `${w}x${h} ${n ? `shells=${n}` : 'tables=1'}`;
      if (g.order.join() !== want.join()) bad.push(`${tag}: drawn ${g.order.join(' ')}, want ${want.join(' ')}`);
      seen.push(`${tag}: ${g.rows.map(r => r.length).join('+')} (${g.mode})`);
    } finally { await p.close(); }
  }
  // The arrows: every neighbour on the grid as drawn that is a live table, and only those; an arrow key goes there.
  for (const [w, h, n, q] of [[1440, 900, 16, 'tables=1'], [1280, 720, 16, 'tables=1'], [1440, 900, 4, 'tables=1&shells=10']]) {
    const o = await moreTablesAt(w, h, q, { n });
    let g;
    try { await o.waitForFunction(() => document.querySelectorAll('[data-overview-cell]').length >= 4, { timeout: 30000 }).catch(() => {}); g = await o.evaluate(GRID_AS_DRAWN); } finally { await o.close(); }
    const isLive = k => g.live.includes(k), count = k => Object.values(g.nb[k]).filter(x => x?.live).length;
    // A corner (the first), an edge (three live neighbours) and an inner table (four), where the grid has them.
    const picks = [...new Set([g.order.find(isLive), g.order.find(k => isLive(k) && count(k) === 3), g.order.find(k => isLive(k) && count(k) === 4)])].filter(Boolean);
    for (const key of picks) {
      const p = await moreTablesAt(w, h, `${q}&t=${key}`, { n });
      try {
        const got = await p.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-table-nav]')].filter(e => e.getClientRects().length).map(e => [e.dataset.tableNav, e.title])));
        const want = Object.fromEntries(Object.entries(g.nb[key]).filter(([, x]) => x?.live).map(([d, x]) => [d, x.label]));
        const tag = `${w}x${h} ${q} in ${key}`;
        if (JSON.stringify(Object.entries(got).sort()) !== JSON.stringify(Object.entries(want).sort())) bad.push(`${tag}: arrows ${JSON.stringify(got)}, the grid's ${JSON.stringify(want)}`);
        const [d, x] = Object.entries(g.nb[key]).find(([, x]) => x?.live) ?? [];
        if (d) {
          await p.keyboard.press({ left: 'ArrowLeft', right: 'ArrowRight', up: 'ArrowUp', down: 'ArrowDown' }[d]); await sleep(1500);
          const t = await p.evaluate(() => new URLSearchParams(location.search).get('t'));
          if (t !== x.key) bad.push(`${tag}: ${d} arrow key went to ${t}, the grid's ${x.key}`);
        }
        seen.push(`${tag}: ${Object.keys(got).sort().join('/')}`);
      } finally { await p.close(); }
    }
  }
  return { pass: !bad.length, detail: bad.length ? bad.slice(0, 30).join('; ') : seen.join(' | ') };
}));
// Owner, round 11: About looked shorter than Stats. Their boxes as drawn (after every transform, CSS zoom and the
// stage's scale): the same height, width, font size, padding and radius; All tables and the way back the same height
// and font as Stats.
group(() => check('buttons-one-size', 'On the landing, inside a table opened from the overview and on the overview, at 1280x720, 1440x790, 1440x900, 1728x1117 and 1000x625 and at browser zoom 125%, 150%, 200% and 300% of 1440x900 (desktop Chrome): About and Stats drawn the same height, width, font size, padding and radius (within 0.5px), and All tables and the way back to the landing the same drawn height and font size as Stats', async () => {
  const bad = [], seen = [];
  for (const [w, h, z, fine] of PLACE_SIZES) for (const [what, q] of [['landing', ''], ['table', 'tables=1&t=5-10-200bb'], ['overview', 'tables=1']]) {
    const p = await moreTablesAt(w, h, q, { fine, n: 4 });
    try {
      const r = await p.evaluate(() => Object.fromEntries([['About', '[data-about-pill]'], ['Stats', '[data-stats-button]'], ['All tables', '[data-all-tables-button]'], ['back', '[data-landing-back]']].map(([k, sel]) => {
        const pick = k === 'Stats' ? [...document.querySelectorAll('section[data-screen] button')].filter(b => /^Stats/.test(b.textContent.trim())) : [...document.querySelectorAll(sel)];
        const e = pick.find(x => x.getClientRects().length && getComputedStyle(x).visibility !== 'hidden');
        if (!e) return [k, null];
        const b = e.getBoundingClientRect(), cs = getComputedStyle(e), zf = b.width / e.offsetWidth;
        return [k, { h: b.height, w: b.width, font: parseFloat(cs.fontSize) * zf, pl: parseFloat(cs.paddingLeft) * zf, pr: parseFloat(cs.paddingRight) * zf, pt: parseFloat(cs.paddingTop) * zf, radius: Math.min(parseFloat(cs.borderTopLeftRadius) * zf, b.height / 2) }];
      })));
      const tag = `${w}x${h}${z} ${what}`, S = r.Stats, A = r.About;
      if (!S || !A) { bad.push(`${tag}: ${S ? '' : 'no Stats '}${A ? '' : 'no About'}`); continue; }
      for (const k of ['h', 'w', 'font', 'pl', 'pr', 'pt', 'radius']) if (Math.abs(A[k] - S[k]) > 0.5) bad.push(`${tag}: About ${k} ${A[k].toFixed(2)}, Stats ${S[k].toFixed(2)}`);
      for (const k of ['All tables', 'back']) if (r[k]) for (const m of ['h', 'font']) if (Math.abs(r[k][m] - S[m]) > 0.5) bad.push(`${tag}: ${k} ${m} ${r[k][m].toFixed(2)}, Stats ${S[m].toFixed(2)}`);
      if (what !== 'overview' && !r['All tables']) bad.push(`${tag}: no All tables`);
      if (what === 'overview' && !r.back) bad.push(`${tag}: no way back`);
      seen.push(`${tag}: About/Stats ${A.w.toFixed(1)}x${A.h.toFixed(1)} font ${A.font.toFixed(2)}`);
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.slice(0, 40).join('; ') : seen.join(' | ') };
}));

// Owner, round 11: one type system for the whole site. Every visible text node on every page and draft kept: its family,
// size, weight, letter spacing and figures (font-variant-numeric). One family; one treatment for numbers; every size a
// step of the scale (globals.css's @theme --text-* tokens), the table's own locked sizes (--table-text-*) only inside the
// table. TYPE_AUDIT=<file> writes the whole inventory there (value, where, count) for the report.
const TYPE_STEPS = (() => {
  const css = readSrc('app/globals.css');
  const steps = [...css.matchAll(/--text-([\w-]+):\s*([\d.]+)px/g)].filter(m => !m[1].includes('--')).map(m => +m[2]);
  const table = [...css.matchAll(/--table-text-([\w-]+):\s*([\d.]+)px/g)].map(m => +m[2]);
  return { steps: [...new Set(steps)].sort((a, b) => a - b), table: [...new Set(table)].sort((a, b) => a - b) };
})();
const TYPE_READ = () => {
  const out = [], hidden = el => { for (let e = el; e; e = e.parentElement) { const c = getComputedStyle(e); if (c.visibility === 'hidden' || c.display === 'none' || +c.opacity < 0.05) return true; } return false; };
  // Where a text is: the nearest named part (an id, or one of the page's data-* markers), two deep.
  const where = el => {
    const names = [];
    for (let e = el; e && names.length < 2; e = e.parentElement) {
      if (e.id) names.push(`#${e.id}`);
      else { const d = [...e.attributes].find(a => /^data-(desk-table|seat|felt|bet|pot|reasoning|overview|cell-label|status-hand|session-progress|pill|about-draft|stats-replay-bar|plot|row-name|cell|caption|oval|small-table|state-part|prompt|step|lcp|mock-tag|table-nav|hand-no)/.test(a.name)); if (d) names.push(`[${d.name}]`); }
    }
    return names.reverse().join(' ') || el.tagName.toLowerCase();
  };
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const t = n.textContent.trim(), el = n.parentElement;
    if (!t || !el || el.closest('script, style, noscript, .sr-only, title') || hidden(el)) continue;
    const rg = document.createRange(); rg.selectNodeContents(n);
    const b = [...rg.getClientRects()].find(r => r.width > 1 && r.height > 1);
    if (!b || b.bottom <= 0 || b.top >= innerHeight || b.right <= 0 || b.left >= innerWidth) continue;
    const cs = getComputedStyle(el);
    // A chart laid out in design units (CumulativeChart: its text a step times its unit u, drawn at the step) carries u.
    const unit = +(el.closest('[data-type-unit]')?.getAttribute('data-type-unit') || 1);
    out.push({ text: t.slice(0, 28), family: cs.fontFamily, size: Math.round(parseFloat(cs.fontSize) / unit * 1000) / 1000, weight: cs.fontWeight, ls: cs.letterSpacing, num: cs.fontVariantNumeric,
      digits: /\d/.test(t), inTable: !!el.closest('[data-desk-table], [data-oval], [data-a-table]'), where: where(el) });
  }
  return { body: getComputedStyle(document.body).fontFamily, texts: out };
};
group(() => check('type-scale', 'On the landing, a table opened from the overview, the overview, Stats (the tiles, Trends, Profiles and Matchups cards, the model drawer), the Replay bar (?replay=a&bar=top), About draft d (each of its five steps) at 1440x900, and the phone layout (390x844: the table, Profits & Losses, Trends, About): every visible text node\'s computed font-family is the site\'s one family, its font size a step of the scale (globals.css\'s --text-* tokens; inside the table also its locked --table-text-* sizes), and every text with a figure has the one numeric treatment (tabular figures, the one family)', async () => {
  const bad = [], seen = [], all = [];
  const { steps, table } = TYPE_STEPS;
  if (!steps.length) bad.push('no --text-* steps in globals.css');
  const judge = (page, r) => {
    for (const x of r.texts) {
      x.page = page; all.push(x);
      if (x.family !== r.body) bad.push(`${page}: "${x.text}" (${x.where}) in ${x.family}`);
      const on = steps.some(s => Math.abs(s - x.size) < 0.01) || (x.inTable && table.some(s => Math.abs(s - x.size) < 0.01));
      if (!on) bad.push(`${page}: "${x.text}" (${x.where}) at ${x.size}px, off the scale`);
      if (x.digits && !/tabular-nums/.test(x.num)) bad.push(`${page}: "${x.text}" (${x.where}) figures ${x.num}`);
    }
    seen.push(`${page}: ${r.texts.length} texts`);
  };
  const desk = async (q, path = '/') => { const p = await newPage(); await p.setViewport({ width: 1440, height: 900 }); await p.goto(`${BASE}${path}${withQuery(q)}`, { waitUntil: 'domcontentloaded', timeout: 120000 }); await p.waitForFunction(() => document.querySelector('[data-seat]'), { timeout: 120000 }).catch(() => {}); await sleep(3000); return p; };
  for (const [page, q] of [['landing', ''], ['table', 'tables=1&t=5-10-200bb'], ['overview', 'tables=1']]) {
    const p = await desk(q);
    try { await p.waitForFunction(q => !/t=/.test(q) || document.querySelector('[data-table-nav]'), { timeout: 20000 }, q).catch(() => {}); await sleep(800); judge(page, await p.evaluate(TYPE_READ)); } finally { await p.close(); }
  }
  {
    const p = await desk('');
    try {
      await waitStats(p);
      for (const [page, id] of [['Stats tiles', 'stats'], ['Trends', 'race'], ['Profiles', 'stats-table'], ['Matchups', 'pairwise']]) { await goto(p, id); await sleep(2500); judge(page, await p.evaluate(TYPE_READ)); }
      await goto(p, 'stats'); await sleep(1500);
      if (await p.evaluate(() => { const a = [...document.querySelectorAll('a[href^="#model="]')].find(e => e.getBoundingClientRect().width > 0); a?.click(); return !!a; })) { await sleep(2500); judge('model drawer', await p.evaluate(TYPE_READ)); }
      else bad.push('no model link to open the drawer');
    } finally { await p.close(); }
  }
  {
    const p = await desk('replay=a&bar=top');
    try { await waitStats(p); await goto(p, 'stats'); await sleep(2500); judge('Replay bar', await p.evaluate(TYPE_READ)); } finally { await p.close(); }
  }
  {
    const p = await desk('about=d', '/about');
    try {
      for (const n of [1, 2, 3, 4, 5]) {
        await p.evaluate(n => { const b = document.querySelector(`[data-about-draft=d] [data-step="${n}"]`); if (b && b.getAttribute('aria-pressed') !== 'true') b.click(); }, n);
        await sleep(900); judge(`About d step ${n}`, await p.evaluate(TYPE_READ));
      }
    } finally { await p.close(); }
  }
  {
    const p = await newPage(); await p.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    try {
      await p.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 });
      await p.waitForFunction(() => document.querySelector('[data-oval] [data-seat]'), { timeout: 120000 }).catch(() => {});
      await sleep(3000); judge('phone table', await p.evaluate(TYPE_READ));
      await waitStats(p);
      for (const [page, id] of [['phone P&L', 'phone-stats'], ['phone Trends', 'race'], ['phone About', 'about']]) { await goto(p, id); await sleep(2500); judge(page, await p.evaluate(TYPE_READ)); }
    } finally { await p.close(); }
  }
  if (process.env.TYPE_AUDIT) (await import('node:fs')).writeFileSync(process.env.TYPE_AUDIT, JSON.stringify(all));
  const uniq = [...new Set(bad)];
  return { pass: !uniq.length, detail: uniq.length ? `${uniq.length} faults: ${uniq.slice(0, 40).join('; ')}` : `steps ${steps.join(', ')} (table also ${table.join(', ') || 'none'}); ${seen.join(' | ')}` };
}));

// Owner, round 9, faults 3 and 4: in desktop Chrome, browser zoom (Cmd +) brought the phone page with its oval table, and
// zoomed in, the bottom neighbour's pill and others lay over the page. Browser zoom N% of 1440x900 is a 1440/N x 900/N
// window with the same fine pointer: the desktop layout, fitted, at every one. A touch screen (coarse pointer, no hover)
// keeps the phone page.
const ZOOMS = [[1440, 900, '100%'], [1152, 720, '125%'], [960, 600, '150%'], [720, 450, '200%'], [480, 300, '300%']];
const ZOOM_PAGES = [['landing', ''], ['table 1/2', 'tables=1&t=1-2-100bb'], ['table 5/10', 'tables=1&t=5-10-200bb'], ['table 25/50', 'tables=1&t=25-50-500bb'], ['table 100/200', 'tables=1&t=100-200-100bb'], ['overview', 'tables=1']];
const deskAt = async (w, h, query, opts) => {
  const p = await deskPage(w, h, opts);
  await p.goto(`${BASE}/${withQuery(query)}`, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await p.waitForFunction(() => document.querySelector('[data-seat]') && (document.querySelector('[data-oval]') || document.querySelector('.stage-zoom')?.style.zoom), { timeout: 120000 }).catch(() => {});
  await p.waitForFunction(q => !q.includes('t=') || document.querySelector('[data-table-nav]'), { timeout: 30000 }, query).catch(() => {});
  await sleep(2500);
  return p;
};
group(() => check('desk-zoom-keeps-table', 'With a fine pointer that hovers (desktop Chrome) at 1440x900, 1152x720, 960x600, 720x450 and 480x300 (browser zoom 100% to 300% of 1440x900), on the landing, inside a table opened from the overview and on the overview: the desktop table is mounted (the stage\'s [data-desk-table]), the phone\'s oval table is not, the page and the first screen do not scroll sideways, and the first screen fits the window (its Stats button whole inside it). With a touch screen at 390x844 (coarse pointer, no hover) the phone page is unchanged: the oval, no desktop table', async () => {
  const bad = [], seen = [];
  for (const [w, h, z] of ZOOMS) for (const [what, q] of [ZOOM_PAGES[0], ZOOM_PAGES[1], ZOOM_PAGES[5]]) {
    const p = await deskAt(w, h, q);
    try {
      const r = await p.evaluate(() => {
        const de = document.documentElement, sec = document.querySelector('section[data-screen]');
        const stats = [...document.querySelectorAll('section[data-screen] button')].find(b => /^Stats/.test(b.textContent.trim()) && b.getClientRects().length)?.getBoundingClientRect();
        return { fine: matchMedia('(hover: hover) and (pointer: fine)').matches, desk: !!document.querySelector('.stage-zoom [data-desk-table]'), oval: !!document.querySelector('[data-oval]'),
          page: de.scrollWidth - de.clientWidth, screen: sec ? sec.scrollWidth - sec.clientWidth : 0, stats: stats ? [stats.left, stats.top, stats.right, stats.bottom] : null, cw: de.clientWidth, ih: innerHeight,
          zoom: [sec?.style.zoom || '1', document.querySelector('.stage-zoom')?.style.zoom || '-'] };
      });
      const tag = `${w}x${h} (${z}) ${what}`;
      if (!r.fine) bad.push(`${tag}: the page has no fine pointer (the check's browser)`);
      if (!r.desk) bad.push(`${tag}: no desktop table`);
      if (r.oval) bad.push(`${tag}: the phone's oval table is mounted`);
      if (r.page > 0) bad.push(`${tag}: the page scrolls sideways by ${r.page}px`);
      if (r.screen > 0) bad.push(`${tag}: the first screen scrolls sideways by ${r.screen}px`);
      if (!r.stats) bad.push(`${tag}: no Stats button`);
      else if (r.stats[0] < -0.5 || r.stats[2] > r.cw + 0.5 || r.stats[1] < -0.5 || r.stats[3] > r.ih + 0.5) bad.push(`${tag}: Stats at ${r.stats.map(Math.round)}, outside the ${r.cw}x${r.ih} window`);
      seen.push(`${tag}: ${r.desk && !r.oval ? 'desktop' : r.oval ? 'phone' : 'none'}, screen ${r.zoom[0]}, stage ${r.zoom[1]}`);
    } finally { await p.close(); }
  }
  const t = await deskPage(390, 844);
  try {
    await t.setViewport({ width: 390, height: 844, hasTouch: true });
    await t.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await t.waitForFunction(() => document.querySelector('[data-oval] [data-seat]') || document.querySelector('.stage-zoom')?.style.zoom, { timeout: 120000 }).catch(() => {});
    await sleep(1500);
    const r = await t.evaluate(() => ({ coarse: matchMedia('(pointer: coarse)').matches, oval: !!document.querySelector('[data-oval]'), desk: !!document.querySelector('.stage-zoom [data-desk-table]') }));
    if (!r.coarse || !r.oval || r.desk) bad.push(`390x844 touch: coarse ${r.coarse}, oval ${r.oval}, desktop table ${r.desk}`);
    seen.push(`390x844 touch: ${r.oval && !r.desk ? 'phone' : 'not the phone page'}`);
  } finally { await t.close(); }
  return { pass: !bad.length, detail: bad.length ? bad.slice(0, 30).join('; ') : seen.join(' | ') };
}));
group(() => check('pills-clear-at-zoom', 'With a fine pointer that hovers at 1440x900, 1152x720, 960x600, 720x450 and 480x300 (browser zoom 100% to 300%), on the landing, inside each of the four tables opened from the overview and on the overview: the first screen shows its pills (All tables or its way back, About, Stats, and inside a table an arrow per neighbour), each whole inside the window, and no pill overlaps (by over 0.5px) the table, the overview\'s tables, Profits & Losses, the API usage, the reasoning panel, the header\'s title, subtitle and Play button, the status row\'s items, today\'s session line (shown or not), the Stats button or another pill', async () => {
  const bad = [], seen = [];
  for (const [w, h, z] of ZOOMS) for (const [what, q] of ZOOM_PAGES) {
    const p = await deskAt(w, h, q);
    try {
      const r = await p.evaluate(() => {
        const box = e => { const b = e.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom]; };
        const meets = (a, b) => Math.min(a[2], b[2]) - Math.max(a[0], b[0]) > 0.5 && Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > 0.5;
        const shown = e => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden';
        const sec = document.querySelector('section[data-screen]'), stage = document.querySelector('.stage-zoom'), main = stage?.parentElement;
        const pills = [...sec.querySelectorAll('[data-pill]')].filter(shown).map(e => ({ e, name: e.dataset.tableNav ? `${e.dataset.tableNav} pill "${e.textContent.trim()}"` : `"${e.textContent.trim()}"`, b: box(e) }));
        const parts = [];
        const add = (name, e) => { if (e && shown(e)) parts.push({ e, name, b: box(e) }); };
        if (stage && getComputedStyle(stage).visibility !== 'hidden') {
          add('the table', stage.querySelector('[data-desk-table]'));
          add('Profits & Losses', stage.querySelector('#phone-stats > div:first-child'));
          add('API usage', stage.querySelector('#phone-stats > div:nth-child(2)'));
          add('the reasoning panel', stage.querySelector('[data-reasoning]'));
        }
        for (const c of document.querySelectorAll('[data-overview-cell]')) if (getComputedStyle(c.closest('.absolute') ?? c).visibility !== 'hidden') add(`overview cell ${c.dataset.overviewCell}`, c);
        // The header (the screen's children before the stage): its text as drawn (each text run's own box, not its
        // block's full width) and its controls.
        const head = main ? [...sec.children].slice(0, [...sec.children].indexOf(main)) : [];
        for (const k of head) {
          const walk = document.createTreeWalker(k, NodeFilter.SHOW_TEXT);
          for (let n = walk.nextNode(); n; n = walk.nextNode()) {
            if (!n.textContent.trim() || n.parentElement.closest('[data-pill]') || !shown(n.parentElement) || +getComputedStyle(n.parentElement).opacity === 0) continue;
            const rg = document.createRange(); rg.selectNodeContents(n);
            for (const b of rg.getClientRects()) if (b.width > 0.5) parts.push({ name: `header text "${n.textContent.trim().slice(0, 24)}"`, b: [b.left, b.top, b.right, b.bottom] });
          }
          for (const c of k.querySelectorAll('button, a, [role=group], [role=switch]')) if (!c.closest('[data-pill]')) add(`header control "${c.textContent.trim().slice(0, 16)}"`, c);
        }
        // Today's session line (SessionProgress): hidden while the table has no opening hours (as the local engine runs
        // it), shown in production, in the same box.
        const sp = sec.querySelector('[data-session-progress]');
        if (sp?.getClientRects().length) parts.push({ name: 'the session line', b: box(sp) });
        const hits = [], out = [];
        for (const pl of pills) {
          const [l, t, rr, b] = pl.b;
          if (l < -0.5 || t < -0.5 || rr > document.documentElement.clientWidth + 0.5 || b > innerHeight + 0.5) out.push(`${pl.name} at ${pl.b.map(Math.round)}`);
          for (const x of parts) if (meets(pl.b, x.b)) hits.push(`${pl.name} over ${x.name}`);
          for (const o of pills) if (o !== pl && pl.name < o.name && meets(pl.b, o.b)) hits.push(`${pl.name} over ${o.name}`);
        }
        return { pills: pills.map(x => x.name), arrows: pills.filter(x => / pill /.test(x.name)).length, hits, out, n: parts.length };
      });
      const tag = `${w}x${h} (${z}) ${what}`;
      const want = what === 'overview' ? ['"About"', 'Stats'] : ['All tables', '"About"', 'Stats'];
      for (const k of want) if (!r.pills.some(x => x.includes(k))) bad.push(`${tag}: no ${k} pill`);
      if (what === 'overview' && !r.pills.some(x => x.includes('Back to'))) bad.push(`${tag}: no way back to the landing`);
      if (/^table/.test(what) && r.arrows < 2) bad.push(`${tag}: ${r.arrows} arrow pills (each table here has two neighbours)`);
      if (r.out.length) bad.push(`${tag}: outside the window: ${r.out.join(', ')}`);
      if (r.hits.length) bad.push(`${tag}: ${[...new Set(r.hits)].join(', ')}`);
      seen.push(`${tag}: ${r.pills.length} pills clear of ${r.n} parts`);
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.slice(0, 40).join('; ') : seen.join(' | ') };
}));

// Owner, round 12: zoomed in all the way, one control (the scroll button: the page's own scrollbar, drawn 10px at every
// zoom while the picture shrank) grew far larger than the table; and the Stats screens and About had to keep the desktop
// layout as one picture too. Browser zoom Z of 1440x900 is a 1440/Z x 900/Z window with a fine pointer that hovers
// (lengths there are drawn Z device-independent px each). Two emulations: `dsf`, a Chrome whose device scale factor is
// Z (--force-device-scale-factor, devicePixelRatio Z, as Chrome's own zoom), which lays a page out as zoom does: a 1px
// line drawn small inside the picture is a quarter px at 400%; and the window's size alone (devicePixelRatio 1, a
// genuinely small window at 100%), where a line is never drawn under one CSS px, so a box ringed by lines grows by up to
// 3 or 4 of its px against the picture (the table's cells at 400%: its stage 3.5% taller).
const PIC_ZOOMS = [1, 1.5, 2, 3, 4];
const zoomBrowsers = new Map();
const closeZoomBrowsers = async () => { for (const b of zoomBrowsers.values()) try { await (await b).close(); } catch {} };
const picAt = async (z, path, { dsf = false } = {}) => {
  const w = Math.round(1440 / z), h = Math.round(900 / z);
  let p;
  if (dsf && z !== 1) {
    if (!zoomBrowsers.has(z)) zoomBrowsers.set(z, puppeteer.launch({ executablePath: CHROME, headless: 'new', ignoreDefaultArgs: ['--hide-scrollbars'], args: ['--mute-audio', ...FINE_ARGS, `--force-device-scale-factor=${z}`] }));
    const ctx = await (await zoomBrowsers.get(z)).createBrowserContext(); p = watchStream(await ctx.newPage());
    const close = p.close.bind(p); p.close = async () => { await close().catch(() => {}); await ctx.close().catch(() => {}); };
    await p.setViewport({ width: w, height: h, deviceScaleFactor: z });
  } else p = await deskPage(w, h);
  await p.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await p.waitForFunction(() => document.querySelector('[data-seat]') || document.querySelector('[data-about-draft], [data-about-layout]'), { timeout: 120000 }).catch(() => {});
  await p.waitForFunction(q => !q.includes('t=') || document.querySelector('[data-table-nav]'), { timeout: 30000 }, path).catch(() => {});
  await sleep(2500);
  return p;
};
// Each named box as drawn, in shares of the window (left and width of its width, top and height of its height), and the
// pairs of them that overlap by over 0.5px. `sel`: [name, selector, text?] (the first visible match; with a text, the
// first whose text starts so).
const PIC_READ = sel => {
  const vis = e => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden' && +getComputedStyle(e).opacity > 0.05;
  const W = document.documentElement.clientWidth, H = innerHeight, out = {}, rects = [];
  for (const [name, s, text] of sel) {
    const e = [...document.querySelectorAll(s)].find(x => vis(x) && (!text || x.textContent.trim().startsWith(text)) && x.getBoundingClientRect().width > 0);
    if (!e) continue;
    const r = e.getBoundingClientRect();
    out[name] = { l: r.left / W, t: r.top / H, w: r.width / W, h: r.height / H, px: r.height };
    rects.push([name, r]);
  }
  const hits = [];
  for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
    const [a, A] = rects[i], [b, B] = rects[j];
    const ix = Math.min(A.right, B.right) - Math.max(A.left, B.left), iy = Math.min(A.bottom, B.bottom) - Math.max(A.top, B.top);
    const inside = (P, Q) => P.left >= Q.left - 0.5 && P.right <= Q.right + 0.5 && P.top >= Q.top - 0.5 && P.bottom <= Q.bottom + 0.5;
    if (ix > 0.5 && iy > 0.5 && !inside(A, B) && !inside(B, A)) hits.push(`${a} over ${b}`);
  }
  const de = document.documentElement;
  return { boxes: out, hits, hs: de.scrollWidth - de.clientWidth, bar: innerWidth - de.clientWidth, phoneBar: !!document.querySelector('[data-phone-bar][data-shown]'), oval: !!document.querySelector('[data-oval]') };
};
// Every box's share of the window against the same box's at 100% (within `tol` of the window, and its size within tol of its own).
// `loose`: only record the worst (by the window's size alone: lines never under one px, PIC_ZOOMS).
const picCompare = (tag, base, now, tol, bad, loose) => {
  for (const [n, b] of Object.entries(base)) {
    const x = now[n];
    if (!x) { bad.push(`${tag}: no ${n}`); continue; }
    const off = Math.max(Math.abs(x.l - b.l), Math.abs(x.t - b.t)), size = Math.max(Math.abs(x.w / b.w - 1), Math.abs(x.h / b.h - 1));
    if (loose) { if (Math.max(off, size) > (loose.off ?? -1)) Object.assign(loose, { off: Math.max(off, size), at: `${tag} ${n}` }); continue; }
    if (off > tol || size > tol) bad.push(`${tag}: ${n} at ${[x.l, x.t, x.w, x.h].map(v => v.toFixed(3))} (100%: ${[b.l, b.t, b.w, b.h].map(v => v.toFixed(3))})`);
  }
};
group(() => check('zoom-controls-scale', 'With a fine pointer that hovers at 1440x900 zoomed 100%, 150%, 200%, 300% and 400% (Chrome at that device scale factor, as its zoom draws; by the window\'s size alone, reported): on the landing, inside the 5/10 table opened from the overview and on the overview, each control (Stats, About, All tables, the way back to the landing, the table arrows) drawn at the same height over the table\'s drawn seat height as at 100% (within 3%); on the Stats screen (?replay=a) the top bar, the replay bar and About ↓ the same over the Trends tile\'s height', async () => {
  const bad = [], seen = [];
  const CONTROLS = [['Stats', '[data-stats-button]'], ['About', '[data-about-pill]'], ['All tables', '[data-all-tables-button]'], ['back', '[data-landing-back]'], ['left', '[data-table-nav=left]'], ['right', '[data-table-nav=right]'], ['up', '[data-table-nav=up]'], ['down', '[data-table-nav=down]']];
  const pages = [['landing', '/', [['seat', '.stage-zoom [data-desk-table] [data-seat]'], ...CONTROLS]], ['table 5/10', '/?tables=1&t=5-10-200bb', [['seat', '.stage-zoom [data-desk-table] [data-seat]'], ...CONTROLS]],
    ['overview', '/?tables=1', [['seat', '[data-overview-cell] [data-seat]'], ...CONTROLS]], ['stats', '/?replay=a', [['seat', '#race-panel'], ['top bar', '[data-desk-bar]'], ['replay bar', '[data-stats-replay-bar]'], ['About ↓', '.stats-room button', 'About']]]];
  // Gated: browser zoom as Chrome draws it (dsf). Reported: the window's size alone (see PIC_ZOOMS), its worst ratio.
  const loose = {};
  for (const dsf of [true, false]) for (const [what, path, sel] of pages) {
    let base = null;
    for (const z of PIC_ZOOMS) {
      const p = await picAt(z, path, { dsf });
      try {
        if (what === 'stats') { await waitStats(p); await goto(p, 'stats'); await sleep(2500); }
        const r = await p.evaluate(PIC_READ, sel), seat = r.boxes.seat?.px, tag = `${what} ${z * 100}%${dsf ? ' (dsf)' : ''}`;
        if (!seat) { bad.push(`${tag}: no ${sel[0][1]}`); continue; }
        const ratios = Object.fromEntries(Object.entries(r.boxes).filter(([n]) => n !== 'seat').map(([n, b]) => [n, b.px / seat]));
        if (!base) { base = ratios; if (dsf) seen.push(`${what}: ${Object.entries(ratios).map(([n, v]) => `${n} ${v.toFixed(3)}`).join(', ')}`); continue; }
        for (const [n, v] of Object.entries(base)) {
          if (ratios[n] === undefined) bad.push(`${tag}: no ${n}`);
          else if (!dsf) { const off = Math.abs(ratios[n] / v - 1); if (off > (loose[what]?.off ?? -1)) loose[what] = { off, at: `${n} at ${z * 100}%` }; }
          else if (Math.abs(ratios[n] / v - 1) > 0.03) bad.push(`${tag}: ${n} ${ratios[n].toFixed(3)} of the ${what === 'stats' ? 'Trends tile' : 'seat'} (100%: ${v.toFixed(3)}, ${((ratios[n] / v - 1) * 100).toFixed(0)}%)`);
        }
      } finally { await p.close(); }
    }
  }
  seen.push(`by the window's size alone, worst: ${Object.entries(loose).map(([w, x]) => `${w} ${(x.off * 100).toFixed(1)}% (${x.at})`).join(', ')}`);
  return { pass: !bad.length, detail: bad.length ? bad.slice(0, 40).join('; ') : seen.join(' | ') };
}));
group(() => check('zoom-scrollbar-size', 'With a fine pointer that hovers at 1440x900 zoomed 100%, 150%, 200%, 300% and 400% (by the window\'s size, and by the device scale factor), on the landing, the Stats screen, About (home) and /about?about=d: the page\'s scrollbar and every visible scroll box\'s scrollbar drawn at most 12 device-independent px wide (its CSS width times the zoom)', async () => {
  const bad = [], seen = [];
  for (const dsf of [false, true]) for (const z of PIC_ZOOMS) for (const [path, views] of [['/', [['landing', null], ['stats', 'stats'], ['About', 'about']]], ['/about?about=d', [['about d', null]]]]) {
    if (dsf && z === 1) continue;
    const p = await picAt(z, path, { dsf });
    try {
     for (const [what, id] of views) {
      if (id) { await waitStats(p); await goto(p, id); await sleep(2000); }
      const r = await p.evaluate(() => {
        const de = document.documentElement, bars = [['page', innerWidth - de.clientWidth]];
        for (const e of document.querySelectorAll('body *')) {
          const dw = e.offsetWidth - e.clientWidth; if (dw <= 0 || !e.clientHeight) continue;
          const cs = getComputedStyle(e); if (!/(auto|scroll)/.test(cs.overflowY)) continue;
          const r = e.getBoundingClientRect(); if (r.bottom <= 0 || r.top >= innerHeight) continue;
          // One bar's width (a gutter kept on both edges counts twice in the box).
          const zz = e.currentCSSZoom ?? 1, w = (dw - parseFloat(cs.borderLeftWidth) - parseFloat(cs.borderRightWidth)) * zz / (/both-edges/.test(cs.scrollbarGutter) ? 2 : 1);
          if (w > 0.5) bars.push([e.id || e.className.toString().split(' ')[0] || e.tagName, w]);
        }
        return bars;
      });
      const tag = `${what} ${z * 100}%${dsf ? ' (dsf)' : ''}`;
      for (const [n, w] of r) if (w * z > 12) bad.push(`${tag}: ${n}'s scrollbar ${w.toFixed(1)}px, drawn ${(w * z).toFixed(1)} device-independent px`);
      seen.push(`${tag}: ${r.map(([n, w]) => `${n} ${(w * z).toFixed(1)}`).join(', ')}`);
     }
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.slice(0, 40).join('; ') : seen.join(' | ') };
}));
// 50% to 400% of 1440x900 (by the window's size), each view's main boxes against the same view's at 100%.
const KEEP_ZOOMS = [1, 0.5, 1.25, 1.5, 2, 3, 4];
const keepJudge = (tag, r, base, bad, { overlaps = true, loose } = {}) => {
  if (r.oval || r.phoneBar) bad.push(`${tag}: the phone layout (${r.oval ? 'the oval table' : 'the phone bar'})`);
  if (r.hs > 0) bad.push(`${tag}: the page scrolls sideways by ${r.hs}px`);
  if (overlaps && r.hits.length) bad.push(`${tag}: ${r.hits.join(', ')}`);
  if (base) picCompare(tag, base, r.boxes, 0.02, bad, loose);
};
// Each zoom in Chrome at that device scale factor (gated), then by the window's size alone (gated but for the boxes'
// shares, whose worst is reported).
const KEEP_RUNS = [...KEEP_ZOOMS.map(z => [z, true]), ...KEEP_ZOOMS.filter(z => z > 1).map(z => [z, false])];
group(() => check('desk-zoom-keeps-stats', 'With a fine pointer that hovers at 1440x900 zoomed 50%, 100%, 125%, 150%, 200%, 300% and 400% (Chrome at that device scale factor; by the window\'s size alone too, the boxes\' shares there reported), on the Stats tiles (with ?replay=a\'s bar), the Trends, Profiles and Matchups cards opened and the model drawer: the desktop layout (the wide tiles, no phone bar), no sideways scroll, no two main boxes overlapping, and every main box (tiles or card, top bar, replay bar, About ↓, drawer) where it is at 100%, its share of the window within 2%', async () => {
  const bad = [], seen = [], base = {}, loose = {};
  const TOP = [['top bar', '[data-desk-bar]'], ['replay bar', '[data-stats-replay-bar]']];
  const views = [
    ['tiles', 'stats', [...TOP, ['Trends', '#race-panel'], ['Profiles', '#stats-panel'], ['Matchups', '#pairwise-panel'], ['About ↓', '.stats-room button', 'About']]],
    ['Trends card', 'race', [...TOP, ['Trends', '#race-panel']]],
    // Each card its own replay bar (the overview's stays under it).
    ['Profiles card', 'stats-table', [TOP[0], ['replay bar', '#stats-card [data-stats-replay-bar]'], ['Profiles', '#stats-card div:has(> div > #stats-card-title)']]],
    ['Matchups card', 'pairwise', [TOP[0], ['replay bar', '#pairwise-card [data-stats-replay-bar]'], ['Matchups', '#pairwise-card div:has(> div > #pairwise-card-title)']]],
  ];
  for (const [z, dsf] of KEEP_RUNS) {
    const p = await picAt(z, '/?replay=a', { dsf });
    try {
      await waitStats(p);
      for (const [what, id, sel] of views) {
        await goto(p, id); await sleep(2500);
        const r = await p.evaluate(PIC_READ, [...sel, ['wide grid', '#pairwise-panel']]);
        if (!r.boxes['wide grid'] || r.boxes['wide grid'].w <= 0) bad.push(`${what} ${z * 100}%: no wide tiles`);
        delete r.boxes['wide grid'];
        keepJudge(`${what} ${z * 100}%${dsf ? '' : ' (size)'}`, r, base[what], bad, { loose: dsf ? undefined : loose });
        if (z === 1) base[what] = r.boxes;
      }
      await goto(p, 'stats'); await sleep(1500);
      const opened = await p.evaluate(() => { const a = [...document.querySelectorAll('a[href^="#model="]')].find(e => e.getBoundingClientRect().width > 0); a?.click(); return !!a; });
      if (!opened) bad.push(`drawer ${z * 100}%: no model link`);
      else {
        await sleep(2000);
        const r = await p.evaluate(PIC_READ, [['drawer', 'dialog[open]'], ['drawer title', 'dialog[open] h2']]);
        keepJudge(`drawer ${z * 100}%${dsf ? '' : ' (size)'}`, r, base.drawer, bad, { overlaps: false, loose: dsf ? undefined : loose });
        if (z === 1) base.drawer = r.boxes;
      }
      seen.push(`${z * 100}%${dsf ? '' : ' (size)'}`);
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.slice(0, 40).join('; ') : `${seen.join(', ')}: desktop, no sideways scroll, no overlaps, boxes within 2% (by the window's size alone, worst ${((loose.off ?? 0) * 100).toFixed(1)}%: ${loose.at ?? '-'})` };
}));
group(() => check('desk-zoom-keeps-about', 'With a fine pointer that hovers at 1440x900 zoomed 50%, 100%, 125%, 150%, 200%, 300% and 400% (Chrome at that device scale factor; by the window\'s size alone too, the boxes\' shares there reported), on /about, /about?about=d (step 1 and step 3) and the home page\'s About screen: the desktop layout (no phone bar, About\'s desktop arrangement), no sideways scroll, no two main boxes overlapping, every main box where it is at 100%, its share of the window within 2%', async () => {
  const bad = [], seen = [], base = {}, loose = {};
  const views = [
    ['about', '/about', null, [['nav', 'nav'], ['back', 'nav a'], ['About', '[data-about-layout]']]],
    ['about d step 1', '/about?about=d', 1, [['nav', 'nav'], ['back', 'nav a'], ['step 1', '[data-about-draft=d] [data-step="1"]'], ['step 5', '[data-about-draft=d] [data-step="5"]'], ['step box', '[data-step-box]'], ['step', '[data-step-focus]']]],
    ['about d step 3', '/about?about=d', 3, [['nav', 'nav'], ['step 1', '[data-about-draft=d] [data-step="1"]'], ['step 5', '[data-about-draft=d] [data-step="5"]'], ['step box', '[data-step-box]'], ['step', '[data-step-focus]']]],
    ['home About', '/', 'about', [['top bar', '[data-desk-bar]'], ['About', '#about [data-about-layout]']]],
  ];
  for (const [z, dsf] of KEEP_RUNS) for (const [what, path, step, sel] of views) {
    const p = await picAt(z, path, { dsf });
    try {
      if (step === 'about') { await waitStats(p); await goto(p, 'about'); await sleep(2500); }
      else if (step) { await p.evaluate(n => document.querySelector(`[data-about-draft=d] [data-step="${n}"]`)?.click(), step); await sleep(1200); }
      const r = await p.evaluate(PIC_READ, sel);
      // About's own desktop arrangement: the md: gap of draft d's column (28px, 24px on the phone layout) or the desktop's About layout.
      const desk = await p.evaluate(() => { const d = document.querySelector('[data-about-draft]'); return d ? getComputedStyle(d).rowGap === '28px' : true; });
      if (!desk) bad.push(`${what} ${z * 100}%: About in its phone arrangement`);
      keepJudge(`${what} ${z * 100}%${dsf ? '' : ' (size)'}`, r, base[what], bad, { loose: dsf ? undefined : loose });
      if (z === 1) base[what] = r.boxes;
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.slice(0, 40).join('; ') : `${KEEP_ZOOMS.map(z => z * 100 + '%').join(', ')}: desktop, no sideways scroll, no overlaps, boxes within 2% (by the window's size alone, worst ${((loose.off ?? 0) * 100).toFixed(1)}%: ${loose.at ?? '-'})` };
}));

// Owner, round 9, fault 2: going up or down a table, parts of the page shook: a scrollbar came and went. Filmed frame by
// frame in desktop Chrome with scrollbars that take room (the site's 10px, and forced to 15px): from a load of the
// landing's first frame, through each table move (right, down, left, up), the zoom out to the overview and back in, and
// on the Stats screen Trends' tile as its lines play in, a hover across it, its card opened, a hover there, Skip and
// Replay: no box that is there in two frames running shows a scrollbar in one and not the other, and the root's
// clientWidth never changes.
group(() => check('no-scrollbar-flicker', 'With scrollbars that take room (10px as the site draws them, and forced to 15px) at 1440x900 and 1000x625, per frame from the landing\'s first frame, through slides right, down, left and up from 1/2, the zoom out and the zoom back in, and Trends (the tile\'s lines playing, a hover, the card opened, a hover, Skip, Replay): the set of boxes with a visible scrollbar never changes (a box present in two frames running) and document.documentElement.clientWidth is constant', async () => {
  const bad = [], seen = [];
  const judge = (tag, r) => {
    if (r.frames < 5) bad.push(`${tag}: only ${r.frames} frames`);
    if (r.changes.length) bad.push(`${tag}: ${r.changes.length} scrollbar change(s): ${[...new Set(r.changes.map(c => c.replace(/ at \d+ ms$/, '')))].slice(0, 4).join('; ')} (first ${r.changes[0].match(/at (\d+) ms$/)?.[1]} ms)`);
    if (r.cw.length > 1) bad.push(`${tag}: the root's clientWidth ${r.cw.map(c => `${c.cw} at ${c.t} ms`).join(' → ')}`);
    seen.push(`${tag}: ${r.frames} frames`);
  };
  for (const [w, h] of [[1440, 900], [1000, 625]]) for (const bars15 of [false, true]) {
    const size = `${w}x${h}${bars15 ? ' 15px' : ''}`;
    // The landing's load, from its first frame.
    const p = await deskPage(w, h, { bars15 });
    try {
      await p.evaluateOnNewDocument(BAR_REC);
      await p.goto(`${BASE}/`, { waitUntil: 'domcontentloaded', timeout: 120000 });
      await p.waitForFunction(() => document.querySelector('[data-seat]') && document.getElementById('race-panel'), { timeout: 120000 }).catch(() => {});
      await sleep(2500);
      judge(`${size} landing load`, await barsSince(p));
      // Trends: the stats screen (its lines play in when first seen), a hover across the chart, the card, a hover, Skip, Replay.
      await p.keyboard.press('PageDown');
      await p.waitForFunction(() => document.querySelector('#race-panel [data-plot] svg'), { timeout: 60000 }).catch(() => {});
      await sleep(4500);
      judge(`${size} Trends playing`, await barsSince(p));
      const hover = async () => {
        const c = await chartBox(p); if (!c) return;
        for (let i = 0; i <= 16; i++) { await p.mouse.move(c.x + c.w * i / 16, c.y + c.h * (0.25 + 0.5 * (i % 2))); await sleep(50); }
        await p.mouse.move(c.x + c.w / 2, c.y - 40); await sleep(400);
      };
      await hover(); judge(`${size} Trends hover`, await barsSince(p));
      await p.mouse.move(5, 5); await sleep(200);
      const head = await p.evaluate(() => { const b = document.querySelector('#race-panel')?.getBoundingClientRect(); return b && [b.left + b.width / 2, b.top + 20]; });
      if (!head) { bad.push(`${size}: no Trends tile`); continue; }
      await p.mouse.click(head[0], head[1]); await sleep(1800);
      judge(`${size} Trends card opened`, await barsSince(p));
      await hover(); judge(`${size} Trends card hover`, await barsSince(p));
      for (const name of ['Skip', 'Replay']) {
        const did = await p.evaluate(() => { const b = [...document.querySelectorAll('button')].find(x => /^(Skip|Replay)$/.test(x.textContent.trim()) && x.getClientRects().length); b?.click(); return b?.textContent.trim() ?? null; });
        await sleep(name === 'Replay' ? 6000 : 1200);
        judge(`${size} Trends ${did ?? `(no ${name} button)`}`, await barsSince(p));
      }
    } finally { await p.close(); }
    // The table moves and the zoom, from 1/2 (the grid's top-left): right, down, left, up, out, in.
    const q = await deskPage(w, h, { bars15 });
    try {
      await q.evaluateOnNewDocument(BAR_REC);
      await q.goto(`${BASE}/?tables=1&t=1-2-100bb`, { waitUntil: 'domcontentloaded', timeout: 120000 });
      await q.waitForFunction(() => document.querySelector('[data-table-nav]'), { timeout: 120000 }).catch(() => {});
      await sleep(2500);
      judge(`${size} table load`, await barsSince(q));
      for (const d of ['right', 'down', 'left', 'up']) {
        const ok = await q.evaluate(d => { const e = document.querySelector(`[data-table-nav="${d}"]`); e?.click(); return !!e; }, d);
        if (!ok) { bad.push(`${size}: no ${d} pill`); continue; }
        await sleep(1600); judge(`${size} slide ${d}`, await barsSince(q));
      }
      await q.evaluate(() => document.querySelector('[data-all-tables-button]')?.click()); await sleep(1600);
      judge(`${size} zoom out`, await barsSince(q));
      await clickCenter(q, '[data-overview-cell="25-50-500bb"] [data-small-table]').catch(() => bad.push(`${size}: no 25/50 cell`)); await sleep(1600);
      judge(`${size} zoom in`, await barsSince(q));
    } finally { await q.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.slice(0, 40).join(' | ') : seen.join('; ') };
}));
// The overview's state as drawn, and whether it is the one the URL names: with ?t=KEY the stage visible on that table, the
// overview hidden and the way back shown; without, the overview shown and the stage hidden. `moving`: an animation runs.
const overviewState = p => p.evaluate(() => {
  const t = new URLSearchParams(location.search).get('t'), stage = document.querySelector('.stage-zoom'), table = stage.querySelector('[data-desk-table]');
  const ov = document.querySelector('[data-overview]')?.parentElement, back = [...document.querySelectorAll('button')].find(b => /All tables/.test(b.textContent));
  const moving = [table, ...stage.querySelectorAll('#phone-stats, [data-reasoning]'), ov].some(e => e?.getAnimations().some(a => a.playState === 'running'));
  return { t, key: stage.dataset.stageKey, stage: getComputedStyle(stage).visibility, overview: ov ? getComputedStyle(ov).visibility : 'none', back: !!back, moving,
    active: document.activeElement?.dataset?.overviewCell ?? (document.activeElement === back ? 'back' : document.activeElement?.tagName) };
});
const settledOverview = async p => {
  for (let i = 0; i < 40; i++) { const s = await overviewState(p); if (!s.moving) { await sleep(150); const s2 = await overviewState(p); if (!s2.moving) return s2; } await sleep(100); }
  return overviewState(p);
};
const matchesUrl = s => (s.t ? s.key === s.t && s.stage === 'visible' && s.overview === 'hidden' && s.back : s.stage === 'hidden' && s.overview === 'visible' && !s.back);
const sayState = s => `URL t=${s.t ?? '-'}, stage ${s.stage} on ${s.key || '-'}, overview ${s.overview}, ${s.back ? '' : 'no '}All tables`;
const cellAt = (p, key) => p.evaluate(k => { const b = document.querySelector(`[data-overview-cell="${k}"] [data-small-table]`).getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; }, key);
const openAtRest = async (p, key) => { await clickCenter(p, `[data-overview-cell="${key}"] [data-small-table]`); return settledOverview(p); };
group(() => check('tables-inputs-interleaved', 'With ?tables=1 at 1440x790, every pair of inputs given with no wait between them (click then Esc, Esc then a click on the same or another cell, two cells, an edge click during a slide, an arrow held down, Back and Forward during a zoom in, a zoom out and a slide, a resize during a zoom, the same with reduced motion, a ?t no table has, a reload on each URL, the focused table gone from the stream) ends with the page the URL names, and from there "All tables" (or Esc) reaches the overview with no ?t; keyboard focus lands on "All tables" after a zoom in and on the table\'s cell after a zoom out', async () => {
  const bad = [], seen = [], A = '5-10-200bb', B = '25-50-500bb';
  const fresh = async (q = 'tables=1', reduced = false) => { const p = await scriptedTable(1440, 790, reduced, q); await settledOverview(p); return p; };
  const scenarios = [
    ['click, Esc', async p => { const a = await cellAt(p, A); await p.mouse.click(...a); await p.keyboard.press('Escape'); }],
    ['Esc, click the same cell', async p => { await openAtRest(p, A); const a = await cellAt(p, A); await p.keyboard.press('Escape'); await sleep(60); await p.mouse.click(...a); }],
    ['Esc, click another cell', async p => { await openAtRest(p, A); const b = await cellAt(p, B); await p.keyboard.press('Escape'); await sleep(60); await p.mouse.click(...b); }],
    // The table shrinking into its cell is where the viewer clicks to open it again: it opens again (t: the table wanted).
    ['Esc, click the same cell at 300 ms', async p => { await openAtRest(p, A); const a = await cellAt(p, A); await p.keyboard.press('Escape'); await sleep(300); await p.mouse.click(...a); }, { t: A }],
    ['Esc, click another cell at 300 ms', async p => { await openAtRest(p, A); const b = await cellAt(p, B); await p.keyboard.press('Escape'); await sleep(300); await p.mouse.click(...b); }],
    ['click, click another cell', async p => { const [a, b] = [await cellAt(p, A), await cellAt(p, B)]; await p.mouse.click(...a); await p.mouse.click(...b); }],
    ['edge click during a slide', async p => { await openAtRest(p, B); const r = await p.evaluate(() => { const e = document.querySelector('[data-table-nav="right"]').getBoundingClientRect(); return [e.left + e.width / 2, e.top + e.height / 2]; }); await p.mouse.click(...r); await sleep(80); await p.mouse.click(...r); await p.keyboard.press('ArrowLeft'); }],
    ['arrows held down', async p => { await openAtRest(p, A); for (const k of ['ArrowDown', 'ArrowLeft', 'ArrowUp']) { for (let i = 0; i < 8; i++) await p.keyboard.down(k, { autoRepeat: i > 0 }); await p.keyboard.up(k); } }],
    ['Back during a zoom in', async p => { const a = await cellAt(p, A); await p.mouse.click(...a); await sleep(100); await p.evaluate(() => history.back()); }],
    ['Back, Forward during a zoom in', async p => { const a = await cellAt(p, A); await p.mouse.click(...a); await p.evaluate(() => { history.back(); setTimeout(() => history.forward(), 60); }); }],
    ['Forward during a zoom out', async p => { await openAtRest(p, A); await p.evaluate(() => { history.back(); setTimeout(() => history.forward(), 120); }); }],
    ['Back during a slide', async p => { await openAtRest(p, A); await p.keyboard.press('ArrowDown'); await sleep(100); await p.evaluate(() => history.back()); }],
    ['Back twice during a slide', async p => { await openAtRest(p, A); await p.keyboard.press('ArrowDown'); await sleep(50); await p.evaluate(() => { history.back(); setTimeout(() => history.back(), 40); }); }],
    ['resize during a zoom in', async p => { const a = await cellAt(p, A); await p.mouse.click(...a); await sleep(120); await p.setViewport({ width: 1280, height: 720 }); }],
    ['resize during a zoom out', async p => { await openAtRest(p, A); await p.keyboard.press('Escape'); await sleep(200); await p.setViewport({ width: 1600, height: 900 }); }],
    ['the focused table leaves the stream', async p => { await openAtRest(p, A); await p.evaluate(k => { const s = window.__stream; s.scripted = true; s.feed({ type: 'snapshot', payload: { tables: Object.fromEntries(Object.entries(s.by).filter(([id]) => id !== k).map(([id, st]) => [id, { state: st, notice: null, buttonCards: [], buttonWinner: null }])) } }); }, A); }, { after: 'none' }],
  ];
  // From the state reached: "All tables" (Esc when it is not there) back to the overview, focus on the table's cell.
  const allTables = async (p, name, s) => {
    if (!s.t) return;
    if (s.active !== 'back') bad.push(`${name}: after the zoom in keyboard focus is on ${s.active}`);
    const was = s.t;
    if (s.back) await p.evaluate(() => [...document.querySelectorAll('button')].find(b => /All tables/.test(b.textContent)).click());
    else await p.keyboard.press('Escape');
    const o = await settledOverview(p);
    if (o.t || !matchesUrl(o)) bad.push(`${name}: All tables left ${sayState(o)}`);
    else if (o.active !== was) bad.push(`${name}: after the zoom out keyboard focus is on ${o.active}, not ${was}'s cell`);
  };
  for (const [name, run, opts = {}] of scenarios) {
    const p = await fresh();
    try {
      try { await run(p); } catch (e) { bad.push(`${name}: the inputs failed: ${e.message.split('\n')[0]}`); continue; }
      const s = await settledOverview(p).catch(e => ({ error: e.message.split('\n')[0] }));
      if (s.error) { bad.push(`${name}: the page broke (${s.error})`); continue; }
      if (!matchesUrl(s)) { bad.push(`${name}: ${sayState(s)}`); continue; }
      if (opts.t !== undefined && s.t !== opts.t) { bad.push(`${name}: ended on ${s.t ?? 'the overview'}, want ${opts.t}`); continue; }
      if (opts.after !== 'none') await allTables(p, name, s);
      seen.push(`${name}: ${s.t ?? 'overview'}`);
    } finally { await p.close(); }
  }
  // Reduced motion: the same inputs, no animation.
  {
    const p = await fresh('tables=1', true);
    try {
      const [a, b] = [await cellAt(p, A), await cellAt(p, B)];
      // What the last click landed on: Esc's traversal back is asynchronous, so a click sent a few ms after it can come
      // while table A is still shown over the hidden overview (no cell under it), or once the overview is back. The page
      // must do what that click meant: B's cell opens B; a click on the table still shown leaves the overview.
      await p.evaluate(() => addEventListener('click', e => { window.__hit = e.target.closest?.('[data-overview-cell]')?.dataset.overviewCell ?? 'table'; }, true));
      await p.mouse.click(...a); await p.keyboard.press('Escape'); await p.mouse.click(...b);
      const s = await settledOverview(p), hit = await p.evaluate(() => window.__hit), want = hit === B ? B : null;
      if (!matchesUrl(s) || s.t !== want) bad.push(`reduced motion, click Esc click (the click on ${hit}): ${sayState(s)}`);
      else { await allTables(p, 'reduced motion', s); seen.push(`reduced motion: the click on ${hit}, ${s.t ?? 'overview'}`); }
    } finally { await p.close(); }
  }
  // A ?t no table has: the overview, the key dropped from the URL.
  {
    const p = await fresh('tables=1&t=no-such-table');
    try { const s = await settledOverview(p); if (s.t || !matchesUrl(s)) bad.push(`?t=no-such-table: ${sayState(s)}`); else seen.push('?t=no-such-table: overview'); } finally { await p.close(); }
  }
  // A reload on each URL lands on it: the table, then the overview.
  {
    const p = await fresh(`tables=1&t=${B}`);
    try {
      let s = await settledOverview(p);
      if (s.t !== B || !matchesUrl(s)) bad.push(`load on ?t=${B}: ${sayState(s)}`);
      await p.reload({ waitUntil: 'domcontentloaded' }); await sleep(2500); s = await settledOverview(p);
      if (s.t !== B || !matchesUrl(s)) bad.push(`reload on ?t=${B}: ${sayState(s)}`);
      await p.keyboard.press('Escape'); s = await settledOverview(p);
      if (s.t || !matchesUrl(s)) bad.push(`Esc on a loaded ?t=${B}: ${sayState(s)}`);
      await p.reload({ waitUntil: 'domcontentloaded' }); await sleep(2500); s = await settledOverview(p);
      if (s.t || !matchesUrl(s)) bad.push(`reload on the overview: ${sayState(s)}`);
      else seen.push('reloads: table, overview');
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : seen.join(' | ') };
}));
// With sound on, the overview's small tables (and the stage hidden under it) play nothing, and an opened table plays each
// of its events once: two copies of a table (the stage and its small table) playing one event start the same node at the
// same AudioContext time with the same frequency.
group(() => check('tables-sounds', 'With ?tables=1 at 1440x790 and sound on: on the overview for 60 s no audio starts (no HTMLMediaElement play, no Web Audio node started), and inside an opened table for 30 s sounds play, each event\'s once (no two identical node starts at one time)', async () => {
  const p = await newPage();
  try {
    await p.setViewport({ width: 1440, height: 790 });
    await p.evaluateOnNewDocument(() => {
      localStorage.setItem('nollmit:sound', 'on');
      const log = (window.__audio = []);
      const play0 = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function (...a) { log.push({ kind: 'media', t: performance.now() }); return play0.apply(this, a); };
      for (const N of ['AudioBufferSourceNode', 'OscillatorNode']) {
        const start0 = window[N].prototype.start;
        window[N].prototype.start = function (when = 0, ...a) {
          log.push({ kind: N, t: performance.now(), when: Math.round(when * 1e4) / 1e4, f: this.frequency?.value ?? this.buffer?.length ?? 0 });
          return start0.call(this, when, ...a);
        };
      }
      const Ctx = window.AudioContext;
      window.AudioContext = class extends Ctx { constructor(...a) { super(...a); log.push({ kind: 'context', t: performance.now() }); } };
    });
    await p.goto(`${BASE}/?tables=1`, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await p.waitForFunction(() => document.querySelector('[data-overview-cell] [data-small-table]'), { timeout: 120000 });
    await sleep(2000);
    await p.keyboard.press('Shift'); // a gesture that unlocks the sound and opens nothing
    await sleep(500);
    const ctx = await p.evaluate(() => window.__audio.some(e => e.kind === 'context'));
    const t0 = await p.evaluate(() => performance.now());
    await sleep(60000);
    const over = await p.evaluate(t0 => window.__audio.filter(e => e.t >= t0 && e.kind !== 'context'), t0);
    const bad = [];
    if (!ctx) bad.push('no AudioContext after the gesture (sound not on: nothing tested)');
    if (over.length) bad.push(`on the overview ${over.length} audio starts in 60 s (${[...new Set(over.map(e => e.kind))].join(', ')})`);
    await clickCenter(p, '[data-overview-cell="5-10-200bb"] [data-small-table]'); await sleep(1500);
    const t1 = await p.evaluate(() => performance.now());
    await sleep(30000);
    const inside = await p.evaluate(t1 => window.__audio.filter(e => e.t >= t1 && e.kind !== 'context' && e.kind !== 'media'), t1);
    const sig = e => `${e.kind}|${e.when}|${e.f}`, seenSig = new Map();
    for (const e of inside) seenSig.set(sig(e), (seenSig.get(sig(e)) ?? 0) + 1);
    const twice = [...seenSig].filter(([, n]) => n > 1);
    if (!inside.length) bad.push('inside the table no sound in 30 s (nothing tested)');
    if (twice.length) bad.push(`inside the table ${twice.length} node starts doubled (${twice.slice(0, 3).map(([k, n]) => `${k} x${n}`).join(', ')})`);
    return { pass: !bad.length, detail: bad.length ? bad.join('; ') : `overview: 0 audio starts in 60 s; table: ${inside.length} node starts in 30 s, none doubled` };
  } finally { await p.close(); }
}));
group(() => check('tables-history', 'With ?tables=1 at 1440x790, Back and Forward walk overview, table, overview: a click opens a table (?t), Back is the overview, Forward the table again, Back the overview; after a table and two neighbours, "All tables" goes straight to the overview, and Forward from there to the table', async () => {
  const bad = [], seen = [], A = '5-10-200bb';
  const p = await scriptedTable(1440, 790, false, 'tables=1');
  try {
    await settledOverview(p);
    const walk = [];
    const step = async (how, fn, want) => {
      await fn(); const s = await settledOverview(p); walk.push(`${how} → ${s.t ?? 'overview'}`);
      if (!matchesUrl(s) || (s.t ?? null) !== want) bad.push(`${how}: ${sayState(s)}, want ${want ?? 'the overview'}`);
    };
    await step('click', () => clickCenter(p, `[data-overview-cell="${A}"] [data-small-table]`), A);
    await step('Back', () => p.evaluate(() => history.back()), null);
    await step('Forward', () => p.evaluate(() => history.forward()), A);
    await step('Back', () => p.evaluate(() => history.back()), null);
    await step('click', () => clickCenter(p, `[data-overview-cell="${A}"] [data-small-table]`), A);
    // 5/10 is the first row's right cell: down to 100/200, then left to 25/50.
    await p.keyboard.press('ArrowDown'); let s = await settledOverview(p); const k1 = s.t;
    await p.keyboard.press('ArrowLeft'); s = await settledOverview(p); const k2 = s.t;
    walk.push(`↓ ${k1} ← ${k2}`);
    if (k1 === A || k2 === k1 || !k2) bad.push(`the arrows moved ${A} → ${k1} → ${k2}`);
    await step('All tables', () => p.evaluate(() => [...document.querySelectorAll('button')].find(b => /All tables/.test(b.textContent)).click()), null);
    await step('Forward', () => p.evaluate(() => history.forward()), A);
    seen.push(walk.join(', '));
  } finally { await p.close(); }
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : seen.join(' | ') };
}));
// Owner, round 8: without ?tables=1 the landing is one table; "All tables" (tables-all-tables-entry) is its one way to the
// others, and nothing of the overview is drawn until it is wanted.
group(() => check('tables-no-switch', 'Without ?tables=1 the page at 1440x790 (the landing) draws no overview, no edges and no neighbour arrows: the single table, as before, with "All tables" its one way to the other tables', async () => {
  const p = await scriptedTable(1440, 790);
  try {
    const r = await p.evaluate(() => [document.querySelectorAll('[data-overview], [data-overview-cell], [data-edge], [data-small-table], [data-table-nav]').length, document.querySelectorAll('[data-desk-table]').length]);
    return { pass: !r[0] && r[1] === 1, detail: `${r[0]} overview parts or arrows, ${r[1]} desktop table` };
  } finally { await p.close(); }
}));
// Owner, round 8 (the launch): the landing is ONE table, 5/10 at 200 bb (5-10-200bb; without it the engine's first),
// never the overview. With more than one table the landing carries "All tables" (the overview of every table: a click
// zooms into one, and a way back returns to 5-10-200bb), with no URL switch; with one table there is no "All tables" and
// the page is the single-table page. ?tables=1 still opens the overview. About, Stats, "All tables", the way back and the
// table arrows are one pill family. ONLY_TABLES keeps the engine's stream to the tables named (the snapshot and every
// message), so one fixture engine stands in for an engine that runs one table, or runs no 5/10.
const ONLY_TABLES = keys => {
  const Real = window.EventSource;
  window.EventSource = class extends Real {
    set onmessage(fn) {
      super.onmessage = e => {
        let m = null; try { m = JSON.parse(e.data); } catch { return fn(e); }
        if (m.type === 'snapshot' && m.payload?.tables) {
          m.payload.tables = Object.fromEntries(Object.entries(m.payload.tables).filter(([k]) => keys.includes(k)));
          return fn(new MessageEvent('message', { data: JSON.stringify(m), lastEventId: e.lastEventId }));
        }
        if (m.table && !keys.includes(m.table)) return;
        fn(e);
      };
    }
    get onmessage() { return super.onmessage; }
  };
};
const LAUNCH_SIZES = [[1280, 720], [1440, 900], [1728, 1117]];
const ENGINE_KEYS = ['1-2-100bb', '5-10-200bb', '25-50-500bb', '100-200-100bb'];
const launchPage = async (w, h, keys = null, query = '') => {
  const p = await newPage(); await p.setViewport({ width: w, height: h });
  if (keys) await p.evaluateOnNewDocument(ONLY_TABLES, keys);
  await scriptStream(p);
  await p.goto(`${BASE}/${withQuery(query)}`, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await p.waitForFunction(() => window.__stream?.last?.players?.length && document.querySelector('[data-seat]'), { timeout: 120000 });
  await sleep(2500);
  return p;
};
// What the first screen shows: the stage's table (its key, its stakes in the status row, its seats drawn), the overview
// (cells drawn), the URL, and the pills.
const LAUNCH_STATE = () => {
  const shown = e => { if (!e || !e.getClientRects().length) return false; for (let x = e; x; x = x.parentElement) { const c = getComputedStyle(x); if (c.visibility === 'hidden' || c.display === 'none' || +c.opacity < 0.05) return false; } return true; };
  const stage = document.querySelector('.stage-zoom'), q = new URLSearchParams(location.search);
  const stakes = [...document.querySelectorAll('[data-status-hand] span')].filter(s => /^\d+\/\d+$/.test(s.textContent.trim()) && shown(s)).map(s => s.textContent.trim());
  const pill = re => [...document.querySelectorAll('button, a')].filter(b => re.test(b.textContent.trim()) && shown(b));
  return {
    url: location.search, t: q.get('t'), tables: q.get('tables'), key: stage?.dataset.stageKey ?? null, stakes: stakes[0] ?? null,
    stage: shown(stage) && !document.documentElement.hasAttribute('data-overview'), seats: [...document.querySelectorAll('.stage-zoom [data-desk-table] [data-seat]')].filter(shown).length,
    cells: [...document.querySelectorAll('[data-overview-cell]')].filter(shown).length, arrows: [...document.querySelectorAll('[data-table-nav], [data-edge]')].filter(shown).length,
    all: pill(/^All tables$/).length, back: [...document.querySelectorAll('[data-landing-back]')].filter(shown).length,
  };
};
const launchState = p => p.evaluate(LAUNCH_STATE);
group(() => check('tables-landing-default', 'At 1280x720, 1440x900 and 1728x1117, "/" with the engine\'s four tables opens on one table, 5/10 at 200 bb: the stage drawn (not hidden under an overview), its key 5-10-200bb (data-stage-key) and 5/10 in the status row, its seats drawn, no overview cell and no neighbour arrow or edge shown, no ?t or ?tables in the URL; the same 6 s later. With the engine running no 5-10-200bb (1/2, 25/50, 100/200) it opens on the first, 1-2-100bb, seats drawn: never an empty stage', async () => {
  const bad = [], seen = [];
  for (const [w, h] of LAUNCH_SIZES) for (const [keys, want, sb] of [[null, '5-10-200bb', '5/10'], [ENGINE_KEYS.filter(k => k !== '5-10-200bb'), '1-2-100bb', '1/2']]) {
    const size = `${w}x${h}${keys ? ' without 5/10' : ''}`, p = await launchPage(w, h, keys);
    try {
      for (const when of ['at load', '6 s later']) {
        if (when !== 'at load') await sleep(6000);
        const s = await launchState(p);
        const why = [s.key !== want && `stage key ${s.key}`, s.stakes !== sb && `status row ${s.stakes}`, !s.stage && 'stage hidden', s.seats < 2 && `${s.seats} seats`,
          s.cells && `${s.cells} overview cells shown`, s.arrows && `${s.arrows} arrows or edges`, (s.t || s.tables) && `URL ${s.url}`].filter(Boolean);
        if (why.length) bad.push(`${size} ${when}: ${why.join(', ')}`);
      }
      seen.push(`${size}: ${want}`);
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.slice(0, 6).join(' | ') : seen.join(' | ') };
}));
group(() => check('tables-all-tables-entry', 'At 1280x720, 1440x900 and 1728x1117 on "/" with four tables: an "All tables" pill shown, its label on one line; a click opens the overview (every table\'s cell shown, the stage hidden, ?tables=1, no ?t); there a way back ([data-landing-back], naming 5/10 · 200 bb, no "All tables" text) returns to "/" on 5-10-200bb as one table ("All tables" shown again, no arrows); from the overview a click on 25/50 zooms in (?t=25-50-500bb, arrows shown), its "All tables" goes back to the overview and the way back to "/"; Forward and Back walk landing, overview, 25/50 as visited', async () => {
  const bad = [], seen = [];
  const pillOf = (p, re) => p.evaluate(src => { const re = new RegExp(src); const b = [...document.querySelectorAll('button, a')].find(e => re.test(e.textContent.trim()) && e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden');
    if (!b) return null; const r = b.getBoundingClientRect(), tops = [];
    for (const w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT); w.nextNode();) { if (!w.currentNode.textContent.trim()) continue; const range = document.createRange(); range.selectNodeContents(w.currentNode); tops.push(...[...range.getClientRects()].filter(x => x.width > 1).map(x => Math.round(x.top))); }
    const lines = new Set(tops).size; return { x: r.left + r.width / 2, y: r.top + r.height / 2, lines, text: b.textContent.trim() }; }, re.source);
  for (const [w, h] of LAUNCH_SIZES) {
    const size = `${w}x${h}`, p = await launchPage(w, h), steps = [];
    const at = async (name, want) => {
      const s = await launchState(p), why = Object.entries(want).filter(([k, v]) => (typeof v === 'function' ? !v(s[k]) : s[k] !== v)).map(([k]) => `${k} ${JSON.stringify(s[k])}`);
      if (why.length) bad.push(`${size} ${name}: ${why.join(', ')}`);
      steps.push(name);
      return !why.length;
    };
    const landing = { key: '5-10-200bb', stage: true, cells: 0, arrows: 0, all: 1, t: null, tables: null, back: 0 };
    const overview = { cells: 4, stage: false, tables: '1', t: null, all: 0, back: 1 };
    try {
      const all = await pillOf(p, /^All tables$/);
      if (!all) { bad.push(`${size}: no "All tables" on the landing`); continue; }
      if (all.lines !== 1) bad.push(`${size}: "All tables" on ${all.lines} lines`);
      await at('landing', landing);
      await p.mouse.click(all.x, all.y); await sleep(1500);
      if (!await at('overview', overview)) continue;
      const back = await p.evaluate(() => { const b = document.querySelector('[data-landing-back]'); const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, text: b.textContent.trim() }; });
      if (!/5\/10 · 200 bb/.test(back.text) || /all tables/i.test(back.text)) bad.push(`${size}: the way back reads "${back.text}"`);
      await p.mouse.click(back.x, back.y); await sleep(1500);
      await at('back on the landing', landing);
      const all2 = await pillOf(p, /^All tables$/); await p.mouse.click(all2.x, all2.y); await sleep(1500);
      await at('overview again', overview);
      await clickCenter(p, '[data-overview-cell="25-50-500bb"] [data-small-table]'); await sleep(1500);
      await at('in 25/50', { t: '25-50-500bb', stage: true, key: '25-50-500bb', arrows: n => n >= 1, all: 1, cells: 0 });
      const all3 = await pillOf(p, /^All tables$/); await p.mouse.click(all3.x, all3.y); await sleep(1500);
      await at('overview from 25/50', overview);
      // History: the landing, the overview (opened from it), 25/50; "All tables" went back to the overview's entry.
      await p.goForward(); await sleep(1500);
      await at('Forward: 25/50', { t: '25-50-500bb', key: '25-50-500bb', arrows: n => n >= 1 });
      await p.goBack(); await sleep(1500);
      await at('Back: overview', overview);
      await p.goBack(); await sleep(1500);
      await at('Back: the landing', landing);
      seen.push(`${size}: ${steps.join(' → ')}`);
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.slice(0, 8).join(' | ') : seen.join(' | ') };
}));
// The two pages fed one same state (the four-table page's 5/10 state, its bets out, played to both), the clock and the
// status label (their seconds and the watching count run on their own) masked, and "All tables" masked on the four-table one.
group(() => check('tables-one-table-same', 'At 1280x720, 1440x900 and 1728x1117, with the engine running one table (5-10-200bb only) there is no "All tables" control, no overview and no arrows, and the first screen equals the four-table landing pixel for pixel (at most 4 pixels off by 1-2 levels: antialiasing) outside "All tables" (which that one must show) and the live counts (the status row\'s clock and label, the shot clock\'s ring, the calls today): the same state played to both, every animation held at its start', async () => {
  const bad = [], seen = [];
  for (const [w, h] of LAUNCH_SIZES) {
    const size = `${w}x${h}`, four = await launchPage(w, h), one = await launchPage(w, h, ['5-10-200bb']);
    try {
      const s1 = await launchState(one), s4 = await launchState(four);
      if (s1.all || s1.cells || s1.arrows || s1.back ) bad.push(`${size} one table: ${s1.all} "All tables", ${s1.cells} cells, ${s1.arrows} arrows`);
      if (!s4.all) { bad.push(`${size}: the four-table landing shows no "All tables"`); continue; }
      const state = await four.evaluate(() => window.__stream.last);
      for (const p of [four, one]) await p.evaluate(st => { window.__stream.last = st; window.__stream.bets(); }, state);
      // A pulse's phase is the time since each page drew it: held at its start.
      // Settled: no finite animation running for 1 s (a deal, a flight), then every endless one (a pulse) held at its start.
      await sleep(3000);
      const settle = async p => { await p.bringToFront(); await p.waitForFunction(() => { const busy = document.getAnimations().some(a => a.timeline === document.timeline && a.playState === 'running' && a.effect?.getComputedTiming().iterations !== Infinity); if (busy) window.__calm = 0; else window.__calm = (window.__calm || 0) + 1; return window.__calm >= 10; }, { polling: 100, timeout: 30000 }).catch(() => {}); await p.evaluate(() => document.getAnimations().forEach(a => { if (a.timeline === document.timeline && a.playState === 'running') { a.pause(); a.currentTime = 0; } })); };
      await settle(four); await settle(one);
      const masks = await Promise.all([four, one].map(p => p.evaluate(() => {
        const box = (e, m = 2) => { const r = e.getBoundingClientRect(); return [r.left - m, r.top - m, r.right + m, r.bottom + m]; };
        const m = [...document.querySelectorAll('[data-all-tables-button]')].map(e => box(e, 6)); // its shadow too
        for (const s of document.querySelectorAll('span')) if (/^\d\d:\d\d:\d\d$/.test(s.textContent.trim()) && s.getClientRects().length) m.push(box(s));
        const label = [...document.querySelectorAll('span')].find(s => /^(Live|Offline|Paused|Closed)/.test(s.textContent.trim()) && s.getClientRects().length);
        if (label) m.push(box(label));
        // The shot clock's ring (drawn from the time left, each frame) and the API card's calls today (the engine's count).
        for (const r of document.querySelectorAll('[data-clock-ring]')) if (r.getClientRects().length) m.push(box(r, 3));
        const calls = [...document.querySelectorAll('span, div')].find(e => e.children.length < 4 && /^Calls today/.test(e.textContent.trim()));
        if (calls) m.push(box(calls));
        return { m };
      })));
      // One at a time, each brought to the front (a background tab draws no frames).
      const shot = async p => { await p.bringToFront(); await sleep(400); return png(await p.screenshot({ encoding: 'base64' })); };
      const a = await shot(four), b = await shot(one);
      const masked = [...masks[0].m, ...masks[1].m], inMask = (x, y) => masked.some(([l, t, r, bb]) => x >= l && x < r && y >= t && y < bb);
      // Every pixel compared; a pixel off by 1 or 2 levels is a shadow's antialiasing drawn a hair apart (seen once in a few
      // runs, on one pixel): up to 4 such are noted, not failed. Any pixel off by more fails.
      let diff = 0, noise = 0, first = null;
      for (let y = 0; y < a.h; y++) for (let x = 0; x < a.w; x++) {
        const i = (y * a.w + x) * 4, d = Math.max(Math.abs(a.px[i] - b.px[i]), Math.abs(a.px[i + 1] - b.px[i + 1]), Math.abs(a.px[i + 2] - b.px[i + 2]));
        if (!d || inMask(x, y)) continue;
        if (d <= 2) noise++; else diff++;
        first ??= [x, y, `rgb(${[...a.px.subarray(i, i + 3)]}) vs rgb(${[...b.px.subarray(i, i + 3)]})`];
      }
      if (diff || noise > 4) bad.push(`${size}: ${diff} px differ outside the masks, ${noise} by 1-2 levels (first at ${first})`);
      seen.push(`${size}: ${diff} px differ${noise ? ` (${noise} by 1-2 levels at ${first})` : ''}, ${masked.length} masks`);
    } finally { await Promise.all([four.close(), one.close()]); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.join(' | ') : seen.join(' | ') };
}));
// Every control on the first screen with its box, its type (padding, font size, radius, border) and its hit area (the
// element hit at its centre's edges: an ::after reach counts).
const CONTROLS = () => {
  const shown = e => { if (!e.getClientRects().length) return false; for (let x = e; x; x = x.parentElement) { const c = getComputedStyle(x); if (c.visibility === 'hidden' || c.display === 'none' || +c.opacity < 0.05) return false; } return true; };
  return [...document.querySelectorAll('button, a, [role=switch], [data-overview-cell]')].filter(e => {
    if (e.closest('[data-overview-cell]') && !e.matches('[data-overview-cell]')) return false; // a cell is one control
    const r = e.getBoundingClientRect(); return r.width > 0 && r.bottom > 0 && r.top < innerHeight && shown(e);
  }).map(e => {
    const r = e.getBoundingClientRect(), c = getComputedStyle(e), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const hits = (x, y) => { const t = document.elementFromPoint(x, y); return !!t && (t === e || e.contains(t)); };
    // The hit area across and down: the widest span round the centre (in 0.5px steps, to 30px out) that still hits it.
    const reach = (dx, dy) => { let n = 0; while (n < 30 && hits(cx + dx * (n + 0.5), cy + dy * (n + 0.5))) n += 0.5; return n; };
    const hit = { w: reach(-1, 0) + reach(1, 0), h: reach(0, -1) + reach(0, 1) };
    return { name: (e.getAttribute('aria-label') || e.textContent.trim()).replace(/\s+/g, ' ').slice(0, 36), box: [r.left, r.top, r.right, r.bottom], w: r.width, h: r.height,
      pad: [c.paddingTop, c.paddingRight, c.paddingBottom, c.paddingLeft].join(' '), font: c.fontSize, radius: c.borderTopLeftRadius, border: c.borderTopWidth,
      pill: e.matches('[data-pill]'), round: e.dataset.pillForm === 'round', cell: e.matches('[data-overview-cell]'), seat: !!e.closest('[data-seat]'), hit, vertical: c.writingMode.startsWith('vertical') };
  });
};
const launchViews = async (w, h, fn) => {
  const p = await launchPage(w, h);
  try {
    await fn('landing', p);
    const clickPill = async re => { const r = await p.evaluate(src => { const re = new RegExp(src); const b = [...document.querySelectorAll('button, a')].find(e => re.test(e.textContent.trim()) && e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden'); if (!b) return null; const r = b.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }, re.source); if (!r) return false; await p.mouse.click(...r); await sleep(1500); return true; };
    if (!await clickPill(/^All tables$/)) return 'no "All tables" on the landing';
    await fn('overview', p);
    await clickCenter(p, '[data-overview-cell="25-50-500bb"] [data-small-table]'); await sleep(1500);
    await fn('in 25/50', p);
    return null;
  } finally { await p.close(); }
};
group(() => check('tables-button-family', 'At 1280x720, 1440x900 and 1728x1117, on the landing, the overview and inside a table: About and Stats are boxes of equal height, padding, font size, radius and border (the same within 0.5px), and so is every pill shown with them (All tables, the way back, the table arrows: an arrow on its side has the height across); every control on the first screen (the toggles, the cells, a seat\'s model link, Sponsor) has a hit area 24px or more each way; at 390x844 (the phone layout) the tab bar\'s Table, Stats and About are 44px or more each way', async () => {
  const bad = [], seen = [];
  for (const [w, h] of LAUNCH_SIZES) {
    const size = `${w}x${h}`;
    const err = await launchViews(w, h, async (view, p) => {
      const cs = await p.evaluate(CONTROLS), about = cs.filter(c => /^(ⓘ )?About$/.test(c.name)), stats = cs.filter(c => /^Stats$/.test(c.name));
      if (about.length !== 1 || stats.length !== 1) { bad.push(`${size} ${view}: ${about.length} About, ${stats.length} Stats`); return; }
      const fam = cs.filter(c => /^(About|Stats|All tables)$/.test(c.name) || /^Go to table|^Back to/.test(c.name) || c.pill), ref = stats[0];
      for (const c of [about[0], ...fam]) {
        const hh = c.vertical ? c.w : c.h, pad = c.vertical ? c.pad.split(' ').slice(1).concat(c.pad.split(' ').slice(0, 1)).join(' ') : c.pad;
        // An arrow-only round pill (owner round 11) is a circle the family's height: no side padding.
        const why = [Math.abs(hh - ref.h) > 0.5 && `height ${hh.toFixed(1)} (Stats ${ref.h.toFixed(1)})`, !c.vertical && !c.round && pad !== ref.pad && `padding ${pad} (Stats ${ref.pad})`,
          c.font !== ref.font && `font ${c.font} (Stats ${ref.font})`, c.radius !== ref.radius && `radius ${c.radius}`, c.border !== ref.border && `border ${c.border}`].filter(Boolean);
        if (why.length) bad.push(`${size} ${view} ${c.name}: ${why.join(', ')}`);
      }
      for (const c of cs) if (c.hit.w < 24 - 0.01 || c.hit.h < 24 - 0.01) bad.push(`${size} ${view} ${c.name}: hit area ${c.hit.w}x${c.hit.h}`);
      seen.push(`${size} ${view}: ${fam.length} pills at ${ref.h.toFixed(1)}px, ${cs.length} controls`);
    });
    if (err) bad.push(`${size}: ${err}`);
  }
  const p = await launchPage(390, 844);
  try {
    const cs = (await p.evaluate(CONTROLS)).filter(c => /^(Table|Stats|About)$/.test(c.name));
    if (cs.length !== 3) bad.push(`390x844: ${cs.length} tab bar items`);
    for (const c of cs) if (c.w < 44 || c.h < 44) bad.push(`390x844 ${c.name}: ${c.w.toFixed(1)}x${c.h.toFixed(1)}`);
    seen.push(`390x844: tab bar ${cs.map(c => `${c.name} ${c.w.toFixed(0)}x${c.h.toFixed(0)}`).join(', ')}`);
  } finally { await p.close(); }
  return { pass: !bad.length, detail: bad.length ? bad.slice(0, 10).join(' | ') + (bad.length > 10 ? ` (+${bad.length - 10})` : '') : seen.join(' | ') };
}));
group(() => check('tables-controls-no-overlap', 'At 1280x720, 1440x900 and 1728x1117, on the landing, the overview and inside a table, no two controls on the first screen overlap (buttons, links, switches, each overview cell as one; a control inside another\'s box is its part): boxes at least 0.5px apart', async () => {
  const bad = [], seen = [];
  for (const [w, h] of LAUNCH_SIZES) {
    const size = `${w}x${h}`;
    const err = await launchViews(w, h, async (view, p) => {
      const cs = await p.evaluate(CONTROLS), hits = [];
      for (let i = 0; i < cs.length; i++) for (let j = i + 1; j < cs.length; j++) {
        const [a, b] = [cs[i].box, cs[j].box];
        if (a[0] < b[2] - 0.5 && b[0] < a[2] - 0.5 && a[1] < b[3] - 0.5 && b[1] < a[3] - 0.5) hits.push(`${cs[i].name} × ${cs[j].name}`);
      }
      if (hits.length) bad.push(`${size} ${view}: ${hits.slice(0, 4).join(', ')}`);
      seen.push(`${size} ${view}: ${cs.length} controls`);
    });
    if (err) bad.push(`${size}: ${err}`);
  }
  return { pass: !bad.length, detail: bad.length ? bad.join(' | ') : seen.join(' | ') };
}));
// Owner, round 5: a view change (a zoom in from the overview, a zoom out, a slide to a neighbour, a load of ?t=KEY, a
// refresh inside a table) is no game event. Every table plays on the engine whether or not anyone looks, so the table
// that comes into view is drawn as it stands: no deal, no shuffle, no card or chip flight, nothing outside the moving
// table moves or shakes. The stream is held (VIEW_HOLD: nothing reaches the page after the hold), so any game motion
// seen is a replay. VIEW_REC films the page frame by frame (each frame read once its animation callbacks have run).
const VIEW_HOLD = () => {
  // 'snap' in sessionStorage: hold from the first snapshot on (a load or a refresh); else window.__vhold, set by the check.
  const after = sessionStorage.getItem('__vhold') === 'snap', Real = window.EventSource;
  window.__vhold = false; window.__vevents = [];
  window.EventSource = class extends Real {
    set onmessage(fn) {
      super.onmessage = e => {
        if (window.__vhold) return;
        let m = null; try { m = JSON.parse(e.data); } catch {}
        fn(e);
        if (m && m.type !== 'stats') window.__vevents.push({ t: performance.now(), table: m.table ?? null, type: m.type });
        if (after && m?.type === 'snapshot') window.__vhold = true;
      };
    }
    get onmessage() { return super.onmessage; }
  };
};
const VIEW_REC = () => {
  const R = window.__vrec = { s: [], on: false, flights: [], t0: 0 };
  R.start = () => { R.s = []; R.flights = []; R.t0 = performance.now(); R.on = true; };
  R.stop = () => { R.on = false; return { s: R.s, flights: R.flights, events: window.__vevents.filter(e => e.t > R.t0).map(e => ({ ...e, t: e.t - R.t0 })) }; };
  const eff = e => { let o = 1; for (let x = e; x; x = x.parentElement) o *= +getComputedStyle(x).opacity; return o; };
  const vis = e => { const b = e.getBoundingClientRect(); return b.width > 0 && b.height > 0 && getComputedStyle(e).visibility !== 'hidden' && b.bottom > 0 && b.top < innerHeight && b.right > 0 && b.left < innerWidth; };
  const box = e => { const b = e.getBoundingClientRect(); return [+b.left.toFixed(2), +b.top.toFixed(2), +b.width.toFixed(2), +b.height.toFixed(2)]; };
  // A transform other than none: a card rising, a chip or card mid-flight.
  const moved = e => { const t = getComputedStyle(e).transform; if (!t || t === 'none') return false; const m = t.match(/matrix\(([^)]+)\)/); if (!m) return true; const [a, b, c, d, x, y] = m[1].split(',').map(Number); return Math.abs(a - 1) > 0.001 || Math.abs(d - 1) > 0.001 || Math.abs(b) > 0.001 || Math.abs(c) > 0.001 || Math.abs(x) > 0.5 || Math.abs(y) > 0.5; };
  new MutationObserver(ms => { if (!R.on) return; for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1 && (n.matches('[data-flight], [data-deck]') || n.querySelector?.('[data-deck]'))) R.flights.push({ t: performance.now() - R.t0, what: n.matches('[data-flight]') ? `${n.dataset.flight} flight` : 'deck' }); })
    .observe(document, { childList: true, subtree: true });
  const sample = ts => {
    const tables = [...document.querySelectorAll('[data-desk-table]')].filter(vis);
    const cards = [], seats = [];
    tables.forEach(tb => {
      const where = tb.closest('[data-overview-cell]')?.dataset.overviewCell ?? (tb.closest('.stage-zoom') ? 'stage' : 'edge');
      // Each hole card (its wrapper, which the deal fades in, and the card, which may rise), the board's cards, the felt's
      // own parts and the seats' (which a fill-in fades): their own opacity and transform, not the zoom's or the slide's.
      for (const w of tb.querySelectorAll('[data-hole] > *')) { const c = w.querySelector('[role=img]') ?? w; if (!vis(c)) continue; cards.push([where, 'hole', +getComputedStyle(w).opacity, moved(w) || moved(c), c.getAttribute('aria-label') !== 'hidden card']); }
      for (const c of tb.querySelectorAll('[data-felt-cards] [role=img]')) if (vis(c)) cards.push([where, 'board', +getComputedStyle(c).opacity, moved(c), true]);
      for (const e of tb.querySelectorAll('[data-felt] > *, [data-seat] > *')) if (vis(e) && +getComputedStyle(e).opacity < 0.98 && !e.matches('.opacity-40')) seats.push(`${where} ${e.closest('[data-seat]') ? `seat ${e.closest('[data-seat]').dataset.seat}` : 'felt'} part at ${(+getComputedStyle(e).opacity).toFixed(2)}`);
    });
    const decks = [...document.querySelectorAll('[data-deck]')].filter(vis).length, flights = document.querySelectorAll('[data-flight]').length;
    // Everything outside the moving table: the header's title, the status row's items, the pills, the Stats button, the
    // panels' outer boxes; with each, its opacity as drawn.
    const els = {};
    const put = (k, e) => { if (e && e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden') els[k] = [...box(e), +eff(e).toFixed(3)]; };
    const sec = document.querySelector('section[data-screen]');
    put('title', sec?.querySelector('h1'));
    const row = document.querySelector('[data-status-hand]')?.closest('.flex-wrap');
    if (row) {
      const label = row.firstElementChild; put('status Live', label);
      const hand = row.querySelector('[data-status-hand]');
      if (hand) [...hand.children].filter(e => e.tagName === 'SPAN').forEach((e, i) => put(`status ${['Hand #', 'stakes', 'clock'][i]}`, e));
      put('status Chips/BB', row.querySelector('[role=group]'));
      put('status Sound', [...row.querySelectorAll('button')].at(-1));
    }
    for (const e of document.querySelectorAll('[data-table-nav]')) put(`pill ${e.dataset.tableNav} "${e.textContent.trim()}"`, e);
    put('All tables', document.querySelector('[data-all-tables-button]'));
    put('About', document.querySelector('[data-about-pill]'));
    put('Stats button', [...document.querySelectorAll('button')].find(b => /^Stats/.test(b.textContent.trim()) && b.getClientRects().length));
    const st = document.querySelector('.stage-zoom');
    if (st && getComputedStyle(st).visibility !== 'hidden') { put('P&L panel', st.querySelector('#phone-stats')); put('reasoning panel', st.querySelector('[data-reasoning]')); }
    const de = document.documentElement;
    // The stage's face-up cards wherever they are drawn (a slide brings its table in from outside the window).
    const st0 = document.querySelector('.stage-zoom [data-desk-table]');
    const faces = st0 && getComputedStyle(st0).visibility !== 'hidden' ? [...st0.querySelectorAll('[data-hole] [role=img], [data-felt-cards] [role=img]')].filter(c => c.getClientRects().length && c.getAttribute('aria-label') !== 'hidden card').length : 0;
    // The reasoning panel's text as drawn (a reason typing out grows it frame by frame).
    const reason = st0 ? (document.querySelector('.stage-zoom [data-reasoning]')?.textContent ?? '').length : -1;
    R.s.push({ t: ts - R.t0, key: document.querySelector('[data-stage-key]')?.dataset.stageKey ?? '', reason, faces, cards, seats, decks, flights, els, scroll: [de.scrollWidth, de.scrollHeight], bar: [innerWidth - de.clientWidth, innerHeight - de.clientHeight] });
  };
  const loop = ts => setTimeout(() => { if (R.on) sample(ts); requestAnimationFrame(loop); });
  requestAnimationFrame(loop);
  if (sessionStorage.getItem('__vrec') === 'load') R.start();
};
// A page on the tables switch with the stream able to be held and the frames filmed.
// `desk`: in desktop Chrome with scrollbars that take room (deskPage), every frame's scrollbars filmed too (BAR_REC).
const viewPage = async (w, h, query, desk = false) => {
  const p = desk ? await deskPage(w, h) : await newPage(); if (!desk) await p.setViewport({ width: w, height: h });
  await p.evaluateOnNewDocument(VIEW_HOLD); await p.evaluateOnNewDocument(VIEW_REC);
  if (desk) await p.evaluateOnNewDocument(BAR_REC);
  await p.goto(`${BASE}/?${query}`, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await p.waitForFunction(() => document.querySelectorAll('[data-seat] [data-hole]').length > 8, { timeout: 120000 });
  await sleep(2500);
  return p;
};
const stageStill = p => p.waitForFunction(() => { const t = document.querySelector('.stage-zoom [data-desk-table]'); return !t || !t.getAnimations().some(a => a.playState === 'running'); }, { timeout: 8000, polling: 50 }).catch(() => {});
// Held, and nothing of the live play before the hold still moving: no flight, no deck, no card rising or fading in.
const quiet = async p => {
  await p.evaluate(() => { window.__vhold = true; });
  await p.waitForFunction(() => !document.querySelector('[data-flight], [data-deck]') && ![...document.querySelectorAll('[data-hole] > *, [data-felt-cards] [role=img], [data-felt] > *, [data-seat] > *')].some(e => e.getAnimations().length || +getComputedStyle(e).opacity < 0.98 && e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden' && !e.matches('.opacity-40')),
    { timeout: 8000, polling: 50 }).catch(() => {});
  await sleep(300);
};
// Every view change, filmed with the stream held, at a window size: each { name, rec } (rec: VIEW_REC's frames).
const VIEW_SIZES = [[1440, 790], [1728, 1117]];
const filmViews = async (w, h, { load = true, desk = false } = {}) => {
  const out = [], p = await viewPage(w, h, 'tables=1', desk);
  const filmed = async (name, act, ms = 1900) => {
    await p.evaluate(() => { window.__vhold = true; window.__vrec.start(); window.__bars?.reset(); });
    await act(); await sleep(ms); await stageStill(p);
    out.push({ name, rec: await p.evaluate(() => window.__vrec.stop()), bars: desk ? await barsSince(p) : null });
  };
  try {
    const keys = await p.evaluate(() => [...document.querySelectorAll('[data-overview-cell]')].map(a => a.dataset.overviewCell));
    await quiet(p);
    await filmed('zoom in', () => clickCenter(p, `[data-overview-cell="${keys[0]}"] [data-small-table]`));
    // Round the grid: each way a pill leads (the first table is the grid's top-left), then back out.
    for (const d of ['right', 'down', 'left', 'up']) {
      if (!(await p.$(`[data-table-nav="${d}"]`))) continue;
      await p.evaluate(() => { window.__vhold = false; }); await sleep(600); await quiet(p); // the stream catches up between views
      await filmed(`slide ${d}`, () => p.evaluate(d => document.querySelector(`[data-table-nav="${d}"]`).click(), d), 2100);
    }
    await p.evaluate(() => { window.__vhold = false; }); await sleep(600); await quiet(p);
    await filmed('zoom out', () => p.evaluate(() => document.querySelector('[data-all-tables-button]').click()), 2000);
    if (load) {
      // A load of ?tables=1&t=KEY and a refresh there: filmed from the page's first frame, held from its snapshot on.
      for (const [name, go] of [['direct load', () => p.goto(`${BASE}/?tables=1&t=${keys[1]}`, { waitUntil: 'domcontentloaded' })], ['refresh', () => p.reload({ waitUntil: 'domcontentloaded' })]]) {
        await p.evaluate(() => { sessionStorage.setItem('__vhold', 'snap'); sessionStorage.setItem('__vrec', 'load'); });
        await go();
        await p.waitForFunction(() => document.querySelectorAll('.stage-zoom [data-seat] [data-hole]').length > 8 && window.__vhold, { timeout: 60000 });
        await sleep(1700);
        // From the frame the table is drawn (its snapshot): as on table-refresh-fades, it fills in where it sits.
        const rec = await p.evaluate(() => window.__vrec.stop());
        out.push({ name, rec, load: true, bars: desk ? await barsSince(p) : null });
        await p.evaluate(() => { sessionStorage.removeItem('__vhold'); sessionStorage.removeItem('__vrec'); });
      }
    }
  } finally { await p.close(); }
  return out;
};
let viewFilms = null;
const viewFilmsOnce = () => (viewFilms ??= (async () => { const r = {}; for (const [w, h] of VIEW_SIZES) r[`${w}x${h}`] = await filmViews(w, h); return r; })());
// The same in desktop Chrome with scrollbars that take room (owner, round 9: the page shook going up or down a table).
let viewFilmsDesk = null;
const viewFilmsDeskOnce = () => (viewFilmsDesk ??= (async () => { const r = {}; for (const [w, h] of VIEW_SIZES) r[`${w}x${h} scrollbars`] = await filmViews(w, h, { desk: true }); return r; })());
group(() => check('tables-view-no-replay', 'With ?tables=1 at 1440x790 and 1728x1117 and the stream held (nothing new reaches the page), each view change (zoom in from the overview, slide right, down, left and up, zoom out, a load of ?tables=1&t=KEY, a refresh there) and the 1.5 s after it start no card or chip flight, no deal, no peel, no shuffle and no deck: every card the state has dealt is face up at its own box (its own opacity 1, no transform of its own) from the first frame its table is drawn, and no seat or felt part fades as if the hand had just started (a load fills in as on a refresh); after a zoom in or a slide the reasoning text is drawn whole at once (its length never grows frame to frame on the table landed on)', async () => {
  const bad = [], seen = [];
  const all = await viewFilmsOnce();
  for (const [size, films] of Object.entries(all)) for (const { name, rec, load } of films) {
    const tag = `${size} ${name}`, { s, flights, events } = rec;
    // A stream event for the table drawn would let motion after it count: the hold means none arrive.
    const firstEvent = events.find(e => !(load && e.type === 'snapshot'))?.t ?? Infinity;
    const early = flights.filter(f => f.t < firstEvent);
    if (early.length) bad.push(`${tag}: ${early.length} started (${[...new Set(early.map(f => f.what))].join(', ')}, the first at ${Math.round(early[0].t)} ms)`);
    const drawn = s.filter(x => x.t < firstEvent && x.cards.length);
    if (!drawn.length) { bad.push(`${tag}: no table drawn in ${s.length} frames`); continue; }
    const off = drawn.flatMap(x => x.cards.filter(c => c[2] < 0.98 || c[3]).map(c => `${c[0]} ${c[1]} card ${c[3] ? 'moving' : `at opacity ${c[2].toFixed(2)}`} at ${Math.round(x.t)} ms`));
    if (off.length) bad.push(`${tag}: ${off.length} card-frames not at rest (${[...new Set(off.map(o => o.replace(/ at -?\d+ ms$/, '')))].slice(0, 4).join('; ')}; first ${off[0].match(/at (-?\d+) ms$/)?.[1]} ms)`);
    const decks = drawn.filter(x => x.decks || x.flights);
    if (decks.length) bad.push(`${tag}: a deck or a flight drawn in ${decks.length} frames (from ${Math.round(decks[0].t)} ms)`);
    // The stage's dealt cards: as many face up in the first frame it is drawn as in the last.
    // (A slide's first frames are the table it leaves: from the first frame of the table it lands on.)
    const last = drawn.at(-1), stage = x => x.faces, first = drawn.find(x => x.key === last.key && stage(x) > 0);
    if (!load && first && stage(last) && stage(first) !== stage(last)) bad.push(`${tag}: ${stage(first)} face-up cards on the stage's first frame, ${stage(last)} on its last`);
    if (!load) { const fades = drawn.flatMap(x => x.seats); if (fades.length) bad.push(`${tag}: parts fading in as at a deal (${[...new Set(fades)].slice(0, 3).join('; ')})`); }
    // Round 6: the reason on show arrived before the view changed, so it is drawn whole at once: on the table landed on,
    // the reasoning text never grows from one frame to the next (a reason typing out would).
    let grew = 0, firstGrow = null;
    if (!load) for (let i = 1; i < drawn.length; i++) {
      const a = drawn[i - 1], b = drawn[i];
      if (a.key === last.key && b.key === last.key && a.reason >= 0 && b.reason > a.reason) { grew++; firstGrow ??= `${a.reason} → ${b.reason} chars at ${Math.round(b.t)} ms`; }
    }
    if (grew) bad.push(`${tag}: the reasoning text grew in ${grew} frames (types out on arrival; first ${firstGrow})`);
    seen.push(`${tag}: ${s.length} frames, ${last.cards.length} cards at rest, ${flights.length} flights, reasoning ${last.reason} chars still`);
  }
  return { pass: !bad.length, detail: bad.length ? bad.slice(0, 40).join(' | ') : seen.join('; ') };
}));
group(() => check('tables-view-stable', 'With ?tables=1 at 1440x790 and 1728x1117, as headless Chrome draws it and again in desktop Chrome with scrollbars that take room (a fine pointer, 10px bars), filmed frame by frame through each view change (zoom in, slides right, down, left and up, zoom out, a load of ?t=KEY, a refresh there): every part outside the moving table keeps its box within 1px from the first frame to the last and in every frame between (only its opacity may change): the title, the status row\'s items (Live, Hand #, stakes, clock, Chips/BB, Sound), the pills (an arrow pill replaced by another fades, never moves while drawn), All tables, About, the Stats button, the P&L and reasoning panels\' outer boxes; the page\'s scroll size stays and no scrollbar appears (with scrollbars that take room: no box present in two frames running shows a scrollbar in one and not the other, and the root\'s clientWidth stays). The zoom in and out open and fold the status row\'s per-table items and move the Stats button by design (tables-status-row, tables-stats-button): there those are judged only while they do not glide', async () => {
  const bad = [], seen = [];
  const all = { ...(await viewFilmsOnce()), ...(await viewFilmsDeskOnce()) };
  for (const [size, films] of Object.entries(all)) for (const { name, rec, load, bars: barRec } of films) {
    const tag = `${size} ${name}`, s = load ? rec.s.filter(x => x.cards.length) : rec.s;
    if (s.length < 5) { bad.push(`${tag}: only ${s.length} frames`); continue; }
    const zoom = /^zoom/.test(name), glides = k => zoom && (/^status /.test(k) || k === 'Stats button');
    const keys = new Set(s.flatMap(x => Object.keys(x.els))), moved = [];
    for (const k of keys) {
      if (glides(k)) continue;
      // Judged while it is drawn: a part that fades in or out (a pill, a panel) never moves while any of it shows.
      const at = s.filter(x => x.els[k] && x.els[k][4] > 0.02);
      if (at.length < 2) continue;
      const ref = at[0].els[k], persist = s[0].els[k] && s.at(-1).els[k];
      let worst = 0, when = 0;
      for (const x of at) { const d = Math.max(...[0, 1, 2, 3].map(i => Math.abs(x.els[k][i] - ref[i]))); if (d > worst) { worst = d; when = x.t; } }
      if (persist && !k.startsWith('pill')) { const d = Math.max(...[0, 1, 2, 3].map(i => Math.abs(s[0].els[k][i] - s.at(-1).els[k][i]))); if (d > worst) { worst = d; when = s.at(-1).t; } }
      if (worst > 1) moved.push(`${k} by ${worst.toFixed(1)}px (at ${Math.round(when)} ms: ${ref.slice(0, 4).map(Math.round).join(',')} → ${(at.find(x => x.t === when) ?? s.at(-1)).els[k]?.slice(0, 4).map(Math.round).join(',')})`);
    }
    if (moved.length) bad.push(`${tag}: ${moved.length} moved: ${moved.slice(0, 5).join('; ')}`);
    const sc = s.filter(x => x.scroll.some((v, i) => Math.abs(v - s[0].scroll[i]) > 1));
    if (sc.length) bad.push(`${tag}: the page's scroll size ${s[0].scroll} → ${sc[0].scroll} at ${Math.round(sc[0].t)} ms`);
    if (barRec) {
      // Scrollbars that take room: the root's is always drawn (its page is taller than the window); no box's comes or goes.
      if (barRec.changes.length) bad.push(`${tag}: ${barRec.changes.length} scrollbar change(s): ${[...new Set(barRec.changes.map(c => c.replace(/ at \d+ ms$/, '')))].slice(0, 4).join('; ')}`);
      if (barRec.cw.length > 1) bad.push(`${tag}: the root's clientWidth ${barRec.cw.map(c => c.cw).join(' → ')}`);
      const bars = s.filter(x => x.bar.some((v, i) => Math.abs(v - s[0].bar[i]) > 0.5));
      if (bars.length) bad.push(`${tag}: the window's scrollbar room changed in ${bars.length} frames (from ${Math.round(bars[0].t)} ms)`);
    } else {
      const bars = s.filter(x => x.bar.some(v => v > 0));
      if (bars.length) bad.push(`${tag}: a scrollbar in ${bars.length} frames (from ${Math.round(bars[0].t)} ms)`);
    }
    seen.push(`${tag}: ${keys.size} parts still over ${s.length} frames`);
  }
  return { pass: !bad.length, detail: bad.length ? bad.slice(0, 40).join(' | ') : seen.join('; ') };
}));
// Owner, round 6: every arrow slide had about 120 ms with nothing on the stage (the old table faded out before the new
// one began to fade in). Filmed frame by frame at each size: from the click on a pill to the slide's end, the stage box
// (the table's box at rest) is covered, in every frame, by some table drawn there: its opacity as drawn (its own and its
// ancestors') times the share of the stage box it covers. The floor, 0.4: in a push the two tables meet half way, each
// covering half the box at full opacity (0.5), and a crossfade's midpoint gives about 0.5 x 0.5 to 1; 0.4 leaves room for
// the ease's frame steps but not for an empty stage (0) or a table mostly faded out over a stage half bare. The slide may
// not take longer than it did (140 ms of fading pills, 200 ms out and 300 ms in: 640 ms), judged as scheduled (each
// animation's delay and duration on the stage's table), since a busy machine's late frames stretch the time filmed.
const SLIDE_REC = () => {
  const eff = e => { let o = 1; for (let x = e; x; x = x.parentElement) o *= +getComputedStyle(x).opacity; return o; };
  const R = window.__srec = { s: [], on: false };
  R.start = box => { R.s = []; R.box = box; R.t0 = performance.now(); R.on = true; R.seen = new WeakSet(); R.sched = 0; };
  R.stop = () => { R.on = false; return R.s; };
  const tick = () => {
    if (R.on) {
      const S = R.box, area = S.width * S.height;
      let best = 0, n = 0;
      for (const e of document.querySelectorAll('.stage-zoom [data-desk-table], .stage-zoom [data-slide-ghost]')) {
        if (getComputedStyle(e).visibility === 'hidden') continue;
        const b = e.getBoundingClientRect(), w = Math.max(0, Math.min(b.right, S.left + S.width) - Math.max(b.left, S.left)), h = Math.max(0, Math.min(b.bottom, S.top + S.height) - Math.max(b.top, S.top));
        const v = eff(e) * w * h / area; n++;
        if (v > best) best = v;
      }
      const els = [...document.querySelectorAll('.stage-zoom [data-desk-table], .stage-zoom [data-slide-ghost]')];
      const moving = els.some(e => e.getAnimations().some(a => a.playState === 'running'));
      // Each animation run on the stage's table, once, as scheduled (its delay and duration): the slide's length by design,
      // which a loaded machine's late frames do not stretch.
      for (const a of els.filter(e => e.matches('[data-desk-table]')).flatMap(e => e.getAnimations())) if (a.playState !== 'finished' && !R.seen.has(a)) { R.seen.add(a); const t = a.effect.getTiming(); R.sched += (t.delay || 0) + (+t.duration || 0); }
      R.s.push({ t: performance.now() - R.t0, v: best, n, moving, sched: R.sched });
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
};
group(() => check('tables-slide-continuous', 'With ?tables=1 at 1440x790 and 1728x1117, in every frame of each arrow slide (right, down, left, up) some table is drawn on the stage: its opacity as drawn times the share of the stage\'s box (the table\'s box at rest) it covers is at least 0.4 (no frame shows an empty stage), and the slide is scheduled for no longer than before (640 ms: its animations\' delays and durations, which a busy machine does not stretch; the time filmed is reported)', async () => {
  const bad = [], seen = [];
  for (const [w, h] of VIEW_SIZES) {
    const p = await viewPage(w, h, 'tables=1');
    try {
      await p.evaluate(SLIDE_REC);
      const keys = await p.evaluate(() => [...document.querySelectorAll('[data-overview-cell]')].map(a => a.dataset.overviewCell));
      await clickCenter(p, `[data-overview-cell="${keys[0]}"] [data-small-table]`);
      await sleep(1200); await stageStill(p);
      for (const d of ['right', 'down', 'left', 'up']) {
        if (!(await p.$(`[data-table-nav="${d}"]`))) continue;
        await sleep(500);
        await p.evaluate(d => {
          const b = document.querySelector('.stage-zoom [data-desk-table]').getBoundingClientRect();
          window.__srec.start({ left: b.left, top: b.top, width: b.width, height: b.height });
          document.querySelector(`[data-table-nav="${d}"]`).click();
        }, d);
        await sleep(1100); await stageStill(p);
        const s = await p.evaluate(() => window.__srec.stop());
        const tag = `${w}x${h} slide ${d}`;
        // The slide: from the click to the last frame anything on the stage moved.
        const end = s.findLastIndex(x => x.moving), frames = s.slice(0, end + 2);
        if (end < 0) { bad.push(`${tag}: nothing moved`); continue; }
        const low = frames.filter(x => x.v < 0.4), dur = frames.at(-1).t, sched = s.at(-1).sched;
        if (low.length) bad.push(`${tag}: ${low.length} of ${frames.length} frames under 0.4 (lowest ${Math.min(...low.map(x => x.v)).toFixed(2)} at ${Math.round(low.reduce((a, x) => (x.v < a.v ? x : a)).t)} ms, from ${Math.round(low[0].t)} to ${Math.round(low.at(-1).t)} ms)`);
        // Its length as scheduled (the stage table's animations one after another: before, 140 + 200 out, then 300 in).
        if (sched > 640) bad.push(`${tag}: the slide is scheduled for ${Math.round(sched)} ms (over 640)`);
        seen.push(`${tag}: ${frames.length} frames, ${Math.round(sched)} ms scheduled (${Math.round(dur)} ms filmed), lowest ${Math.min(...frames.map(x => x.v)).toFixed(2)}`);
      }
    } finally { await p.close(); }
  }
  if (seen.length + bad.length < 8) bad.push(`only ${seen.length + bad.length} slides filmed`);
  return { pass: !bad.length, detail: bad.length ? bad.join(' | ') : seen.join('; ') };
}));
// Owner, round 6: "how can we visually display the stack sizes ... no numbers, but just stack sizes?"; round 7: stacks=1
// (stepped columns), in real chips, the fewest (greedy), one column per denomination, highest first, a column at most CAP
// high (lib/chips.ts); round 13: the Lodge's new-set chips as its photos show them (a base, a 6-arm swirl in the pattern
// colour, a black inlay, the edge in alternating base and pattern bands), $1 and $5 from the catalogue, a large $25,000
// in the owner's orange (lib/chips.ts's one table, with each colour's source). Every table is
// scripted through rounds of stacks from 10 bb to 1000 bb (in its own big blind, rotated round its seats; some a chip
// short of a round number, so every column shows), bets out at four seats.
const STACK_ROUNDS = [[0, 10, 20, 50, 100, 200, 300, 500, 1000], [10, 20, 50, 100, 200, 300, 500, 1000, 1000].map(b => -b), [15, 37, 75, 137, 250, 437, 640, 875, 999]];
const STACK_CAP = +readSrc('lib/chips.ts').match(/export const CAP = (\d+)/)[1];
group(() => check('tables-stacks-draft', 'With ?tables=1&stacks=1 at 1440x790 and 1728x1117, on tables at 1/2, 5/10, 25/50 and 100/200 driven through stacks from 10 bb to 1000 bb: every seat of every far table has one stack glyph inside its seat box (so off its neighbours) that overlaps neither its logo nor its hole cards; its chips are the fewest for the stack in dollars (denominations $25,000 down to $1, $500 and $25,000 among them; a 1000 bb stack at 100/200, $200,000, is 8 chips of $25,000, not capped), each chip the Lodge\'s chip of its value as lib/chips.ts\'s one table has it (its side band the base with segments of the pattern colour on it, each chip turned from the one under it; the top chip\'s face the base with ARMS arms in the pattern colour and the black inlay disc, each that table\'s hex; $1,000, $5,000 and $25,000 drawn wider than the rest, by their diameters), one column per denomination, highest on the left, none over the cap (a stack over what the cap holds draws as that, capped); at each table a bigger stack never draws a smaller value than a smaller one; a black chip\'s outline is light (an edge on anything dark); a busted seat (0) draws an outline; the bets\' chips follow the same rule, monotonic by value, off every seat, every other bet, the pot and the board; no number is drawn in a glyph; the same with ?shells=16&layout=c (logos grown farther, shells\' stacks capped); without the switch (and with ?stacks=2 or 3) no glyph is drawn, and the page\'s own table (zoomed in) draws none', async () => {
  // The Lodge's chips, read from lib/chips.ts's one table: the glyph draws each value in exactly these.
  const CHIPS_SRC = readSrc('lib/chips.ts');
  const LODGE = Object.fromEntries([...CHIPS_SRC.matchAll(/\{ value: (\d+), base: '(#[0-9a-f]{6})', pattern: '(#[0-9a-f]{6})', diameter: (\d+)/g)]
    .map(m => [+m[1], { base: m[2], pattern: m[3], diameter: +m[4] }]));
  const INLAY = CHIPS_SRC.match(/export const INLAY = '(#[0-9a-f]{6})'/)?.[1], ARMS = +CHIPS_SRC.match(/export const ARMS = (\d+)/)?.[1];
  const DEN = Object.keys(LODGE).map(Number).sort((a, b) => b - a), MAX = STACK_CAP * DEN[0] + DEN[0] - 1;
  const bad = [], seen = [];
  if (DEN.join() !== '25000,5000,1000,500,100,25,5,1') bad.push(`lib/chips.ts's table has ${DEN.join(', ') || 'no chips'}, not $25,000, $5,000, $1,000, $500, $100, $25, $5 and $1`);
  if (!INLAY || !(ARMS > 0)) bad.push('lib/chips.ts has no INLAY or ARMS');
  let eight = 0;
  const want = a => { let l = Math.min(Math.max(0, a), MAX); return DEN.map(d => { const n = Math.floor(l / d); l -= n * d; return [d, n]; }).filter(x => x[1] > 0); };
  const hex = c => (c ?? '').toLowerCase();
  for (const [v, w, h] of [[1, 1440, 790], [1, 1728, 1117], [0, 1440, 790], [2, 1440, 790], [3, 1440, 790]]) {
    const tag = `stacks=${v || 'off'} ${w}x${h}`, p = await scriptedTable(w, h, false, `tables=1${v ? `&stacks=${v}` : ''}`);
    try {
      await p.waitForFunction(() => document.querySelectorAll('[data-overview-cell]').length >= 2 && [...document.querySelectorAll('[data-overview-cell] [data-felt-cards]')].every(e => e.querySelectorAll('[role=img]').length <= 5), { timeout: 150000, polling: 500 }).catch(() => {});
      const stakes = await p.evaluate(() => Object.values(window.__stream.by).map(l => `${l.stakes?.smallBlind}/${l.stakes?.bigBlind}`).sort());
      if (v === 1 && w === 1440) for (const s of ['1/2', '5/10', '25/50', '100/200']) if (!stakes.includes(s)) bad.push(`${tag}: no table at ${s} (the engine's tables: ${stakes.join(', ')})`);
      const byTable = {}, betsBy = {}, widths = {};
      for (const [ri, round] of STACK_ROUNDS.entries()) {
        if (v !== 1 && ri) break;
        await p.evaluate(BBS => {
          const s = window.__stream; s.scripted = true;
          s.keys().forEach((key, ti) => {
            const l = s.by[key], bb = l.stakes?.bigBlind ?? 10, at = x => (x < 0 ? -x * bb - 1 : x * bb);
            const payload = { ...l, street: 'flop', communityCards: ['Kh', '7d', '2c'], pot: 30 * bb, winners: undefined, nextHandInMs: undefined,
              players: l.players.map((q, i) => ({ ...q, status: 'active', stack: at(BBS[(i + ti * 2) % BBS.length]), currentBet: [1, 5, 20, 100][i] !== undefined ? [1, 5, 20, 100][i] * bb - (i === 2 ? 1 : 0) : 0, acted: false })) };
            s.by[key] = payload; s.feed({ table: key, type: 'game_state', payload });
          });
        }, round);
        await sleep(1200);
        const r = await p.evaluate(() => {
          const R = e => { const b = e.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom]; };
          const hit = (a, b) => a[0] < b[2] - 0.5 && b[0] < a[2] - 0.5 && a[1] < b[3] - 0.5 && b[1] < a[3] - 0.5;
          const vis = e => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden';
          // Each column, left to right as drawn.
          const chipsOf = g => [...g.querySelectorAll('[data-col]')].sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left).map(c => {
            const chips = [...c.querySelectorAll('[data-chip]')], top = chips.at(-1), fills = (e, s) => [...e.querySelectorAll(s)].filter(vis).map(f => f.getAttribute('fill'));
            return { d: +c.dataset.denom, n: chips.length, x: c.getBoundingClientRect().left,
              faces: chips.map(ch => ch.querySelector('[data-face]')?.getAttribute('fill')), rims: chips.map(ch => ch.querySelector('[data-face]')?.getAttribute('stroke')),
              bands: chips.map(ch => ch.querySelector('[data-band]')?.getAttribute('fill')), side: chips.map(ch => fills(ch, '[data-side-band]')), turns: chips.map(ch => ch.dataset.turn),
              arms: top ? fills(top, '[data-face-arm]') : [], inlay: top ? fills(top, '[data-inlay]') : [],
              faceW: top?.querySelector('[data-face]')?.getBBox().width ?? 0 };
          });
          const seats = [], bets = [], allSeats = [...document.querySelectorAll('[data-overview-cell] [data-desk-seat]')].map(R);
          for (const cell of document.querySelectorAll('[data-overview-cell]')) {
            const key = cell.dataset.overviewCell, l = window.__stream.by[key];
            for (const seat of cell.querySelectorAll('[data-desk-seat]')) {
              const gs = [...seat.querySelectorAll('[data-stack-glyph]')], s = R(seat), why = [], g = gs[0];
              const logo = seat.querySelector('[data-lod-logo]'), hole = [...seat.querySelectorAll('[data-hole] [role=img]')].filter(vis);
              if (g) {
                const parts = [...g.querySelectorAll('svg *')].filter(vis).map(R).filter(b => b[2] > b[0] && b[3] > b[1]);
                if (parts.some(b => b[0] < s[0] - 0.5 || b[1] < s[1] - 0.5 || b[2] > s[2] + 0.5 || b[3] > s[3] + 0.5)) why.push('outside its seat box');
                if (logo && parts.some(b => hit(b, R(logo)))) why.push('over the logo');
                if (hole.some(c => parts.some(b => hit(b, R(c))))) why.push('over a hole card');
                if (/\d/.test(g.textContent)) why.push(`a number drawn (${g.textContent})`);
              }
              const idx = +seat.closest('[data-seat]').dataset.seat;
              seats.push({ table: key, bb: l.stakes.bigBlind, stack: l.players[idx].stack, n: gs.length, cols: g ? chipsOf(g) : [], capped: !!g?.querySelector('[data-glyph-cap]'), empty: !!g?.querySelector('[data-glyph-empty]'), why });
            }
            const pot = [...cell.querySelectorAll('[data-felt] [data-lod-pot]')].filter(vis).map(R), board = [...cell.querySelectorAll('[data-felt-cards] [role=img]')].filter(vis).map(R);
            const farBets = [...cell.querySelectorAll('[data-bet] [data-far-chips]')];
            const partsOf = b => [...b.querySelectorAll('svg *')].filter(vis).map(R).filter(x => x[2] > x[0] && x[3] > x[1]);
            for (const b of farBets) {
              const parts = partsOf(b), others = farBets.filter(o => o !== b).flatMap(partsOf);
              const over = [allSeats.some(s => parts.some(x => hit(x, s))) && 'a seat', parts.some(x => others.some(o => hit(x, o))) && 'another bet', parts.some(x => pot.some(o => hit(x, o))) && 'the pot', parts.some(x => board.some(o => hit(x, o))) && 'the board'].filter(Boolean);
              bets.push({ table: key, amount: +b.dataset.farChips, cols: chipsOf(b), over, number: /\d/.test(b.textContent) });
            }
          }
          return { seats, bets };
        });
        if (!v) { const any = await p.evaluate(() => document.querySelectorAll('[data-stack-glyph], [data-far-chips]').length); if (any) bad.push(`${tag}: ${any} glyphs drawn`); else seen.push(`${tag}: no glyph`); break; }
        if (v !== 1) { if (r.seats.some(s => s.n) || r.bets.length) bad.push(`${tag}: glyphs drawn (stacks=${v} is no switch now)`); else seen.push(`${tag}: no glyph`); break; }
        if (r.seats.length < 18) bad.push(`${tag}: only ${r.seats.length} seats`);
        const rule = (what, amount, cols, capped) => {
          const got = cols.map(c => [c.d, c.n]), exp = want(amount);
          if (JSON.stringify(got) !== JSON.stringify(exp)) bad.push(`${tag} ${what} $${amount}: chips ${got.map(x => x.join('x')).join(' ') || 'none'}, want ${exp.map(x => x.join('x')).join(' ')}`);
          for (const c of cols) {
            const L = LODGE[c.d];
            if (c.n > STACK_CAP) bad.push(`${tag} ${what} $${amount}: a column of ${c.n}`);
            if (!L) { bad.push(`${tag} ${what}: a $${c.d} column, no such chip in lib/chips.ts`); continue; }
            for (const f of c.faces) if (hex(f) !== L.base) bad.push(`${tag} ${what}: a $${c.d} chip's base ${f}, the table's ${L.base}`);
            for (const f of c.bands) if (hex(f) !== L.base) bad.push(`${tag} ${what}: a $${c.d} chip's side band ${f}, the table's base ${L.base}`);
            const side = c.side.flat();
            if (c.side.some(x => !x.length)) bad.push(`${tag} ${what}: a $${c.d} chip with no pattern band on its side`);
            if (side.some(f => hex(f) !== L.pattern)) bad.push(`${tag} ${what}: a $${c.d} side band ${side.find(f => hex(f) !== L.pattern)}, the table's pattern ${L.pattern}`);
            if (c.turns.some((t, i) => i && t === c.turns[i - 1])) bad.push(`${tag} ${what}: a $${c.d} chip turned as the one under it`);
            if (c.arms.length !== ARMS || c.arms.some(f => hex(f) !== L.pattern)) bad.push(`${tag} ${what}: the $${c.d} top chip's face shows ${c.arms.length} arms (${[...new Set(c.arms)].join(', ')}), the table's ${ARMS} in ${L.pattern}`);
            if (c.inlay.length !== 1 || hex(c.inlay[0]) !== INLAY) bad.push(`${tag} ${what}: the $${c.d} top chip's inlay ${c.inlay.join(', ') || 'missing'}, the table's ${INLAY}`);
            if (c.d === 100) for (const s of c.rims) { const [r, g, b] = [1, 3, 5].map(i => parseInt(s.slice(i, i + 2), 16)); if (Math.max(r, g, b) < 120) bad.push(`${tag} ${what}: a black chip's outline ${s} is dark`); }
            // Drawn to the table's diameters: $1,000 and $5,000 wider than the rest by 43 to 39 (to 3%).
            (widths[c.d] ??= []).push(c.faceW);
          }
          if (capped !== amount > MAX) bad.push(`${tag} ${what} $${amount}: ${capped ? 'capped' : 'not capped'}`);
        };
        for (const s of r.seats) {
          if (s.n !== 1) { bad.push(`${tag} ${s.table}: a seat with ${s.n} glyphs`); continue; }
          for (const y of s.why) bad.push(`${tag} ${s.table} $${s.stack}: the glyph ${y}`);
          if (s.stack === 0 && !s.empty) bad.push(`${tag} ${s.table}: a busted seat draws no outline`);
          rule(`${s.table} seat`, s.stack, s.cols, s.capped);
          if (s.stack === 200000 && s.bb === 200) { if (s.cols.length === 1 && s.cols[0].d === 25000 && s.cols[0].n === 8 && !s.capped) eight++; else bad.push(`${tag} ${s.table}: $200,000 at 100/200 draws ${s.cols.map(c => `${c.n}x${c.d}`).join(' ')}${s.capped ? ', capped' : ''}, not 8x25000`); }
          (byTable[s.table] ??= []).push({ stack: s.stack, value: s.cols.reduce((a, c) => a + c.d * c.n, 0), bbs: s.stack / s.bb });
        }
        for (const b of r.bets) {
          rule(`${b.table} bet`, b.amount, b.cols, false);
          for (const o of b.over) bad.push(`${tag} ${b.table}: a $${b.amount} bet's chips over ${o}`);
          if (b.number) bad.push(`${tag} ${b.table}: a number drawn in a bet's chips`);
          (betsBy[b.table] ??= []).push({ stack: b.amount, value: b.cols.reduce((a, c) => a + c.d * c.n, 0) });
        }
        if (r.bets.length < 8) bad.push(`${tag}: only ${r.bets.length} bets drawn far`);
      }
      if (v !== 1) continue;
      const wOf = d => widths[d]?.length ? Math.min(...widths[d]) : null, wMax = d => widths[d]?.length ? Math.max(...widths[d]) : null;
      if (!eight) bad.push(`${tag}: no 1000 bb stack at 100/200 ($200,000) drawn`);
      for (const big of [25000, 5000, 1000]) for (const d of DEN.filter(x => LODGE[x].diameter < LODGE[big].diameter)) {
        if (wOf(big) === null || wOf(d) === null) { bad.push(`${tag}: no $${wOf(big) === null ? big : d} chip drawn to compare`); continue; }
        const ratio = wOf(big) / wMax(d), exp = LODGE[big].diameter / LODGE[d].diameter;
        if (!(ratio > 1) || Math.abs(ratio / exp - 1) > 0.03) bad.push(`${tag}: a $${big} chip ${wOf(big).toFixed(2)} wide, a $${d} ${wMax(d).toFixed(2)} (x${ratio.toFixed(3)}, want x${exp.toFixed(3)})`);
      }
      seen.push(`${tag}: $200,000 at 100/200 drawn as 8x25000 ${eight} times; face widths ${DEN.map(d => `$${d} ${wOf(d)?.toFixed(2)}`).join(', ')}`);
      // Monotonic by value, at each table: sorted by the stack, the value drawn never falls.
      for (const [k, xs] of [...Object.entries(byTable), ...Object.entries(betsBy).map(([k, x]) => [`${k} bets`, x])]) {
        const by = [...xs].sort((a, b) => a.stack - b.stack);
        for (let i = 1; i < by.length; i++) if (by[i].value < by[i - 1].value) bad.push(`${tag} ${k}: $${by[i].stack} draws $${by[i].value}, under $${by[i - 1].stack}'s $${by[i - 1].value}`);
      }
      // A real stack change from the stream eases (the chips added drop in); the draws above did not animate.
      const still0 = await p.evaluate(() => [...document.querySelectorAll('[data-stack-glyph], [data-stack-glyph] *')].some(e => e.getAnimations().length));
      if (still0) bad.push(`${tag}: a glyph animating with no stack change`);
      const eased = await p.evaluate(() => new Promise(res => {
        const s = window.__stream, key = s.keys()[0], l = s.by[key], bb = l.stakes?.bigBlind ?? 10;
        const payload = { ...l, players: l.players.map((q, i) => (i === 0 ? { ...q, stack: q.stack + 777 * bb } : q)) };
        s.by[key] = payload; s.feed({ table: key, type: 'game_state', payload });
        // The first frame the glyph draws the new stack (a busy dev build can take more than the 220 ms ease to commit,
        // so counting frames from the feed could miss it): its chips are easing in then.
        let f = 0;
        const tick = () => {
          const g = document.querySelector(`[data-overview-cell="${key}"] [data-seat="0"] [data-stack-glyph]`);
          if (g?.querySelector(`[data-value="${payload.players[0].stack}"]`)) return res([...g.querySelectorAll('*')].some(e => e.getAnimations().length));
          if (++f > 120) return res(false);
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }));
      if (!eased) bad.push(`${tag}: a stack change from the stream did not ease`);
      seen.push(`${tag}: ${Object.entries(byTable).map(([k, xs]) => `${k} ${xs.length} stacks $${Math.min(...xs.map(x => x.stack))}-$${Math.max(...xs.map(x => x.stack))}`).join(', ')}`);
      // Zoomed in, the page's own table draws no glyph.
      const key = Object.keys(byTable)[0];
      await clickCenter(p, `[data-overview-cell="${key}"] [data-small-table]`); await sleep(1200); await stageStill(p);
      const st = await p.evaluate(() => document.querySelectorAll('.stage-zoom [data-stack-glyph], .stage-zoom [data-far-chips]').length);
      if (st) bad.push(`${tag}: ${st} glyphs on the page's own table`);
    } finally { await p.close(); }
  }
  // With the shells (their stacks up to twice their depth, so capped columns at 100/200) and layout c, where a seat's
  // logo grows farther (the least room under it): every seat's glyph still in its box, off its logo and cards.
  for (const [w, h] of [[1440, 790], [1728, 1117]]) {
    const tag = `stacks=1 shells=16 c ${w}x${h}`, p = await newPage();
    try {
      await p.setViewport({ width: w, height: h });
      await p.goto(`${BASE}/?tables=1&stacks=1&shells=16&layout=c`, { waitUntil: 'domcontentloaded', timeout: 120000 });
      await p.waitForFunction(() => document.querySelectorAll('[data-overview-cell] [data-stack-glyph]').length > 8, { timeout: 120000 });
      await sleep(1500);
      const r = await p.evaluate(() => {
        const R = e => { const b = e.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom]; };
        const hit = (a, b) => a[0] < b[2] - 0.5 && b[0] < a[2] - 0.5 && a[1] < b[3] - 0.5 && b[1] < a[3] - 0.5;
        const vis = e => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden';
        const out = [], seats = [...document.querySelectorAll('[data-overview-cell] [data-desk-seat], [data-overview-shell] [data-desk-seat]')];
        let farther = 0, capped = 0;
        for (const seat of seats) {
          const g = seat.querySelector('[data-stack-glyph]'), s = R(seat), logo = seat.querySelector('[data-lod-logo]'), hole = [...seat.querySelectorAll('[data-hole] [role=img]')].filter(vis);
          if (seat.closest('[data-lod-farther]')) farther++;
          if (!g) { out.push('a seat with no glyph'); continue; }
          if (g.querySelector('[data-glyph-cap]')) capped++;
          const parts = [...g.querySelectorAll('svg *')].filter(vis).map(R).filter(b => b[2] > b[0] && b[3] > b[1]);
          if (parts.some(b => b[0] < s[0] - 0.5 || b[1] < s[1] - 0.5 || b[2] > s[2] + 0.5 || b[3] > s[3] + 0.5)) out.push('a glyph outside its seat box');
          if (logo && parts.some(b => hit(b, R(logo)))) out.push('a glyph over its logo');
          if (hole.some(c => parts.some(b => hit(b, R(c))))) out.push('a glyph over a hole card');
        }
        return { n: seats.length, farther, capped, out };
      });
      for (const y of new Set(r.out)) bad.push(`${tag}: ${y} (${r.out.filter(x => x === y).length})`);
      if (r.n < 16 * 9) bad.push(`${tag}: only ${r.n} seats`);
      seen.push(`${tag}: ${r.n} seats, ${r.farther} seen farther, ${r.capped} capped`);
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.slice(0, 30).join(' | ') + (bad.length > 30 ? ` (+${bad.length - 30})` : '') : seen.join('; ') };
}));
// Owner, round 6: "explore views where we have 10 tables going on ... they can just be mock tables ... just shells";
// round 7: no featured table, a wall of equal tables; a (the grid) or c (the grid, tables under READABLE_W drawn
// farther), chosen by the room unless &layout says; the shells are the supported tables in their order (lib/tableSet).
// Also measured for the report: each table's width, the logo's and the hole card's drawn size, the space left.
const SHELL_MEASURE = () => {
  const vis = e => { if (!e.getClientRects().length) return false; for (let x = e; x; x = x.parentElement) { const c = getComputedStyle(x); if (c.visibility === 'hidden' || c.display === 'none' || +c.opacity < 0.05) return false; } return true; };
  const items = [...document.querySelectorAll('[data-overview-cell], [data-overview-shell]')];
  const R = e => { const b = e.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom]; };
  const ov = document.querySelector('[data-overview]');
  const per = items.map(e => {
    const t = e.querySelector('[data-small-table]'), label = e.querySelector('[data-cell-label]');
    const logos = [...e.querySelectorAll('[data-lod-logo]')].filter(vis).map(x => x.getBoundingClientRect().width);
    const holes = [...e.querySelectorAll('[data-hole] [role=img]')].filter(vis).map(x => x.getBoundingClientRect().width);
    const board = [...e.querySelectorAll('[data-felt-cards] [role=img]')].filter(vis).map(x => x.getBoundingClientRect().width);
    const m = label.textContent.match(/^(\d+)\/(\d+) · (\d+) bb/);
    return { key: e.dataset.overviewCell ?? e.dataset.overviewShell, labelKey: m ? `${m[1]}-${m[2]}-${m[3]}bb` : label.textContent, shell: e.matches('[data-overview-shell]'), box: R(e), tw: t.getBoundingClientRect().width,
      logo: Math.min(...logos), hole: holes.length ? Math.min(...holes) : null, board: board.length ? Math.min(...board) : null,
      tag: !!e.querySelector('[data-mock-tag]') && vis(e.querySelector('[data-mock-tag]')), link: e.tagName === 'A', farther: !!e.querySelector('[data-lod-farther]'),
      cursor: getComputedStyle(t).cursor, oneLine: label.getBoundingClientRect().height <= 21 && label.scrollWidth <= label.clientWidth + 1 };
  });
  const box = ov.getBoundingClientRect(), used = per.reduce((a, x) => a + (x.box[2] - x.box[0]) * (x.box[3] - x.box[1]), 0);
  const de = document.documentElement;
  return { per, empty: 1 - used / (box.width * box.height), hscroll: de.scrollWidth > de.clientWidth + 0.5, live: per.filter(x => !x.shell).map(x => x.key),
    layout: ov.dataset.overviewLayout ?? null, auto: ov.hasAttribute('data-overview-auto'), featured: document.querySelectorAll('[data-overview-featured]').length };
};
const SUPPORTED_ORDER = [100, 200, 500, 1000].flatMap(d => [[1, 2], [5, 10], [25, 50], [100, 200]].map(([s, b]) => `${s}-${b}-${d}bb`));
const READABLE = +readSrc('components/TablesOverview.tsx').match(/export const READABLE_W = (\d+)/)?.[1];
group(() => check('tables-shells-draft', 'With ?tables=1&shells=10 and 16, with no &layout and with &layout=a and c, at 1280x720, 1440x790, 1440x900 and 1728x1117: exactly N tables drawn, all the same width (a wall, no featured table), none overlapping, each label one line; the shells the first supported tables (1/2, 5/10, 25/50, 100/200 at 100 bb, then at 200, 500, 1000 bb) the live ones leave out (drawn by stakes, then depth: tables-order), none a live table\'s key and no key twice; no &layout picks a while every table is at least READABLE_W across, else c; &layout=a and c force theirs; with c (only) a table under READABLE_W is drawn farther; every shell carries a visible "mock" tag, is no link, has the default cursor, and a click on it leaves the URL as it was; the live tables are links, still live (their state changes), and a click on one opens it (?t=KEY); no horizontal scroll', async () => {
  const bad = [], seen = [];
  if (!(READABLE > 0)) bad.push('no READABLE_W in TablesOverview.tsx');
  for (const n of [10, 16]) for (const layout of ['', 'a', 'c']) for (const [w, h] of OVERVIEW_SIZES) {
    const tag = `${n} ${layout || 'auto'} ${w}x${h}`, p = await newPage();
    try {
      await p.setViewport({ width: w, height: h });
      await p.goto(`${BASE}/?tables=1&shells=${n}${layout ? `&layout=${layout}` : ''}`, { waitUntil: 'domcontentloaded', timeout: 120000 });
      await p.waitForFunction(() => document.querySelectorAll('[data-overview-cell] [data-seat] [data-hole]').length > 8, { timeout: 120000 });
      await sleep(1500);
      const m = await p.evaluate(SHELL_MEASURE);
      const hit = (a, b) => a[0] < b[2] - 0.5 && b[0] < a[2] - 0.5 && a[1] < b[3] - 0.5 && b[1] < a[3] - 0.5;
      if (m.per.length !== n) bad.push(`${tag}: ${m.per.length} tables drawn, not ${n}`);
      if (m.featured) bad.push(`${tag}: a featured table`);
      const tws = m.per.map(x => x.tw);
      if (Math.max(...tws) - Math.min(...tws) > 0.5) bad.push(`${tag}: tables ${Math.min(...tws).toFixed(1)} to ${Math.max(...tws).toFixed(1)}px across, not one size`);
      // Owner, round 11: which shells is the priority order; the order drawn is stakes, then depth, live and shells
      // together (tables-order judges it).
      const shells = m.per.filter(x => x.shell).map(x => x.key), wantShells = SUPPORTED_ORDER.filter(k => !m.live.includes(k)).slice(0, n - m.live.length);
      if (JSON.stringify([...shells].sort()) !== JSON.stringify([...wantShells].sort())) bad.push(`${tag}: shells ${shells.join(',')}, want ${wantShells.join(',')}`);
      for (const x of m.per) if (x.shell && x.labelKey !== x.key) bad.push(`${tag}: shell ${x.key} labelled ${x.labelKey}`);
      const keys = m.per.map(x => x.key);
      if (new Set(keys).size !== keys.length) bad.push(`${tag}: a key twice (${keys.join(',')})`);
      for (let i = 0; i < m.per.length; i++) for (let j = i + 1; j < m.per.length; j++) if (hit(m.per[i].box, m.per[j].box)) bad.push(`${tag}: ${m.per[i].key} and ${m.per[j].key} overlap`);
      for (const x of m.per) {
        if (x.box[0] < -0.5 || x.box[2] > w + 0.5 || x.box[1] < -0.5 || x.box[3] > h + 0.5) bad.push(`${tag}: ${x.key} runs out of the window`);
        if (!x.oneLine) bad.push(`${tag}: ${x.key}'s label is not one line`);
        if (x.shell && (!x.tag || x.link || x.cursor !== 'default' && x.cursor !== 'auto')) bad.push(`${tag}: shell ${x.key} ${!x.tag ? 'has no mock tag' : x.link ? 'is a link' : `has cursor ${x.cursor}`}`);
        if (!x.shell && !x.link) bad.push(`${tag}: live ${x.key} is no link`);
      }
      if (m.hscroll) bad.push(`${tag}: horizontal scroll`);
      // The layout: forced, or a while every table is READABLE_W or more across, else c.
      const wantLayout = layout || (Math.min(...tws) >= READABLE ? 'a' : 'c');
      if (m.layout !== wantLayout || m.auto !== !layout) bad.push(`${tag}: layout ${m.layout}${m.auto ? ' (auto)' : ''}, want ${wantLayout}${layout ? '' : ' (auto)'}`);
      const wrongLevel = m.per.filter(x => x.farther !== (wantLayout === 'c' && x.tw < READABLE));
      if (wrongLevel.length) bad.push(`${tag}: ${wrongLevel.length} tables at the wrong level of detail (${wrongLevel.map(x => `${x.key} ${x.tw.toFixed(0)}px ${x.farther ? 'farther' : 'far'}`).slice(0, 3).join(', ')})`);
      if (n === 10) {
        // A click on a shell: nothing.
        const shell = m.per.find(x => x.shell), url0 = p.url();
        if (shell) { await clickCenter(p, `[data-overview-shell="${shell.key}"] [data-cell-table]`); await sleep(500); if (p.url() !== url0) bad.push(`${tag}: a click on shell ${shell.key} changed the URL to ${p.url()}`); }
        // Live: the live tables' state changes within a few seconds (the stream plays on).
        const snap = () => p.evaluate(() => [...document.querySelectorAll('[data-overview-cell]')].map(e => e.querySelector('[data-desk-table]').innerHTML.length + ':' + e.textContent).join('|'));
        const s0 = await snap(); let moved = false;
        for (let i = 0; i < 20 && !moved; i++) { await sleep(500); moved = (await snap()) !== s0; }
        if (!moved) bad.push(`${tag}: the live tables did not change in 10 s`);
        await clickCenter(p, `[data-overview-cell="${m.live[0]}"] [data-cell-table]`); await sleep(900);
        if (new URL(p.url()).searchParams.get('t') !== m.live[0]) bad.push(`${tag}: a click on live ${m.live[0]} did not open it (${p.url()})`);
      }
      const f = v => (v === null || !isFinite(v) ? '-' : v.toFixed(1));
      seen.push(`${tag}: ${m.layout}, tables ${f(Math.min(...tws))}px, logo ${f(Math.min(...m.per.map(x => x.logo)))}px, hole ${f(Math.min(...m.per.map(x => x.hole ?? Infinity)))}px, board ${f(Math.min(...m.per.map(x => x.board ?? Infinity)))}px, empty ${(m.empty * 100).toFixed(0)}%`);
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.slice(0, 30).join(' | ') + (bad.length > 30 ? ` (+${bad.length - 30})` : '') : seen.join('; ') };
}));
// Owner, round 5: "for the 50/100 100bb game (in the four-table overview) the pot is behind the cards". Seen from far
// away (PokerTable's lod) the board grows x1.4 from its centre (LOD.board), and it reached over the pot's box. Each small
// table of the overview is read every 200 ms until every table has shown every street (preflop, flop, turn, river): its
// pot box, its board cards and its bets' chip stacks, as drawn.
const POT_CLEAR = () => {
  const vis = e => { if (!e.getClientRects().length) return false; let o = 1; for (let x = e; x; x = x.parentElement) { const c = getComputedStyle(x); o *= +c.opacity; if (c.visibility === 'hidden' || c.display === 'none') return false; } return o > 0.05; };
  const R = e => { const b = e.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom]; };
  return [...document.querySelectorAll('[data-overview-cell]')].map(a => {
    const f = a.querySelector('[data-felt]');
    // The pot: its box (POT and the amount), and the chips already collected drawn under it (its chip stack), which is
    // what the grown board covered; or the winner's box in its place.
    const pot = [...f.querySelectorAll('[data-lod-pot], [data-pot][data-lod-text], [data-pot]:not([data-lod-text]) > :first-child')].filter(vis).map(R);
    const board = [...f.querySelectorAll('[data-felt-cards] [role=img]')].filter(vis).map(R);
    const chips = [...f.querySelectorAll('[data-bet] > :first-child')].filter(vis).map(R);
    return { key: a.dataset.overviewCell, n: board.length, pot, board, chips, potHidden: a.querySelector('[data-desk-table]')?.dataset.lodPot === 'hide' };
  });
};
group(() => check('tables-pot-clear', 'With ?tables=1 at 1280x720, 1440x790, 1440x900, 1728x1117 and 2000x1270 (the owner\'s), every table of the overview on every street (preflop, flop, turn, river; each table driven through them, a bet out at every seat, the pot large): its pot (the POT box and the collected chips\' stack under it) and each board card are at least 2px apart, and neither covers a bet\'s chip stack', async () => {
  const bad = [], seen = [];
  for (const [w, h] of [...OVERVIEW_SIZES, [2000, 1270]]) {
    const size = `${w}x${h}`, p = await scriptedTable(w, h, false, 'tables=1');
    try {
      const hit = (a, b, gap = 0) => a[0] < b[2] + gap && b[0] < a[2] + gap && a[1] < b[3] + gap && b[1] < a[3] + gap;
      // After a session's start every table draws for the button (a card per seat on the felt): driven once that is over.
      await p.waitForFunction(() => [...document.querySelectorAll('[data-overview-cell] [data-felt-cards]')].every(e => e.querySelectorAll('[role=img]').length <= 5), { timeout: 150000, polling: 500 }).catch(() => {});
      const keys = await p.evaluate(() => window.__stream.keys());
      for (const [street, n] of [['preflop', 0], ['flop', 3], ['turn', 4], ['river', 5]]) {
        // Every table on this street at once, each seat with a bet in front of it and the pot in six figures.
        await p.evaluate((street, n) => {
          const s = window.__stream, board = ['Kh', '7d', '2c', 'Qs', '9h'].slice(0, n);
          s.scripted = true;
          for (const key of s.keys()) {
            const l = s.by[key], bb = l.stakes?.bigBlind ?? 10;
            const payload = { ...l, street, communityCards: board, pot: 1234 * bb, currentBet: 12 * bb, winners: undefined, nextHandInMs: undefined,
              players: l.players.map((q, i) => ({ ...q, status: 'active', currentBet: (i + 1) * bb, acted: false })) };
            s.by[key] = payload;
            s.feed({ table: key, type: 'game_state', payload });
          }
        }, street, n);
        await sleep(900); // the cards' rise and the pot's roll settle
        const ts = await p.evaluate(POT_CLEAR);
        if (ts.length < 2) bad.push(`${size} ${street}: only ${ts.length} overview tables drawn`);
        for (const t of ts) {
          const why = [];
          if (t.n !== n) why.push(`${t.n} board cards drawn, not ${n}`);
          for (const pb of t.pot) { if (t.board.some(c => hit(pb, c, 2))) why.push('the pot box and a board card'); if (t.chips.some(c => hit(pb, c))) why.push('the pot box and a chip stack'); }
          if (t.board.some(c => t.chips.some(k => hit(c, k)))) why.push('a board card and a chip stack');
          if (!t.pot.length && !t.potHidden) why.push('no pot box drawn'); // (hidden by design where its text would be under 11px: data-lod-pot=hide)
          const gap = Math.min(...t.pot.flatMap(pb => t.board.map(c => Math.max(c[1] - pb[3], pb[1] - c[3], c[0] - pb[2], pb[0] - c[2]))));
          for (const y of why) bad.push(`${size} ${t.key} ${street}: ${y}${y.startsWith('the pot box and a board') ? ` (gap ${gap.toFixed(1)}px)` : ''}`);
          if (!why.length && n && t.pot.length) seen.push(`${size} ${t.key} ${street}: gap ${gap.toFixed(1)}px`);
        }
      }
      if (keys.length < 2) bad.push(`${size}: only ${keys.length} tables`);
    } finally { await p.close(); }
  }
  const gaps = seen.map(x => +x.match(/gap (-?[\d.]+)px/)[1]);
  if (!gaps.length) bad.push('no pot drawn beside a board at any size: nothing judged');
  return { pass: !bad.length, detail: bad.length ? bad.slice(0, 24).join(' | ') : `every table, every street at ${OVERVIEW_SIZES.length + 1} sizes: the pot box, where drawn (${seen.length} table-streets), at least ${Math.min(...gaps).toFixed(1)}px from the board` };
}));
// The sticky bar's pot is a table amount too, so it follows the same switch: in big blinds it reads as the felt's pot does,
// back in chips it reads in chips, and only its text changes (same height and place; its width moves by the text's alone).
// Read as a screen reader hears it (NumberFlow's accessible name), once its roll has settled. Bets out are scripted (pot 50).
group(() => check('sticky-pot-bb', 'The sticky bar\'s pot follows the Chips/BB switch: in BB it reads in big blinds, the same as the felt\'s pot; back in Chips it reads in chips; its box changes size by no more than its text', async () => {
  const p = await scriptedTable(1440, 900);
  try {
    await p.evaluate(() => window.__stream.bets());
    await goto(p, 'stats');
    await p.waitForFunction(() => { const bar = [...document.querySelectorAll('div.fixed')].find(d => d.textContent.includes('Back to table')); return bar && Math.abs(bar.getBoundingClientRect().top) < 0.5; }, { timeout: 10000, polling: 100 }).catch(() => {});
    // The switch as table-bb-toggle drives it, then the bar's pot: what it says, its box, its text's box, the bar, the felt's pot.
    const read = async t => {
      const clicked = await p.evaluate(t => { const b = [...document.querySelectorAll('[role=group][aria-label="Amounts in"] button')].find(b => b.textContent.trim() === t); b?.click(); return !!b; }, t);
      await sleep(1200); // NumberFlow rolls for 900 ms
      const flow = (await p.evaluateHandle(() => [...document.querySelectorAll('div.fixed')].find(d => d.textContent.includes('Back to table'))?.querySelector('number-flow-react'))).asElement();
      if (!clicked || !flow) return null;
      const said = (await p.accessibility.snapshot({ root: flow }))?.name ?? '';
      return { said, ...(await flow.evaluate(f => {
        const box = e => { const r = e.getBoundingClientRect(); return { l: r.left, w: r.width, h: r.height }; };
        const felt = document.querySelector('[data-felt] [aria-label^="Pot "]');
        return { box: box(f.parentElement.parentElement), text: box(f), bar: box(f.closest('div.fixed')), felt: felt?.getAttribute('aria-label').replace(/^Pot /, ''), pot: +felt?.dataset.chips };
      })) };
    };
    const chips = await read('Chips'), big = await read('BB'), back = await read('Chips');
    if (!chips || !big || !back) return { pass: false, detail: 'no Chips/BB switch, or no pot in the sticky bar once the table scrolled away' };
    const bad = [], want = chips.pot.toLocaleString('en-US'), px = b => `${b.w.toFixed(1)}x${b.h.toFixed(1)} at ${b.l.toFixed(1)}`;
    if (chips.said !== want) bad.push(`Chips: the bar's pot reads "${chips.said}", not "${want}"`);
    if (!big.said.endsWith(' BB') || big.said !== big.felt) bad.push(`BB: the bar's pot reads "${big.said}", the felt's "${big.felt}"`);
    if (back.said !== want) bad.push(`back in Chips: the bar's pot reads "${back.said}", not "${want}"`);
    const more = (big.box.w - chips.box.w) - (big.text.w - chips.text.w);
    if (Math.abs(more) > 1 || Math.abs(big.box.h - chips.box.h) > 0.5 || Math.abs(big.box.l - chips.box.l) > 0.5 || Math.abs(big.bar.h - chips.bar.h) > 0.5)
      bad.push(`the pot's box went ${px(chips.box)} to ${px(big.box)} (bar ${chips.bar.h.toFixed(1)} to ${big.bar.h.toFixed(1)}px tall) for text ${chips.text.w.toFixed(1)} to ${big.text.w.toFixed(1)}px wide`);
    return { pass: !bad.length, detail: bad.length ? bad.join('; ') : `pot ${chips.pot}: "${chips.said}" in chips, "${big.said}" in BB (the felt's "${big.felt}"), "${back.said}" back in chips; box ${px(chips.box)} to ${px(big.box)}, by its text alone` };
  } finally { await p.close(); }
}));

// The deal and the shuffle (owner 2026-11-08: "what happened to the shuffling process and the sound effects? ... let's try
// the dealing animation, the dealing sounds, the shuffle animation, and the shuffle sounds"). Scripted (scriptStream): a
// hand ends with the next due in 4 s, and the next is dealt on time. A second page with reduced motion watches the same.
// Times are the page's (performance.now()), recorded by a MutationObserver: card and chip flights, the deck's phases.
group(async () => {
  if (!want('table-deal-motion') && !want('table-shuffle')) return;
  const run = async reduced => {
    const p = await scriptedTable(1440, 900, reduced);
    try {
      await p.evaluate(() => {
        const t = window.__t = { flights: [], deck: [], spread: 0, squared: null, early: null, done: null, landed: {} };
        // Each visible hole card: its name and whether it is drawn (its own and its wrapper's opacity).
        window.__cards = () => [...document.querySelectorAll('[data-seat] [data-hole] > *')].filter(e => e.getBoundingClientRect().width > 0)
          .map(e => ({ label: e.querySelector('[role=img]')?.getAttribute('aria-label') ?? e.getAttribute('aria-label'), on: +getComputedStyle(e).opacity * +getComputedStyle(e.firstElementChild ?? e).opacity > 0.95 }));
        // The riffle spreads the cards sideways; squared, they are back on one pile.
        const spread = d => Math.max(0, ...[...d.children].map(c => Math.abs(new DOMMatrix(getComputedStyle(c).transform).m41)));
        const sample = d => { if (!d.isConnected || d.dataset.deck !== 'riffle') return; t.spread = Math.max(t.spread, spread(d)); requestAnimationFrame(() => sample(d)); };
        new MutationObserver(muts => {
          const now = performance.now();
          for (const m of muts) {
            if (m.type === 'attributes') {
              const d = m.target;
              if (d.getBoundingClientRect().width > 0) { t.deck.push({ phase: d.dataset.deck, t: now }); setTimeout(() => { t.squared = spread(d); }, 100); }
              continue;
            }
            for (const n of m.addedNodes) {
              if (!(n instanceof Element)) continue;
              if (n.dataset.flight) t.flights.push({ kind: n.dataset.flight, t: now });
              // The cards shown 0.1 s into the deal (the first lands at 0.28 s) and 3.3 s into it (the last of 18 lands at
              // 2.66 s); in between, each frame, when each card first shows (its landing, for the deal's pace).
              if (n.dataset.flight === 'card' && !t.early) {
                t.early = []; setTimeout(() => { t.early = window.__cards(); }, 100); setTimeout(() => { t.done = window.__cards(); }, 3300);
                const watch = () => { const at = performance.now(); for (const c of window.__cards()) if (c.on && !(c.label in t.landed)) t.landed[c.label] = at; if (!t.done) requestAnimationFrame(watch); };
                requestAnimationFrame(watch);
              }
              const d = n.matches('[data-deck]') ? n : n.querySelector('[data-deck]');
              if (d && d.getBoundingClientRect().width > 0) { t.deck.push({ phase: d.dataset.deck, t: now }); sample(d); }
            }
          }
        }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-deck'] });
      });
      const ended = await p.evaluate(() => window.__stream.end(4000));
      await sleep(4000);
      const dealt = await p.evaluate(() => window.__stream.deal());
      await sleep(600);
      const soon = await p.evaluate(() => window.__cards()); // reduced motion: all there
      await sleep(3200); // the deal's samples are in, and the deck is put away
      const t = await p.evaluate(() => ({ ...window.__t, seats: window.__stream.last.players.length, deckNow: [...document.querySelectorAll('[data-deck]')].some(d => d.getBoundingClientRect().width > 0) }));
      return { ...t, ended, dealt, soon };
    } finally { await p.close(); }
  };
  const [full, reduced] = await Promise.all([run(false), alone(() => run(true))]);
  const cards = r => r.flights.filter(f => f.kind === 'card' && f.t >= r.dealt);
  // The dealt hand's cards by name (scriptStream deals seat i the deck's cards 2i and 2i + 1), and how many of them show.
  const NAMES = { T: '10', J: 'Jack', Q: 'Queen', K: 'King', A: 'Ace' }, SUITS = { h: 'hearts', d: 'diamonds', c: 'clubs', s: 'spades' };
  const deck = [...'23456789TJQKA'].flatMap(r => [...'hdcs'].map(x => `${NAMES[r] ?? r} of ${SUITS[x]}`));
  const fresh = (r, list) => (list ?? []).filter(c => deck.indexOf(c.label) >= 0 && deck.indexOf(c.label) < 2 * r.seats);
  const showing = (r, list) => fresh(r, list).filter(c => c.on).length;
  // The pace (owner 2026-11-09: "the dealing speed is too fast, which causes the sound effects to sound like smacks"): a
  // dealer pitching cards, one landing every 0.1-0.2 s (median), the first about 0.3 s after the new hand (its flight),
  // a nine-seat deal done in 2.5-3 s.
  await check('table-deal-motion', 'A new hand is dealt on the felt: a card flies to every seat, twice, starting at once, at a dealer\'s pace (one landing every 0.1-0.2 s, the first after a flight of about 0.3 s, the whole deal about 0.15 s a card), and each seat\'s cards show as they land; with reduced motion nothing flies and the cards are there at once', async () => {
    const bad = [];
    const c = cards(full), first = c.length ? c[0].t - full.dealt : null;
    const lands = fresh(full, Object.keys(full.landed).map(label => ({ label }))).map(x => full.landed[x.label] - full.dealt).sort((a, b) => a - b);
    const gaps = lands.slice(1).map((v, i) => v - lands[i]).sort((a, b) => a - b), gap = gaps[gaps.length >> 1];
    const last = lands[lands.length - 1], n = 2 * full.seats;
    if (lands.length !== n) bad.push(`${lands.length} of ${n} landings seen`);
    else {
      if (lands[0] < 200 || lands[0] > 600) bad.push(`the first card landed ${lands[0].toFixed(0)} ms after the new hand`);
      if (!(gap >= 100 && gap <= 200)) bad.push(`a card landed every ${gap?.toFixed(0)} ms (median)`);
      if (last < (n - 1) * 0.1 * 1000 || last > (n - 1) * 0.2 * 1000 + 700) bad.push(`the last of ${n} cards landed ${last.toFixed(0)} ms after the new hand`);
    }
    if (c.length !== 2 * full.seats) bad.push(`${c.length} card flights for ${full.seats} seats`);
    if (first === null || first > 600) bad.push(`the first flight ${first === null ? 'never came' : `came ${first.toFixed(0)} ms after the new hand`}`);
    if (!full.early || showing(full, full.early) > full.seats) bad.push(`${full.early ? showing(full, full.early) : '?'} of the new cards already showing 0.1 s into the deal (they do not wait for their flights)`);
    if (showing(full, full.done) !== 2 * full.seats) bad.push(`${showing(full, full.done)} of ${2 * full.seats} new cards showing 3.3 s into the deal`);
    if (reduced.flights.length) bad.push(`reduced motion: ${reduced.flights.length} flights`);
    if (showing(reduced, reduced.soon) !== 2 * reduced.seats) bad.push(`reduced motion: ${showing(reduced, reduced.soon)} of ${2 * reduced.seats} new cards showing 0.6 s after the deal`);
    return { pass: !bad.length, detail: bad.length ? bad.join('; ') : `${c.length} cards dealt to ${full.seats} seats from ${first.toFixed(0)} ms after the new hand, ${showing(full, full.early)} showing at 0.1 s, landing from ${lands[0].toFixed(0)} ms every ${gap.toFixed(0)} ms (median) to ${last.toFixed(0)} ms, all ${showing(full, full.done)} at 3.3 s; reduced motion: no flights, all ${showing(reduced, reduced.soon)} cards at 0.6 s` };
  });
  await check('table-shuffle', 'Between hands the deck is riffled on the felt (the cards spread and come back together) and is squared before the next hand is due and before the first card is dealt from it; with reduced motion there is no deck', async () => {
    const bad = [];
    const riffle = full.deck.find(d => d.phase === 'riffle'), ready = full.deck.find(d => d.phase === 'ready'), first = cards(full)[0];
    const at = v => (v === undefined ? 'never' : `${((v - full.ended) / 1000).toFixed(2)} s`);
    if (!riffle) bad.push('no riffle');
    else if (riffle.t <= full.ended || riffle.t >= full.dealt) bad.push(`riffle at ${at(riffle.t)}, outside the pause (deal at ${at(full.dealt)})`);
    if (!ready) bad.push('never squared');
    else if (ready.t > full.dealt || (first && ready.t > first.t)) bad.push(`squared at ${at(ready.t)}, after the deal at ${at(full.dealt)}`);
    if (riffle && ready && ready.t - riffle.t < 500) bad.push(`riffle took ${(ready.t - riffle.t).toFixed(0)} ms`);
    if (full.spread < 20 || full.squared === null || full.squared > 1) bad.push(`cards spread ${full.spread.toFixed(0)}px, ${full.squared === null ? 'never squared' : `squared to ${full.squared.toFixed(1)}px`}`);
    if (full.deckNow) bad.push('the deck is still on the felt 3.8 s after the deal');
    if (reduced.deck.length) bad.push('reduced motion: a deck');
    return { pass: !bad.length, detail: bad.length ? bad.join('; ') : `hand over at 0 s: riffle ${at(riffle.t)}, cards spread ${full.spread.toFixed(0)}px, squared ${at(ready.t)}; deal due and dealt at ${at(full.dealt)}, first card ${at(first?.t)}; reduced motion: no deck` };
  });
});

// Owner, 2026-11-11: bigger hole cards; the deck the same size as the hole cards; seats 200x128 and the table 1000px.
// He picked 40x56 on desktop (2026-11-14); phones keep 28x40 under a deck of the board's size (30x42 on the phone oval). At 1440x900 and 390x844
// (scripted): the cells, the deck squared between hands against a hole card, a dealt card's last painted box against the
// card it lands on, and, painted, no hole card pixel on a seat's name, stack, badge or action text: each box is shot with
// the cards and with them hidden, and the two must be the same pixels. A hovered desktop seat shows no stats band (owner,
// 2026-11-15: "you can get rid of the stats that pop up when we hover over a given player").
group(() => check('table-card-sizes', 'Hole cards 40x56 on desktop and 28x40 on phones: the deck, the board and the dealt cards are the hole cards\' size on both, seats stay 200x128 and the table 1000px, and no hole card covers a seat\'s name, stack, badge or action text, and a hovered seat shows no stats band', async () => {
  const bad = [], seen = [];
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    {
      const p = await newPage(); await p.setViewport({ width: w, height: h });
      try {
        await scriptStream(p);
        await p.goto(`${BASE}/`, { waitUntil: 'domcontentloaded', timeout: 120000 });
        await p.waitForFunction(() => window.__stream?.last?.players?.length && document.querySelector('[data-seat]'), { timeout: 120000 });
        await sleep(1500);
        const tag = `${w}x${h}`;
        const box = s => { const e = [...document.querySelectorAll(s)].find(x => x.getBoundingClientRect().width > 0); if (!e) return null; const b = e.getBoundingClientRect(); return { l: b.left, t: b.top, w: b.width, h: b.height }; };
        const cells = await p.evaluate(() => { const c = document.querySelector('td.w-\\[200px\\]'); return [c?.offsetWidth, c?.offsetHeight, document.querySelector('table')?.offsetWidth]; });
        // The 200x128 cells and the 1000px table are the desktop layout's (phones show a grid of their own).
        // A missing grid fails (undefined - 200 compares false, which passed without a check).
        if (!phoneAt(w, h) && (cells[0] == null || cells[2] == null)) bad.push(`${tag}: no desktop seat grid (cell ${cells[0]}, table ${cells[2]})`);
        else if (!phoneAt(w, h) && (Math.abs(cells[0] - 200) > 1 || Math.abs(cells[1] - 128) > 2)) bad.push(`${tag}: seat cell ${cells[0]}x${cells[1]}`);
        if (!phoneAt(w, h) && cells[2] != null && Math.abs(cells[2] - 1000) > 1) bad.push(`${tag}: table ${cells[2]}px`);
        // Each frame, every flying card's box: the last one painted before it is removed is the box it lands at.
        await p.evaluate(() => { const last = window.__fl = new Map(); const tick = () => { for (const e of document.querySelectorAll('[data-flight=card]')) { const b = e.getBoundingClientRect(); last.set(e, { w: b.width, h: b.height, o: +getComputedStyle(e).opacity }); } requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
        await p.evaluate(() => window.__stream.end(4000));
        // A board card, read while the hand's five show and before the deck takes their place (the phone hides the board
        // while the deck shows, and the deck's own wrapper is then the first thing in [data-felt-cards]).
        await sleep(500); const board = await p.evaluate(box, '[data-felt-cards] [role=img]');
        await sleep(2800);
        const deck = await p.evaluate(box, '[data-deck]'), hole = await p.evaluate(box, '[data-seat] [data-hole] > *');
        // Every card on the table is the hole cards' size, desktop (40x56) and phones (28x40): the deck and the board too
        // (owner, 2026-11-21: "the dealer cards and the community cards need to be same size as the cards the players get").
        const unlike = c => !c || !hole || Math.abs(c.w - hole.w) > 1 || Math.abs(c.h - hole.h) > 1, wh = c => (c ? `${c.w.toFixed(1)}x${c.h.toFixed(1)}` : 'none');
        if (!hole || unlike(deck) || unlike(board)) bad.push(`${tag}: deck ${wh(deck)}, board card ${wh(board)}, hole card ${wh(hole)}`);
        await sleep(700); await p.evaluate(() => window.__stream.deal()); await sleep(3500);
        const flown = await p.evaluate(() => [...window.__fl.values()]), hole2 = await p.evaluate(box, '[data-seat] [data-hole] > *');
        const off = flown.filter(f => Math.abs(f.w - hole2.w) > 1.5 || Math.abs(f.h - hole2.h) > 1.5);
        if (!flown.length || off.length) bad.push(`${tag}: ${flown.length} flights, ${off.length} landing off the hole card's ${hole2.w.toFixed(1)}x${hole2.h.toFixed(1)} (e.g. ${off[0] ? `${off[0].w.toFixed(1)}x${off[0].h.toFixed(1)}` : '-'})`);
        // The longest action texts: a raise with a 4-digit amount on seat 3, the blinds on theirs; seat 3 hovered.
        await p.evaluate(() => { const s = window.__stream; s.last = { ...s.last, players: s.last.players.map((q, i) => i === 3 ? { ...q, acted: true, lastAction: 'RAISE', lastAmount: 1234, currentBet: 1234 } : q) }; s.feed({ type: 'game_state', payload: s.last }); });
        await sleep(600);
        if (!phoneAt(w, h)) { const b = await p.evaluate(() => { const e = [...document.querySelectorAll('[data-seat="3"]')].find(x => x.getBoundingClientRect().width > 0).getBoundingClientRect(); return [e.left + 20, e.top + 20]; }); await p.mouse.move(b[0], b[1]); await sleep(400);
          const band = await p.evaluate(() => /VPIP|bb\/100|No stats yet/.test([...document.querySelectorAll('[data-seat="3"]')].find(x => x.getBoundingClientRect().width > 0).textContent));
          if (band) bad.push(`${tag}: a hovered seat shows a stats band`); }
        // Text boxes per seat: the name, the stack, the badge, the action text (each text's own painted extent).
        const boxes = await p.evaluate(() => [...document.querySelectorAll('[data-seat]')].filter(s => s.getBoundingClientRect().width > 0).flatMap(seat => {
          const texts = [...seat.querySelectorAll('[title], [data-chips], [data-action]')].filter(e => !e.closest('[data-hole]'));
          return texts.map(e => {
            // The text's own extent, cut to its box (a truncated text runs on, unpainted, under the cards).
            const r = document.createRange(); r.selectNodeContents(e); const b = r.getBoundingClientRect();
            let l = b.left, t = b.top, rr = b.right, bb = b.bottom;
            for (let a = e; a && a !== seat; a = a.parentElement) if (a === e || getComputedStyle(a).overflow !== 'visible') { const c = a.getBoundingClientRect(); l = Math.max(l, c.left); t = Math.max(t, c.top); rr = Math.min(rr, c.right); bb = Math.min(bb, c.bottom); }
            return { seat: seat.dataset.seat, what: e.textContent.trim().slice(0, 16), l: Math.floor(l), t: Math.floor(t), w: Math.ceil(rr - l), h: Math.ceil(bb - t) };
          }).filter(b => b.w > 1 && b.h > 1);
        }));
        const shoot = () => Promise.all(boxes.map(b => p.screenshot({ clip: { x: b.l, y: b.t, width: b.w, height: b.h }, encoding: 'base64' })));
        const shown = await shoot();
        await p.evaluate(() => document.querySelectorAll('[data-hole]').forEach(e => { e.style.visibility = 'hidden'; }));
        const hidden = await shoot();
        await p.evaluate(() => document.querySelectorAll('[data-hole]').forEach(e => { e.style.visibility = ''; }));
        // A card pixel differs from the text and its ground by far more than 10% in some channel; hiding the cards' 3D
        // layers can change the text's anti-aliasing by a few levels, which is no card.
        const apart = (x, y) => { const [A, B] = [png(x), png(y)]; return A.w !== B.w || A.h !== B.h || A.px.some((v, k) => Math.abs(v - B.px[k]) > 26); };
        const covered = boxes.filter((_, i) => shown[i] !== hidden[i] && apart(shown[i], hidden[i])).map(b => `seat ${b.seat} "${b.what}"`);
        if (covered.length) bad.push(`${tag}: hole cards paint over ${covered.slice(0, 4).join(', ')}${covered.length > 4 ? ` and ${covered.length - 4} more` : ''}`);
        seen.push(`${tag}: card ${hole2.w.toFixed(0)}x${hole2.h.toFixed(0)}, deck ${deck?.w.toFixed(0)}x${deck?.h.toFixed(0)}, ${flown.length} flights, ${boxes.length} text boxes clear`);
      } finally { await p.close(); }
    }
  }
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : seen.join('; ') };
}));

// The bolder-cards draft (?cards=bold, look c; owner's review 2026-11-27: "make the cards more bold because they blend too
// much with the background"): the page's own table draws its cards 45x64 on desktop and 31x44 on phones, the deck and the
// board the hole cards' size, every card with the look's edge, no desktop hole card over a seat's text, seats and table
// unchanged; the overview's small tables keep today's cards.
group(() => check('table-card-bold', 'With ?cards=bold the page\'s table draws hole cards 45x64 on desktop (1440x900, 1440x790) and 31x44 on phones (390x844), the board and the deck the same size, every card with the bold look, no desktop hole card over a seat\'s name, stack, badge or action text, seats 200x128 and the table 1000px; with ?tables=1&cards=bold the overview\'s small tables keep today\'s cards', async () => {
  const bad = [], seen = [];
  for (const [w, h] of [[1440, 900], [1440, 790], [390, 844]]) {
    const p = await newPage(), tag = `${w}x${h}`, desk = !phoneAt(w, h), want = desk ? [45, 64] : [31, 44];
    await p.setViewport({ width: w, height: h });
    try {
      await scriptStream(p);
      await p.goto(`${BASE}/?cards=bold`, { waitUntil: 'domcontentloaded', timeout: 120000 });
      await p.waitForFunction(() => window.__stream?.last?.players?.length && document.querySelector('[data-seat] [data-hole] [role=img]'), { timeout: 120000 });
      await sleep(1500);
      // In layout px: the desktop stage's zoom divided out (draft A and phones draw at 1).
      const read = sel => p.evaluate(s => {
        const z = document.querySelector('.stage-zoom')?.style.zoom || 1, e = [...document.querySelectorAll(s)].find(x => x.getBoundingClientRect().width > 0);
        if (!e) return null; const b = e.getBoundingClientRect(); return { w: Math.round(b.width / z * 10) / 10, h: Math.round(b.height / z * 10) / 10 };
      }, sel);
      const hole = await read('[data-seat] [data-hole] [role=img]');
      if (!hole || Math.abs(hole.w - want[0]) > 0.6 || Math.abs(hole.h - want[1]) > 0.6) bad.push(`${tag}: hole card ${hole?.w}x${hole?.h}, want ${want.join('x')}`);
      const r = await p.evaluate(() => {
        const plain = [...document.querySelectorAll('.stage-zoom [role=img]')].filter(e => e.getAttribute('aria-label')?.includes(' of ') || e.getAttribute('aria-label') === 'hidden card').filter(e => e.dataset.cardLook !== 'c').length;
        const over = [];
        for (const s of document.querySelectorAll('[data-desk-seat]')) {
          const cards = [...s.querySelectorAll('[data-hole] [role=img]')].map(e => e.getBoundingClientRect());
          for (const t of s.querySelectorAll('[data-position], [data-chips], [data-action], .text-\\[11px\\]')) {
            if (t.closest('[data-hole]')) continue;
            const rg = document.createRange(); rg.selectNodeContents(t); const b = rg.getBoundingClientRect();
            if (b.width && cards.some(c => c.left < b.right - 0.5 && b.left < c.right - 0.5 && c.top < b.bottom - 0.5 && b.top < c.bottom - 0.5)) over.push(`seat ${s.dataset.seat} "${t.textContent.trim().slice(0, 16)}"`);
          }
        }
        const c = document.querySelector('td.w-\\[200px\\]');
        return { plain, over, cell: [c?.offsetWidth, c?.offsetHeight], table: document.querySelector('table')?.offsetWidth };
      });
      if (r.plain) bad.push(`${tag}: ${r.plain} cards without the bold look`);
      if (r.over.length) bad.push(`${tag}: hole cards over ${r.over.slice(0, 4).join(', ')}`);
      if (desk && (Math.abs(r.cell[0] - 200) > 1 || Math.abs(r.cell[1] - 128) > 2 || Math.abs(r.table - 1000) > 1)) bad.push(`${tag}: seat ${r.cell.join('x')}, table ${r.table}px`);
      await p.evaluate(() => window.__stream.end(4000));
      await sleep(500); const board = await read('[data-felt-cards] [role=img]');
      await sleep(2800); const deck = await read('[data-deck]');
      const off = c => !c || Math.abs(c.w - want[0]) > 0.6 || Math.abs(c.h - want[1]) > 0.6;
      if (off(board) || off(deck)) bad.push(`${tag}: board card ${board?.w}x${board?.h}, deck ${deck?.w}x${deck?.h}, want ${want.join('x')}`);
      seen.push(`${tag}: hole ${hole?.w}x${hole?.h}, board ${board?.w}x${board?.h}, deck ${deck?.w}x${deck?.h}${desk ? `, seats ${r.cell.join('x')}, no text covered` : ''}`);
    } finally { await p.close(); }
  }
  const p = await newPage(); await p.setViewport({ width: 1440, height: 790 });
  try {
    await p.goto(`${BASE}/?tables=1&cards=bold`, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await p.waitForFunction(() => document.querySelector('[data-small-table] [role=img]'), { timeout: 120000 });
    const n = await p.evaluate(() => [...document.querySelectorAll('[data-small-table] [role=img]')].filter(e => e.dataset.cardLook).length);
    if (n) bad.push(`overview: ${n} small-table cards with the bold look`);
    seen.push('overview: small tables keep today\'s cards');
  } finally { await p.close(); }
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : seen.join('; ') };
}));

// Filming: every frame Chrome presented, via the CDP screencast, each acked.
const filmFrames = async (p, run, cast = { format: 'png' }) => {
  const cdp = await p.createCDPSession(), frames = [];
  // The screencast paints only what the window shows (headless Chrome's window is 756x556 here), so the window is made
  // bigger than the viewport first: every frame then holds the whole viewport at its own pixels.
  const { windowId } = await cdp.send('Browser.getWindowForTarget'), [vw, vh] = await p.evaluate(() => [innerWidth, innerHeight]);
  await cdp.send('Browser.setWindowBounds', { windowId, bounds: { width: vw + 200, height: vh + 200 } });
  cdp.on('Page.screencastFrame', f => { frames.push({ data: f.data, ts: f.metadata.timestamp * 1000 }); cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {}); });
  await cdp.send('Page.startScreencast', { ...cast, everyNthFrame: 1 });
  try { await run(); } finally { await cdp.send('Page.stopScreencast').catch(() => {}); await cdp.detach().catch(() => {}); }
  return frames;
};
// Every painted frame (requestAnimationFrame) from now until window.__rec is taken: each shown seat's hole cards as drawn.
// Per card (the [role=img] card in each [data-hole] slot): its name and its rank as painted, whether a back covers it
// (.card-back, the site's one card back) or its face is turned away (the 3D transform's m33, its ancestors' up to the seat
// composed), its angle on the felt, its painted box, and its opacity with its wrappers' (up to the seat). Per seat: any
// card outside the seat or over its name, stack, badge or action text.
const HOLE_REC = () => {
  const rec = window.__rec = [];
  const rect = e => { const b = e.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom]; };
  const tick = () => {
    if (window.__rec !== rec) return;
    const seats = {};
    for (const s of document.querySelectorAll('[data-seat]')) {
      if (!(s.getBoundingClientRect().width > 0) || !s.querySelector('[data-hole] [role=img]')) continue;
      const box = s.getBoundingClientRect(), off = [];
      const texts = [...s.querySelectorAll('[title], [data-chips], [data-position], [data-action]')].filter(e => !e.closest('[data-hole]')).map(e => [rect(e), e.textContent.trim().slice(0, 12)]);
      const cards = [...s.querySelectorAll('[data-hole] > *')].map(c => {
        const img = c.querySelector('[role=img]') ?? c, [a, b, r, d] = rect(img);
        let m = new DOMMatrix(), o = 1;
        for (let e = img; e && e !== s; e = e.parentElement) { const cs = getComputedStyle(e); if (cs.transform && cs.transform !== 'none') m = new DOMMatrix(cs.transform).multiply(m); o *= +cs.opacity; }
        if (a < box.left - 0.5 || b < box.top - 0.5 || r > box.right + 0.5 || d > box.bottom + 0.5) off.push('a card outside the seat');
        for (const [t, say] of texts) if (Math.min(r, t[2] - 0.5) > Math.max(a, t[0] + 0.5) && Math.min(d, t[3] - 0.5) > Math.max(b, t[1] + 0.5)) off.push(`a card over "${say}"`);
        return { name: img.getAttribute('aria-label') ?? '', rank: img.querySelector('[aria-hidden] > span')?.textContent.trim() ?? '', back: !!c.querySelector('.card-back'),
          turn: m.m33, deg: Math.atan2(m.b, m.a) * 180 / Math.PI, box: [a, b, r, d], shown: o };
      });
      seats[s.dataset.seat] = { cards, off };
    }
    rec.push({ t: performance.now(), seats });
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
};
// A hole card shows its face: a card's name ("Ace of hearts") with its rank painted, no back over it, turned towards the viewer.
const holeFace = c => (/ of /.test(c.name) && c.rank && !c.back && c.turn > 0.99 ? 'up' : 'down');

// Owner, 2026-11-20, of the face-down deal and the peek on a seat's first turn: "get rid of the conceal and peeling
// animation it just fucking sucks. just reveal as soon as cards are dealt." Scripted (1440x900 and 390x844, and with
// reduced motion), every painted frame of a deal, a seat's turn, its game_state, a second seat's turn, the hand complete
// and the next deal: every drawn hole card (over 10% opacity) shows its face; at the end of each step every seat's two are
// fully drawn, upright (0°), level and side by side, inside the seat and off its text; once laid they never move or change
// until the next deal, which lays new faces. Live engine (1440x900 and 390x844): a reload mid-hand: the first frame with
// the cards drawn shows every seat's faces laid so, and nothing moves after it.
group(() => check('table-hole-faces', 'Hole cards show their faces as soon as they are dealt (no face-down deal, no peek, nothing turns over): at 1440x900 and 390x844, and with reduced motion, every drawn hole card shows its rank and suit in every frame of a deal, a seat\'s turn, the hand\'s end and the next deal; every seat\'s two lie upright, level and side by side inside the seat and off its text, and never move once laid; a reload mid-hand shows every seat\'s faces laid so from its first frame with cards, with no motion after', async () => {
  const bad = [], seen = [], degs = a => a.map(d => `${d.toFixed(1)}°`).join(' and ');
  // A seat's two cards fully drawn and laid: both faces, upright, level, the first left of the second.
  const laid = s => s.cards.length === 2 && s.cards.every(c => holeFace(c) === 'up' && c.shown > 0.99 && Math.abs(c.deg) < 0.5)
    && Math.abs(s.cards[0].box[1] - s.cards[1].box[1]) < 0.5 && s.cards[0].box[2] <= s.cards[1].box[0] + 0.5;
  const say = s => `${s.cards.map(c => `${c.name || 'no name'}${holeFace(c) === 'up' ? '' : ' (no face)'}`).join(' + ')} at ${degs(s.cards.map(c => c.deg))}, opacity ${s.cards.map(c => c.shown.toFixed(2)).join('/')}`;
  const still = (x, y) => x.cards.length === y.cards.length && x.cards.every((c, k) => c.name === y.cards[k].name && c.box.every((v, j) => Math.abs(v - y.cards[k].box[j]) < 1));
  const run = async (w, h, reduced) => {
    const tag = `${w}x${h}${reduced ? ' reduced motion' : ''}: `;
    const p = await scriptedTable(w, h, reduced);
    try {
      const feed = msgs => p.evaluate(msgs => { const s = window.__stream; s.scripted = true; for (const m of msgs) { if (m.type === 'game_state') s.last = m.payload; s.feed(m); } }, msgs);
      const film = async (msgs, ms) => { await p.evaluate(HOLE_REC); await sleep(100); await feed(msgs); await sleep(ms); return p.evaluate(() => { const r = window.__rec; window.__rec = null; return r; }); };
      await p.evaluate(() => window.__stream.end(4000)); await sleep(4200);
      // A new hand: as scriptStream's deal(), every seat in it.
      const deal = () => p.evaluate(() => { const l = window.__stream.last, n = l.players.length, btn = (l.players.findIndex(q => q.isButton) + 1) % n;
        const deck = [...'23456789TJQKA'].flatMap(r => [...'hdcs'].map(x => r + x)), cut = (l.handNumber % 4) * 2;
        return { ...l, handNumber: l.handNumber + 1, street: 'preflop', pot: 15, currentBet: 10, communityCards: [], winners: undefined, nextHandInMs: undefined, currentPlayerIdx: (btn + 3) % n,
          players: l.players.map((q, i) => ({ ...q, isButton: i === btn, position: l.players[(i + n - 1) % n].position, holeCards: [deck[cut + 2 * i], deck[cut + 2 * i + 1]], status: 'active', acted: false, lastAction: '', lastAmount: 0, currentBet: 0 })) }; });
      const hand = async (st, label) => {
        const a = st.currentPlayerIdx, b = (a + 1) % st.players.length;
        const steps = [
          [label, [{ type: 'hand_start', payload: { handNumber: st.handNumber } }, { type: 'game_state', payload: st }], 3600],
          ['thinking A', [{ type: 'llm_thinking', payload: { turn: 1, playerIdx: a, playerName: st.players[a].name } }], 2000],
          ['game_state A', [{ type: 'game_state', payload: { ...st, currentPlayerIdx: b } }], 1200],
          ['thinking B', [{ type: 'llm_thinking', payload: { turn: 2, playerIdx: b, playerName: st.players[b].name } }], 2000],
          // No winner: its chips would fly across the seats being watched.
          ['complete', [{ type: 'game_state', payload: { ...st, street: 'complete', currentPlayerIdx: -1, nextHandInMs: 60000, winners: [] } }], 2000],
        ];
        let rest = null; // each seat's cards as laid by the deal
        for (const [name, msgs, ms] of steps) {
          const rec = await film(msgs, ms), last = rec.at(-1)?.seats ?? {}, down = new Set(), off = new Set(), moved = new Set();
          // During the deal the last hand's cards leave: count only frames of this hand's cards.
          for (const f of rec) for (const [i, s] of Object.entries(f.seats)) {
            const mine = s.cards.every((c, k) => c.name === last[i]?.cards[k]?.name);
            if (mine && s.cards.some(c => c.shown > 0.1 && holeFace(c) !== 'up')) down.add(i);
            if (mine) s.off.forEach(o => off.add(`seat ${i}: ${o}`));
            if (rest?.[i] && !still(s, rest[i])) moved.add(i);
          }
          if (Object.keys(last).length !== st.players.length) bad.push(`${tag}${name}: ${Object.keys(last).length} of ${st.players.length} seats show hole cards`);
          if (down.size) bad.push(`${tag}${name}: seats ${[...down].join(',')} drew a hole card without its face`);
          if (off.size) bad.push(`${tag}${name}: ${[...off].slice(0, 3).join(', ')}`);
          if (moved.size) bad.push(`${tag}${name}: seats ${[...moved].join(',')}'s cards moved or changed after they were laid`);
          for (const [i, s] of Object.entries(last)) if (!laid(s)) bad.push(`${tag}${name}: seat ${i} ends ${say(s)} (want both faces, upright, level, side by side)`);
          if (name === label) { rest = last; const [i, s] = Object.entries(last)[0] ?? []; if (s) seen.push(`${tag}${label}: ${Object.keys(last).length} seats laid face up (seat ${i}: ${say(s)})`); }
        }
        return rest;
      };
      const first = await hand(await deal(), 'the deal');
      // The next deal lays new faces at every seat.
      const next = await hand(await deal(), 'the next deal');
      const same = Object.keys(next ?? {}).filter(i => first?.[i] && next[i].cards.every((c, k) => c.name === first[i].cards[k].name));
      if (same.length) bad.push(`${tag}the next deal: seats ${same.join(',')} still show the last hand's cards`);
    } finally { await p.close(); }
  };
  for (const [w, h, reduced] of [[1440, 900, false], [390, 844, false], [1440, 900, true], [390, 844, true]]) await run(w, h, reduced);
  // Live: a reload mid-hand.
  for (const [lw, lh] of [[1440, 900], [390, 844]]) {
    const p = await newPage(); await p.setViewport({ width: lw, height: lh });
    const live = phoneAt(lw, lh) ? 'live 390x844:' : 'live:';
    try {
      // The recorder from the first frame; the cards are drawn once a hole card (a folded seat's are at 40%) is at full opacity.
      await p.evaluateOnNewDocument(HOLE_REC);
      await p.evaluateOnNewDocument(() => { const op = e => (e ? +getComputedStyle(e).opacity * op(e.parentElement) : 1); const look = () => { const cs = [...document.querySelectorAll('[data-seat] [data-hole] > *')].filter(e => e.getBoundingClientRect().width > 0 && e.querySelector('[role=img]')); if (cs.length && Math.max(...cs.map(op)) > 0.99) window.__cardsAt = performance.now(); else requestAnimationFrame(look); }; requestAnimationFrame(look); });
      await p.evaluateOnNewDocument(() => { const Real = window.EventSource; window.EventSource = class extends Real { set onmessage(fn) { super.onmessage = e => { try { const m = JSON.parse(e.data); if (m.type === 'snapshot' && !window.__snap) { const t = Object.values(m.payload.tables)[0]; window.__snap = t && { street: t.state.street, hand: t.state.handNumber, players: t.state.players.length }; } if (m.type === 'hand_start') window.__dealt = performance.now(); } catch {} fn(e); }; } get onmessage() { return super.onmessage; } }; });
      let ok = null, lastSnap = null;
      for (let tries = 0; tries < 8 && !ok; tries++) {
        let none = false;
        await p.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 });
        await p.waitForFunction(() => window.__snap && window.__cardsAt, { timeout: 60000 }).catch(() => { none = true; });
        await sleep(1500);
        if (none) { bad.push(`${live} no hole card drawn within 60 s of the reload`); break; }
        const { snap, rec, cardsAt, dealt } = await p.evaluate(() => ({ snap: window.__snap, rec: window.__rec, cardsAt: window.__cardsAt, dealt: window.__dealt }));
        lastSnap = snap;
        // Mid-hand, and no new hand dealt while filming.
        if (!snap || snap.street === 'complete' || dealt) { await sleep(5000); continue; }
        ok = { snap, rec: rec.filter(f => f.t >= cardsAt) };
      }
      if (!ok && !bad.some(x => x.startsWith(live))) bad.push(`${live} no reload landed mid-hand without a new deal while filming (8 tries; the last snapshot: ${JSON.stringify(lastSnap)})`);
      else if (ok) {
        const { snap, rec } = ok, wrong = [], moved = [];
        for (const [i, s] of Object.entries(rec[0]?.seats ?? {})) {
          if (!laid(s)) wrong.push(`seat ${i} ${say(s)}`);
          if (rec.some(f => f.seats[i] && !still(f.seats[i], s))) moved.push(i);
        }
        if (!rec.length) bad.push(`${live} no frame with cards`);
        else if (wrong.length) bad.push(`${live} the first frame with cards shows ${wrong.slice(0, 3).join(', ')}`);
        if (moved.length) bad.push(`${live} seats ${moved.join(',')}'s cards moved after the reload`);
        seen.push(`${live} hand ${snap.hand} (${snap.street}): the first frame with cards shows ${Object.keys(rec[0]?.seats ?? {}).length} seats laid face up, nothing moved after it`);
      }
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.slice(0, 8).join('; ') + (bad.length > 8 ? ` and ${bad.length - 8} more` : '') : seen.join('; ') };
}));

// Owner, 2026-11-11: "On refresh everything fades in where it sits: no sliding (hole cards slide up today), nothing
// popping in (the timer, Profits & Losses). On a mid-hand refresh the dealt cards just fade in." At 1440x900 and 390x844,
// after a first visit (what lib/boxes remembers): a reload with the stream and every /api/ answer held 2.5 s, its
// snapshot played as a turn in progress and then as the pause between hands (nothing live after it), sampled every frame
// (requestAnimationFrame) for 3 s from the release. Each watched element (hole and board cards, the felt, the seats' text,
// the status row, the Profits & Losses rows, the reasoning bar, API usage): never from under 0.1 opacity (with its
// ancestors', hidden or absent: 0) to over 0.9 between two frames, never moved or resized by more than 1px between two
// frames it shows in (over 0.1), and no card or chip flies. With reduced motion (1440x900, mid-hand) nothing fades: no
// watched element is ever between its first and last opacity.
const FADE_WATCH = () => {
  const vis = e => e.getBoundingClientRect().width > 0, out = [];
  const add = (k, list) => list.filter(vis).forEach((e, i) => out.push([`${k}${i}`, e]));
  add('hole', [...document.querySelectorAll('[data-seat] [data-hole] > *')]);
  add('board', [...document.querySelectorAll('[data-felt-cards] > *')]);
  add('felt', [...document.querySelectorAll('[data-felt] > *')]);
  add('seat', [...document.querySelectorAll('[data-seat] [title], [data-seat] [data-chips], [data-seat] [data-action], [data-seat] [data-position]')]);
  add('status', [...(document.querySelector('section[data-screen]')?.children[2]?.querySelectorAll('span, button') ?? [])]);
  add('pnl', [...document.querySelectorAll('#table ol li')]);
  add('reason', [...document.querySelectorAll('.stage-zoom .h-\\[100px\\] > div > div')]);
  const u = document.querySelector('#table a[href*="sponsors"]')?.closest('.rounded');
  if (u) add('usage', [...u.children]);
  add('sticky', [...document.querySelectorAll('div.fixed.top-0')]);
  return out;
};
group(() => check('table-refresh-fades', 'On a refresh, mid-hand or between hands, everything on the table screen fades in where it sits: no card or text slides or moves, nothing pops in from nothing, nothing flies', async () => {
  const bad = [], seen = [];
  for (const [w, h, reduced] of [[1440, 900], [390, 844], [1440, 900, true]]) {
    const p = await newPage(); await p.setViewport({ width: w, height: h });
    if (reduced) await p.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
    try {
      await p.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 });
      await p.waitForFunction(() => document.querySelector('[data-seat] [data-hole]') && document.querySelector('#table ol li'), { timeout: 120000 });
      await sleep(3000); // the visit: lib/boxes remembers the filled boxes
      await p.evaluateOnNewDocument(watch => {
        const phase = sessionStorage.getItem('__phase');
        let open; const held = new Promise(r => (open = r));
        const fetch0 = window.fetch;
        window.fetch = async (...a) => { if (String(a[0]?.url ?? a[0]).includes('/api/')) await held; return fetch0(...a); };
        const Real = window.EventSource;
        window.EventSource = class extends Real {
          set onmessage(fn) {
            super.onmessage = e => {
              const m = JSON.parse(e.data);
              if (m.type === 'stats') return held.then(() => fn(e));
              if (m.type !== 'snapshot' || window.__snapped) return; // nothing live after the snapshot
              window.__snapped = true;
              const t = Object.values(m.payload.tables)[0], st = t.state, deck = [...'23456789TJQKA'].flatMap(r => [...'hdcs'].map(x => r + x));
              Object.assign(t, { notice: null, buttonCards: [], buttonWinner: null, turnApplied: false, turn: null });
              st.players.forEach((q, i) => Object.assign(q, { status: 'active', holeCards: [deck[2 * i], deck[2 * i + 1]] }));
              if (phase === 'between') Object.assign(st, { street: 'complete', nextHandInMs: 8000, currentPlayerIdx: -1, winners: [] });
              else {
                Object.assign(st, { street: 'flop', communityCards: ['Kh', '7d', '2c'], currentPlayerIdx: 2, winners: undefined, nextHandInMs: undefined });
                t.turn = { type: 'llm_thinking', payload: { turn: 3, playerIdx: 2, playerName: st.players[2].name, budgetMs: 45000, elapsedMs: 3000 } };
              }
              held.then(() => fn(new MessageEvent('message', { data: JSON.stringify(m) })));
            };
          }
          get onmessage() { return super.onmessage; }
        };
        // From the page's first frame to 3 s after the release, every frame: each watched element's opacity and box (in the
        // page, so a restored scroll is no move; the fixed sticky bar in the window), and the flights (times from the
        // release). Read once the frame's animation callbacks have all run: what it paints.
        const W = new Function(`return (${watch})()`), s = [];
        let t0 = Infinity, done;
        window.__release = () => new Promise(d => { done = d; t0 = performance.now(); open(); });
        const f = ts => setTimeout(() => {
          const memo = new Map(), up = a => { if (!a) return 1; if (!memo.has(a)) memo.set(a, +getComputedStyle(a).opacity * up(a.parentElement)); return memo.get(a); };
          const els = {};
          for (const [k, e] of W()) { const b = e.getBoundingClientRect(), y = e.closest('.fixed') ? 0 : scrollY; els[k] = [getComputedStyle(e).visibility === 'hidden' ? 0 : up(e), b.left, b.top + y, b.width, b.height]; }
          s.push({ t: ts, els, flights: document.querySelectorAll('[data-flight]').length });
          if (ts - t0 < 3000) requestAnimationFrame(f); else done(s.map(x => ({ ...x, t: x.t - t0 })));
        });
        requestAnimationFrame(f);
      }, FADE_WATCH.toString());
      // Last, a reload below the table: the sticky bar shows at once, and fades in where it sits.
      for (const phase of reduced ? ['mid-hand'] : !phoneAt(w, h) ? ['mid-hand', 'between', 'below the table'] : ['mid-hand', 'between']) {
        await p.evaluate(ph => sessionStorage.setItem('__phase', ph), phase);
        if (phase === 'below the table') await goto(p, 'stats');
        await p.reload({ waitUntil: 'domcontentloaded', timeout: 120000 }); await sleep(2500);
        if (phase === 'below the table' && !(await p.evaluate(() => scrollY > innerHeight / 2))) bad.push('below the table: the reload went back to the top');
        const s = await p.evaluate(() => window.__release());
        const tag = `${w}x${h} ${phase}${reduced ? ' reduced motion' : ''}`, keys = new Set(s.flatMap(x => Object.keys(x.els))), pops = [], moves = [], fades = [];
        for (const k of keys) {
          const ops = s.map(x => x.els[k]?.[0] ?? 0), lo = Math.min(ops[0], ops.at(-1)) + 0.05, hi = Math.max(ops[0], ops.at(-1)) - 0.05;
          if (reduced && ops.some(o => o > lo && o < hi)) { fades.push(k); continue; }
          if (reduced) continue;
          for (let i = 1; i < s.length; i++) {
            const a = s[i - 1].els[k] ?? [0], b = s[i].els[k] ?? [0];
            if (a[0] < 0.1 && b[0] > 0.9) { pops.push(`${k} at ${s[i].t.toFixed(0)} ms, ${(s[i].t - s[i - 1].t).toFixed(0)} ms after the frame before`); break; }
            if (a[0] > 0.1 && b[0] > 0.1 && Math.max(...[1, 2, 3, 4].map(j => Math.abs(a[j] - b[j]))) > 1) { moves.push(`${k} ${a.slice(1).map(v => v.toFixed(0)).join(',')} → ${b.slice(1).map(v => v.toFixed(0)).join(',')} at ${s[i].t.toFixed(0)} ms`); break; }
          }
        }
        const flown = Math.max(0, ...s.map(x => x.flights)), last = s.at(-1).els;
        const shown = Object.values(last).filter(v => v[0] > 0.9).length;
        if (pops.length) bad.push(`${tag}: ${pops.length} popped in (${pops.slice(0, 5).join('; ')})`);
        if (fades.length) bad.push(`${tag}: ${fades.length} faded (${fades.slice(0, 5).join(', ')})`);
        if (moves.length) bad.push(`${tag}: ${moves.length} moved (${moves.slice(0, 5).join('; ')})`);
        if (flown) bad.push(`${tag}: ${flown} flights`);
        if (phase === 'below the table') { if (!last.sticky0 || last.sticky0[0] < 0.9) bad.push(`${tag}: no sticky bar`); }
        else if (!Object.keys(last).some(k => k.startsWith('hole')) || shown < 20) bad.push(`${tag}: only ${shown} watched elements showing at the end`);
        seen.push(`${tag}: ${shown} elements ${reduced ? 'shown at once' : 'faded in'} over ${s.length} frames`);
      }
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.join(' | ') : seen.join('; ') };
}));

// Owner, 2026-11-11: "The yellow connection bar must not flash on a normal refresh (today it shows, hides, shows again);
// it shows only once, when the server is really unreachable." Nor does a normal load say Offline. Every frame
// (requestAnimationFrame, from the page's first script) records whether the bar (its rgb(203, 145, 47) across the
// window's bottom) or a visible Offline is drawn: at 1440x900, five plain reloads, one with the stream's request held
// 3.5 s and one with the CPU 4x slower, each until 5 s after its snapshot: never. Then a load whose stream is refused:
// the bar first drawn 3.5 to 6 s after the load, and in every frame after that for 20 s.
group(() => check('table-bar-once', 'The connection bar and Offline never show on a normal load (a slow stream or a slow machine included); with the server unreachable the bar shows once, about 4 s after the load, and stays', async () => {
  const bad = [], seen = [];
  const p = await newPage(); await p.setViewport({ width: 1440, height: 900 });
  try {
    await p.evaluateOnNewDocument(() => {
      const Real = window.EventSource;
      window.EventSource = class extends Real { set onmessage(fn) { super.onmessage = e => { if (!window.__snapAt && /"type":"snapshot"/.test(e.data)) window.__snapAt = performance.now(); fn(e); }; } get onmessage() { return super.onmessage; } };
      const s = window.__bar = [];
      const f = () => {
        const bar = [...document.querySelectorAll('div.fixed')].some(e => { const b = e.getBoundingClientRect(); return getComputedStyle(e).backgroundColor === 'rgb(203, 145, 47)' && b.bottom >= innerHeight - 1 && b.width >= document.body.clientWidth - 1 && b.height >= 20; }); // the page's width: a classic scrollbar's reserved gutter is not the bar's
        const off = [...document.querySelectorAll('section[data-screen] span')].some(e => /^Offline/.test(e.textContent) && e.getBoundingClientRect().width > 0 && getComputedStyle(e).visibility !== 'hidden' && +getComputedStyle(e).opacity > 0);
        s.push({ t: performance.now(), bar, off });
        requestAnimationFrame(f);
      };
      requestAnimationFrame(f);
    });
    let mode = 'plain';
    await p.setRequestInterception(true);
    p.on('request', r => {
      const go = () => r.continue().catch(() => {});
      if (!/\/stream$/.test(r.url())) go();
      else if (mode === 'held') setTimeout(go, 3500);
      else if (mode === 'refused') r.abort().catch(() => {});
      else go();
    });
    const cdp = await p.createCDPSession();
    const load = async (m, i) => {
      mode = m;
      if (m === 'slow') await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
      await p.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 });
      if (m === 'refused') { await sleep(26000); }
      else {
        const ok = await p.waitForFunction(() => window.__snapAt, { timeout: 60000 }).then(() => true, () => false);
        if (!ok) { bad.push(`${m} ${i}: no snapshot in 60 s`); return; }
        await p.waitForFunction(() => performance.now() > window.__snapAt + 5000, { timeout: 60000, polling: 250 });
      }
      if (m === 'slow') await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
      const s = await p.evaluate(() => window.__bar);
      if (m === 'refused') {
        const first = s.findIndex(x => x.bar), t = first < 0 ? null : s[first].t, gone = s.slice(first).filter(x => !x.bar && x.t < t + 20000).length;
        if (t === null || t < 3500 || t > 6000) bad.push(`refused: the bar first drawn ${t === null ? 'never' : `at ${(t / 1000).toFixed(2)} s`}`);
        else if (gone) bad.push(`refused: the bar missing from ${gone} frames after it first showed at ${(t / 1000).toFixed(2)} s`);
        else seen.push(`refused: bar from ${(t / 1000).toFixed(2)} s, in all ${s.filter(x => x.t >= t).length} frames after`);
        return;
      }
      const bars = s.filter(x => x.bar), offs = s.filter(x => x.off);
      if (bars.length || offs.length) bad.push(`${m} ${i}: the bar in ${bars.length} of ${s.length} frames${bars.length ? ` (from ${(bars[0].t / 1000).toFixed(2)} s)` : ''}, Offline in ${offs.length}${offs.length ? ` (from ${(offs[0].t / 1000).toFixed(2)} s)` : ''}`);
      else seen.push(`${m}${m === 'plain' ? ` ${i}` : ''}: ${s.length} frames clean`);
    };
    for (let i = 1; i <= 5; i++) await load('plain', i);
    await load('held', 1); await load('slow', 1); await load('refused', 1);
  } finally { await p.close(); }
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : seen.join(', ') };
}));

// Owner, 2026-11-11: "The shuffle sound must line up with the shuffle animation." Scripted at 1440x900, sound stored on
// and unlocked by a real click on an empty spot; the hand ends with the next due in 4 s and the deck is riffled. Every
// Web Audio start is recorded (its time heard, in page time: when scheduled plus the output's latency), and each frame
// (requestAnimationFrame) where each riffled card lands back on the pile and where the pile is squared; filmed (the CDP
// screencast), each of those is the first frame painted at or after it. Each card's flicks (three, in landing order)
// must start from 30 ms before to 60 ms after its painted landing, the tap likewise at the squared pile; nothing before
// the click.
group(() => check('table-shuffle-sound', 'The shuffle sound is in time with the riffle: each card\'s flicks are heard as it lands on the pile, the tap as the deck is squared; no sound before a click', async () => {
  const bad = [];
  const p = await newPage(); await p.setViewport({ width: 1440, height: 900 });
  try {
    await p.evaluateOnNewDocument(() => {
      const snd = window.__snd = [];
      const start = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function (when = 0, offset, duration) {
        const c = this.context;
        snd.push({ heard: performance.now() + (Math.max(when, c.currentTime) - c.currentTime + (c.outputLatency || 0)) * 1000, duration });
        return start.apply(this, arguments);
      };
      try { localStorage.setItem('nollmit:sound', 'on'); } catch {}
    });
    await scriptStream(p);
    await p.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await p.waitForFunction(() => window.__stream?.last?.players?.length && document.querySelector('[data-seat]'), { timeout: 120000 });
    await sleep(2000);
    const early = await p.evaluate(() => window.__snd.length);
    await p.mouse.click(4, 4); await sleep(300); // the first trusted click unlocks audio
    // Each frame while a deck shows: when each card first lands back on the pile (x back to 0 after its spread) and when
    // every card is squared (no x, no rotation). Read once the frame's animation callbacks have all run (what it paints),
    // timed at the frame's start.
    await p.evaluate(() => {
      const r = window.__riffle = { land: [], squared: null };
      const f = ts => setTimeout(() => {
        const d = [...document.querySelectorAll('[data-deck]')].find(e => e.getBoundingClientRect().width > 0);
        if (d) {
          const now = performance.timeOrigin + ts, m = [...d.children].map(c => new DOMMatrix(getComputedStyle(c).transform));
          m.forEach((x, k) => { const at = Math.abs(x.m41); if (at > 10) r.land[k] = r.land[k] ?? 0; else if (at < 0.5 && r.land[k] === 0) r.land[k] = now; });
          if (r.land.length === m.length && r.land.every(Boolean) && r.squared === null && m.every(x => Math.abs(x.m41) < 0.5 && Math.abs(Math.atan2(x.m12, x.m11)) < 0.005)) r.squared = now;
        }
        if (r.squared === null) requestAnimationFrame(f);
      });
      requestAnimationFrame(f);
    });
    const n0 = await p.evaluate(() => window.__snd.length);
    // Small JPEG frames: only their times are read, and the screencast skips fewer frames when each is cheap to send.
    const frames = await filmFrames(p, async () => { await p.evaluate(() => window.__stream.end(4000)); await sleep(3500); }, { format: 'jpeg', quality: 10, maxWidth: 320, maxHeight: 200 });
    const { land, squared, snd, origin } = await p.evaluate(n0 => ({ ...window.__riffle, snd: window.__snd.slice(n0), origin: performance.timeOrigin }), n0);
    const painted = t => frames.find(f => f.ts >= t)?.ts;
    // sound.ts: a flick is 0.01 s of noise, the tap 0.05 s (a board card's deal sound, 0.065 s, plays as the hand ends).
    const flicks = snd.filter(s => s.duration === 0.01).map(s => origin + s.heard).sort((a, b) => a - b), tap = snd.find(s => s.duration === 0.05);
    const off = (heard, t) => { const fr = painted(t); return fr === undefined ? null : heard - fr; };
    const out = (d, what) => { if (d === null) bad.push(`${what}: no frame painted after it`); else if (d < -30 || d > 60) bad.push(`${what} heard ${d.toFixed(0)} ms ${d < 0 ? 'before' : 'after'} its frame`); };
    if (early) bad.push(`${early} sounds before the click`);
    if (land.length !== 12 || land.some(x => !x)) bad.push(`${land.filter(Boolean).length} cards seen landing`);
    else if (flicks.length !== 3 * land.length) bad.push(`${flicks.length} flicks for ${land.length} cards`);
    const offs = flicks.length === 3 * land.length ? land.slice().sort((a, b) => a - b).map((t, k) => off(flicks[3 * k], t)) : [];
    if (land.length === 12 && !land.some(x => !x) && offs.length) offs.forEach((d, k) => out(d, `card ${k + 1}'s flicks`));
    if (!squared || !tap) bad.push(`${squared ? 'squared' : 'never squared'}, ${tap ? 'a tap' : 'no tap'}`);
    else out(off(origin + tap.heard, squared), 'the tap');
    return { pass: !bad.length, detail: bad.length ? bad.slice(0, 8).join('; ') : `${land.length} cards, ${flicks.length} flicks, each card's heard ${Math.min(...offs).toFixed(0)} to ${Math.max(...offs).toFixed(0)} ms from its painted landing; the tap ${off(origin + tap.heard, squared).toFixed(0)} ms from the squared pile; ${frames.length} frames; nothing before the click` };
  } finally { await p.close(); }
}));

// Review finding (table-fixes #3): a table notice (an outage, a failed save) is drawn where the deck would be, so a
// shuffle set for the gap between hands is dropped when one comes: no riffle and no sound under it, reduced motion too.
const shuffleUnderNotice = async reduced => {
  const bad = [];
  const p = await newPage(); await p.setViewport({ width: 1440, height: 900 });
  if (reduced) await p.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  try {
    await p.evaluateOnNewDocument(() => {
      const snd = window.__snd = [];
      const start = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function (when, offset, duration) { snd.push({ at: performance.now(), duration }); return start.apply(this, arguments); };
      try { localStorage.setItem('nollmit:sound', 'on'); } catch {}
    });
    await scriptStream(p);
    await p.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await p.waitForFunction(() => window.__stream?.last?.players?.length && document.querySelector('[data-seat]'), { timeout: 120000 });
    await sleep(2000);
    await p.mouse.click(4, 4); await sleep(300); // the first trusted click unlocks audio
    // A scripted hand first: the live table may be between hands with its deck out (or its riffle due) as the count
    // starts, and end() keeps the hand number, so that riffle would stand (review 3, finding 16: a false failure).
    await p.evaluate(() => window.__stream.deal()); await sleep(1500);
    await p.evaluate(() => {
      const r = window.__deckSeen = { n: 0 };
      const f = () => { if ([...document.querySelectorAll('[data-deck]')].some(e => e.getBoundingClientRect().width > 0)) r.n++; requestAnimationFrame(f); };
      requestAnimationFrame(f);
    });
    await p.evaluate(() => window.__stream.end(7200));
    await sleep(1000);
    const n0 = await p.evaluate(() => {
      const s = window.__stream;
      s.feed({ type: 'table_notice', payload: { kind: 'outage', message: "The models can't be reached, so that hand doesn't count." } });
      s.feed({ type: 'game_state', payload: { ...s.last, nextHandInMs: 180000 } });
      return window.__snd.length;
    });
    await sleep(8000);
    const { after, deck, notice } = await p.evaluate(n0 => ({ after: window.__snd.slice(n0), deck: window.__deckSeen.n, notice: document.body.innerText.includes("can't be reached") }), n0);
    if (!notice) bad.push('the notice never showed');
    const flicks = after.filter(x => x.duration === 0.01 || x.duration === 0.05);
    if (flicks.length) bad.push(`${flicks.length} shuffle sounds under the notice`);
    if (deck) bad.push(`a deck on screen for ${deck} frames`);
    return { pass: !bad.length, detail: bad.length ? bad.join('; ') : `the notice up, no shuffle sound and no deck for 8 s (${after.length} other sounds)` };
  } finally { await p.close(); }
};
const NOTICE_RULE = 'No shuffle (deck or sound) while a table notice is up: a hand ends with the next deal 7.2 s away, an outage notice comes 1 s later, and nothing riffles or sounds for the 8 s after';

// Owner, 2026-11-09: "Any time I refresh the site, the loading skeleton is so much different compared to the shapes that
// actually load in. When stuff is loading, there should just be blank squares that are the same size as all the squares
// that are currently on the site." While the table's state and the stats load, every box (the table, its seats and felt,
// Profits & Losses, API usage, the reasoning bar, the sticky bar, the Trends, Profiles and Matchups tiles and cards,
// About, whose text is no data and stays) stands in blank at exactly the place and size it has once its data is in; the
// data fills it in place. A refresh:
// one visit first (what lib/boxes remembers), then a reload with the table's stream and every /api/ answer held back while
// the placeholders are measured at each screen, then let through and the same boxes measured again.
const SKELETON = {
  stage: '.stage-zoom', grid: '.stage-zoom table', seat: '[data-seat]', felt: '[data-felt]', reasoning: '.stage-zoom .h-\\[100px\\]',
  tile: '#race-panel, #stats-panel, #pairwise-panel', card: '#stats-card .card-chrome, #pairwise-card .card-chrome',
  about: '[data-about], [data-about] section', sticky: 'div.fixed.top-0',
};
group(() => check('skeleton-matches', 'While the page loads, every box (table, seats, felt, Profits & Losses, API usage, reasoning bar, sticky bar, the Trends, Profiles and Matchups tiles and cards, About) stands in blank at the place and size its data fills, at 1440x900, 1728x1117 and 390x844: nothing moves or resizes by more than 1px when the data arrives', async () => {
  const bad = [], seen = [];
  const SCREENS = ['', 'stats', 'about', 'race', 'stats-table', 'pairwise'];
  // Every box on screen at every screen, in window coordinates (what the viewer sees there), with its visible text. A box
  // under a card (hidden: opacity 0) or slid off the window is not on screen.
  const measure = async p => {
    const out = {};
    for (const id of SCREENS) {
      await p.evaluate(id => window.scrollTo({ top: id ? document.getElementById(id).getBoundingClientRect().top + scrollY : 0, behavior: 'instant' }), id);
      await sleep(1500);
      Object.assign(out, await p.evaluate((SKELETON, at) => {
        const els = Object.entries(SKELETON).flatMap(([k, s]) => [...document.querySelectorAll(s)].map((e, i) => [`${k}${i}`, e]));
        // The table screen's sidebar boxes, by what they hold; its header rows by their top and height only (text grows sideways).
        const side = (k, e) => e && els.push([k, e.closest('.rounded')]);
        side('pnl', [...document.querySelectorAll('#table h2')].find(e => /Profits/.test(e.textContent)));
        side('usage', document.querySelector('#table a[href*="sponsors"]'));
        const rows = [...document.querySelector('section[data-screen]').children].map((e, i) => [`row${i}`, e]);
        const shown = e => { const r = e.getBoundingClientRect(); if (r.right <= 0 || r.left >= innerWidth || r.bottom <= 0 || r.top >= innerHeight) return false; for (let a = e; a; a = a.parentElement) if (+getComputedStyle(a).opacity === 0) return false; return getComputedStyle(e).visibility !== 'hidden'; };
        const box = e => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(v => Math.round(v * 10) / 10); };
        return Object.fromEntries([
          ...els.filter(([, e]) => e.getBoundingClientRect().width > 0 && shown(e)).map(([k, e]) => [`${at || 'table'} ${k}`, { box: box(e), text: e.innerText.trim() }]),
          ...rows.map(([k, e]) => [`${at || 'table'} ${k}`, { box: [null, box(e)[1], null, box(e)[3]] }]),
        ]);
      }, SKELETON, id));
    }
    await p.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' })); await sleep(500);
    return out;
  };
  for (const [w, h, d] of [[1440, 900, 1], [1728, 1117, 1], [390, 844, 2]]) {
    const size = `${w}x${h}`;
    const p = await newPage(); await p.setViewport({ width: w, height: h, deviceScaleFactor: d });
    await p.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 }); await waitStats(p); await sleep(3000);
    await measure(p); // the visit: every screen seen once with its data
    await p.evaluateOnNewDocument(() => {
      let open; const held = new Promise(r => (open = r)); window.__release = () => open();
      const fetch0 = window.fetch;
      window.fetch = async (...a) => { if (String(a[0]?.url ?? a[0]).includes('/api/')) await held; return fetch0(...a); };
      const Real = window.EventSource;
      window.EventSource = class extends Real { set onmessage(fn) { super.onmessage = e => held.then(() => fn(e)); } get onmessage() { return super.onmessage; } };
    });
    await p.reload({ waitUntil: 'domcontentloaded', timeout: 120000 }); await sleep(2500);
    const ske = await measure(p);
    await p.evaluate(() => window.__release());
    await waitStats(p); await p.waitForFunction(() => document.querySelector('[data-seat] [data-hole]'), { timeout: 60000 }).catch(() => {});
    await sleep(3000);
    const got = await measure(p);
    await p.close();
    const moved = [], shown = [];
    for (const k of new Set([...Object.keys(ske), ...Object.keys(got)])) {
      const a = ske[k]?.box, b = got[k]?.box;
      if (!a || !b) { moved.push(`${k} ${a ? 'gone' : 'missing while loading'}`); continue; }
      const dv = Math.max(...a.map((v, i) => (v === null ? 0 : Math.abs(v - b[i]))));
      if (dv > 1) moved.push(`${k} ${a.map(v => v ?? '·').join(',')} → ${b.map(v => v ?? '·').join(',')}`);
      if (ske[k].text && !k.includes(' about')) shown.push(`${k} "${ske[k].text.slice(0, 20)}"`);
    }
    seen.push(`${size}: ${Object.keys(got).length} boxes in place`);
    if (moved.length) bad.push(`${size}: ${moved.length} moved or resized (${moved.slice(0, 12).join('; ')})`);
    if (shown.length) bad.push(`${size}: ${shown.length} placeholders not blank (${shown.slice(0, 4).join('; ')})`);
  }
  return { pass: !bad.length, detail: bad.length ? bad.join(' | ') : seen.join(', ') };
}));
// Review 3, finding 7: a shuffle resumed when a notice clears is timed from the deal's own time, not the whole-second
// countdown, so it still ends before the deal: a hand ends with the deal 7.2 s away, a notice comes at 1 s and clears at
// 2.6 s (mid-second), and the riffle's last frame must come at least 0.1 s before the deal is due.
group(() => check('table-shuffle-resume', 'A shuffle resumed after a notice clears mid-second (deal 7.2 s away, notice from 1 s to 2.6 s) ends at least 0.1 s before the deal is due', async () => {
  const p = await newPage(); await p.setViewport({ width: 1440, height: 900 });
  try {
    await scriptStream(p);
    await p.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await p.waitForFunction(() => window.__stream?.last?.players?.length && document.querySelector('[data-seat]'), { timeout: 120000 });
    await sleep(2000);
    await p.evaluate(() => window.__stream.deal()); await sleep(1500);
    const r = await p.evaluate(() => new Promise(res => {
      const s = window.__stream, riffle = [];
      const f = () => { if ([...document.querySelectorAll('[data-deck="riffle"]')].some(e => e.getBoundingClientRect().width > 0)) riffle.push(performance.now()); requestAnimationFrame(f); };
      requestAnimationFrame(f);
      const t0 = s.end(7200);
      setTimeout(() => s.feed({ type: 'table_notice', payload: { kind: 'outage', message: "The models can't be reached, so that hand doesn't count." } }), 1000);
      setTimeout(() => s.feed({ type: 'table_notice', payload: { kind: '', message: '' } }), 2600);
      setTimeout(() => res({ deal: t0 + 7200, first: riffle[0] ?? null, last: riffle.at(-1) ?? null, frames: riffle.length, t0 }), 8500);
    }));
    if (r.last === null) return { pass: false, detail: 'no riffle after the notice cleared (nothing tested)' };
    const early = r.deal - r.last;
    return { pass: early >= 100, detail: `riffle ${((r.first - r.t0) / 1000).toFixed(2)}-${((r.last - r.t0) / 1000).toFixed(2)} s after the hand ended (${r.frames} frames), its last frame ${early.toFixed(0)} ms before the deal (at 7.20 s)` };
  } finally { await p.close(); }
}));
// (Here, below skeleton-matches' block: --changed files a changed line under the nearest check line above it, and these
// one-line checks above SKELETON took its edits.)
group(() => check('table-shuffle-notice', NOTICE_RULE, () => shuffleUnderNotice(false)));
group(() => check('table-shuffle-notice-reduced', `${NOTICE_RULE}, with reduced motion`, () => shuffleUnderNotice(true)));

// --- Trends (overview tile, then the card) ---
main(async () => { await goto(pg, 'stats'); await sleep(2500); });
// The unit is the default metric's: bb/100 again since 2026-11-08 (owner: "the default should be bb100 not chips").
main(() => check('history-unit-once', '"bb/100" shows once on the Trends tile', async () => {
  const n = await pg.evaluate(() => [...document.querySelectorAll('#race-panel *')].filter(e => e.childElementCount === 0 && e.textContent.trim() === 'bb/100' && e.getBoundingClientRect().width > 0).length);
  return { pass: n === 1, detail: `${n} times` };
}));
let tile, tileCard, card;
main(async () => {
  tile = await chartBox(pg);
  tileCard = await pg.evaluate(() => { const b = document.querySelector('#race-panel').getBoundingClientRect(); return { w: b.width, h: b.height }; });
  await clickCenter(pg, '#race-panel'); await sleep(1500);
  card = await chartBox(pg);
});
main(() => check('history-card-size', 'Opening Trends moves the tile to the middle and adds the filters; it does not balloon', async () => {
  const c = await pg.evaluate(() => { const svg = [...document.querySelectorAll('svg')].filter(e => { const r = e.getBoundingClientRect(); return r.width > 300 && r.top < innerHeight && r.bottom > 0; }).sort((a, b) => b.getBoundingClientRect().width - a.getBoundingClientRect().width)[0]; const b = svg.closest('.card-chrome').getBoundingClientRect(); const bar = [...svg.closest('.card-chrome').querySelectorAll('.flex-wrap')].find(e => e.textContent.startsWith('Metric')); return { w: b.width, h: b.height, bar: bar ? bar.getBoundingClientRect().height + 8 : 0 }; });
  // The card may add exactly its filter bar (however many rows it wraps to) and the legend (68px), plus 12px.
  const room = c.bar + 68 + 12;
  const ok = Math.abs(c.w - tileCard.w) / tileCard.w <= 0.05 && c.h - tileCard.h <= room;
  return { pass: ok, detail: `tile ${Math.round(tileCard.w)}x${Math.round(tileCard.h)} → card ${Math.round(c.w)}x${Math.round(c.h)} (allowed: same width ±5%, +${Math.round(room)}px: the filter bar and legend)` };
}));
main(() => check('history-no-stretch', 'The Trends chart keeps its shape from tile to card', async () => {
  const a = tile.w / tile.h, b = card.w / card.h;
  return { pass: Math.abs(a - b) / a < 0.02, detail: `tile ${a.toFixed(3)} vs card ${b.toFixed(3)}` };
}));
main(() => check('history-dead-space', 'The opened Trends card has at most 15% dead space', async () => {
  const ws = await pg.evaluate(() => {
    const svg = [...document.querySelectorAll('svg')].filter(e => { const r = e.getBoundingClientRect(); return r.width > 300 && r.top < innerHeight && r.bottom > 0; }).sort((a, b) => b.getBoundingClientRect().width - a.getBoundingClientRect().width)[0];
    const cardEl = svg.closest('.card-chrome'); const c = cardEl.getBoundingClientRect();
    let [l, t, r, bt] = [Infinity, Infinity, -Infinity, -Infinity];
    const content = [...cardEl.querySelectorAll('h2, button, svg')].filter(e => { const b = e.getBoundingClientRect(); return b.width > 2 && b.height > 2 && getComputedStyle(e).visibility !== 'hidden'; });
    for (const e of content) { const b = e.getBoundingClientRect(); l = Math.min(l, b.left); t = Math.min(t, b.top); r = Math.max(r, b.right); bt = Math.max(bt, b.bottom); }
    const pad = 16; // the card's own padding is not dead space
    return 1 - ((r - l) * (bt - t)) / ((c.width - 2 * pad) * (c.height - 2 * pad));
  });
  return { pass: ws <= 0.15, detail: `${(ws * 100).toFixed(1)}%` };
}));
main(() => check('history-filters-still', 'The plot box does not move when a filter switches', async () => {
  const a = await chartBox(pg);
  if (!(await clickText(pg, 'Top 5'))) return { pass: false, detail: 'no Top 5 button' };
  await sleep(900); const b = await chartBox(pg);
  // Back to every model (Show's All: License and Hands have an All too), so the Trends checks after this see the default.
  await pg.evaluate(() => [...document.querySelectorAll('[role=group][aria-label="Top models"] button')].find(e => e.textContent.trim() === 'All' && e.getBoundingClientRect().width > 0)?.click()); await sleep(600);
  const d = Math.max(Math.abs(a.w - b.w), Math.abs(a.h - b.h), Math.abs(a.x - b.x), Math.abs(a.y - b.y));
  return { pass: d <= 1, detail: `moved ${d.toFixed(1)}px` };
}));
// Arena-style labels: pills ride the line tips (each pill carries data-tip-x, its tip's page x),
// and no column is reserved at the right; the camera keeps the leading tips still while history slides.
main(() => check('history-pills-at-tips', 'Model labels are pills at the line tips, not a reserved column', async () => {
  const r = await pg.evaluate(() => {
    const pills = [...document.querySelectorAll('[data-pill]')].filter(e => { const b = e.getBoundingClientRect(); return b.width > 0 && b.top < innerHeight && b.bottom > 0; });
    if (!pills.length) return { n: 0 };
    const gaps = pills.map(e => e.getBoundingClientRect().left - +e.dataset.tipX);
    return { n: pills.length, worst: Math.max(...gaps.map(Math.abs)) };
  });
  return { pass: r.n > 0 && r.worst <= 28, detail: r.n ? `${r.n} pills, farthest ${r.worst.toFixed(0)}px from its tip` : 'no [data-pill] labels' };
}));
main(() => check('history-camera-follows', 'While replaying, the leading tips stay put and history slides past', async () => {
  const lead = () => pg.evaluate(() => { const xs = [...document.querySelectorAll('[data-pill]')].map(e => +e.dataset.tipX).filter(Number.isFinite); return xs.length ? Math.max(...xs) : null; });
  const firstTick = () => pg.evaluate(() => { const t = [...document.querySelectorAll('[data-x-tick]')].filter(e => e.getBoundingClientRect().width > 0).sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left)[0]; return t ? [t.textContent, t.getBoundingClientRect().left] : null; });
  const a = await lead(), ta = await firstTick(); await sleep(1500); const b = await lead(), tb = await firstTick();
  if (a == null || b == null || !ta || !tb) return { pass: false, detail: 'needs [data-pill] with data-tip-x and [data-x-tick] hooks' };
  const slid = ta[0] !== tb[0] || Math.abs(ta[1] - tb[1]) > 4;
  return { pass: Math.abs(a - b) <= 6 && slid, detail: `lead tip ${a.toFixed(0)} → ${b.toFixed(0)}, first tick ${ta[0]}@${ta[1].toFixed(0)} → ${tb[0]}@${tb[1].toFixed(0)}` };
}));
// Like Arena: every line's tip is "now", so the tips share one x; and the plot is never mostly
// empty, because the window starts at the first hand until the lines reach the camera's edge.
main(() => check('history-tips-aligned', 'All line tips sit at the same x (one shared clock, like Arena)', async () => {
  // Read once two lines show (up to 20 s): early in a replay a lineup that joined late has one line on screen, which
  // tests nothing ("1 pills").
  const read = () => pg.evaluate(() => [...document.querySelectorAll('[data-pill]')].filter(e => getComputedStyle(e).opacity > 0.5).map(e => +e.dataset.tipX).filter(Number.isFinite));
  let xs = await read();
  for (const t0 = Date.now(); xs.length < 2 && Date.now() - t0 < 20000; xs = await read()) await sleep(250);
  if (xs.length < 2) return { pass: false, detail: `${xs.length} pills` };
  const spread = Math.max(...xs) - Math.min(...xs);
  return { pass: spread <= 6, detail: `${xs.length} tips spread over ${spread.toFixed(0)}px` };
}));
main(() => check('history-no-empty-left', 'The lines start at the plot\'s left edge (no empty band before them)', async () => {
  const r = await pg.evaluate(() => {
    const svg = [...document.querySelectorAll('svg')].filter(e => { const b = e.getBoundingClientRect(); return b.width > 300 && b.top < innerHeight && b.bottom > 0; }).sort((a, b) => b.getBoundingClientRect().width - a.getBoundingClientRect().width)[0];
    const paths = [...svg.querySelectorAll('path')].filter(p => (p.getAttribute('stroke') || '').startsWith('#') || (p.getAttribute('stroke') || '').startsWith('rgb') ).map(p => p.getBoundingClientRect()).filter(b => b.width > 10);
    const leftmostLine = Math.min(...paths.map(b => b.left)), right = Math.max(...paths.map(b => b.right));
    const box = svg.getBoundingClientRect();
    return { gap: (leftmostLine - box.left) / box.width, width: (right - leftmostLine) / box.width };
  });
  return { pass: r.gap <= 0.12 && r.width >= 0.5, detail: `lines start ${(r.gap * 100).toFixed(0)}% in and span ${(r.width * 100).toFixed(0)}% of the plot` };
}));
// --- Trends overtakes (owner 2026-11-08): "the default should be bb100 not chips"; "its not as
// obvious when a given place change happens ... do we keep the y axis static the same way lmarena
// does?"; "the 'distance' between each llm is not that big and apparent"; "the y axis and x axis of
// history is not same font". bb/100 by default, a steady y axis, finer gridlines, pills with rank and
// value, and an overtake shown by a pill swap, a highlight and a crossing marker. The card is open here. ---
main(() => check('history-default-bb100', 'Trends opens on bb/100; Chips is one click away', async () => {
  const r = await pg.evaluate(() => {
    const g = [...document.querySelectorAll('[role=group][aria-label=Metric]')].find(e => e.getBoundingClientRect().width > 0);
    const on = g && [...g.querySelectorAll('button')].find(b => b.getAttribute('aria-pressed') === 'true')?.textContent.trim();
    const other = g && [...g.querySelectorAll('button')].some(b => b.textContent.trim() === 'Chips');
    const title = [...document.querySelectorAll('svg text')].some(t => t.textContent.trim() === 'bb/100' && t.getBoundingClientRect().width > 0);
    return { on, other, title };
  });
  return { pass: r.on === 'bb/100' && r.other && r.title, detail: `Metric ${r.on ?? 'missing'}, Chips option ${r.other ? 'there' : 'missing'}, axis title ${r.title ? 'bb/100' : 'not bb/100'}` };
}));
// The caption under the legend is gone (owner 2026-11-08, via the orchestrator): it said "Lines start at 20 hands · hover
// for every model · click a label for its 95% band", and the lines no longer start at 20 hands.
main(() => check('history-no-caption', 'No caption under the Trends legend (it said "Lines start at 20 hands · hover for every model · click a label for its 95% band")', async () => {
  const t = await pg.evaluate(() => [...document.querySelectorAll('span, p')].filter(e => e.childElementCount === 0 && e.getBoundingClientRect().width > 0 && /Lines start at|hover for every model|click a label for its|bb\/100 starts once/.test(e.textContent)).map(e => e.textContent.trim()));
  return { pass: !t.length, detail: t.length ? `still shows "${t[0]}"` : 'no caption' };
}));
// Lines start at hand 0, not 20 (owner 2026-11-08, via the orchestrator). At rest (every hand): the first x tick is 0 at the
// plot's left edge, the earliest line starts there, and every line starts at 0 (break-even with no hands played: a
// model that joined later starts on the zero line where it joined, not at its rate after 20 hands).
main(() => check('history-starts-at-zero', 'At rest the Trends x axis starts at hand 0, the first line starts there, and every line starts from 0 at its first hand (no 20-hand start)', async () => {
  await clickText(pg, 'Skip'); await sleep(1500);
  const r = await pg.evaluate(() => {
    const plot = [...document.querySelectorAll('[data-plot]')].find(e => e.getBoundingClientRect().width > 0);
    const [top, h] = plot.dataset.plot.split(',').map(Number), [y0, y1] = plot.dataset.yRange.split(',').map(Number);
    const zero = top + (y1 / (y1 - y0)) * h, x0 = +plot.querySelector('clipPath rect').getAttribute('x');
    const ticks = [...plot.querySelectorAll('[data-x-tick]')].map(e => ({ t: e.textContent, x: +e.getAttribute('x') })).sort((a, b) => a.x - b.x);
    const starts = [...plot.querySelectorAll('g[clip-path] > path[fill=none]:not([stroke-dasharray])')].map(p => { const [x, y] = (p.getAttribute('d') || 'M0,0').slice(1).split(/L/)[0].split(',').map(Number); return { who: p.getAttribute('stroke'), x, y }; });
    return { tick: ticks[0], x0, zero, starts };
  });
  const off = r.starts.filter(s => Math.abs(s.y - r.zero) > 0.5), first = Math.min(...r.starts.map(s => s.x));
  const ok = r.tick?.t === '0' && Math.abs(r.tick.x - r.x0) < 0.5 && r.starts.length > 1 && Math.abs(first - r.x0) < 0.5 && !off.length;
  return { pass: ok, detail: `first x tick ${r.tick ? `"${r.tick.t}" ${(r.tick.x - r.x0).toFixed(1)}px from the plot's left` : 'none'}; ${r.starts.length} lines, the first starting ${(first - r.x0).toFixed(1)}px from it; ${off.length} not starting at 0${off.length ? ` (${off.slice(0, 3).map(s => `${s.who} ${(r.zero - s.y).toFixed(0)}px off`).join(', ')})` : ''}` };
}));
// One replay from the start, sampled every frame until it has ended and settled: how much of the
// plot's height the visible tips span, and how far the y axis moves per frame.
let camSamples = null, camAnims = null;
const camRun = async () => {
  if (camSamples) return camSamples;
  // On Trends itself (a run of only these checks left the page at the table, where the pills are not drawn: "no tips").
  await goto(pg, 'race'); await sleep(1500);
  await clickText(pg, 'Skip'); await sleep(300);
  await pg.evaluate(s => {
    window.__replaySpeed = s;
    // Every pill shake, tip pop and splash as it starts (a 4x shake lasts 75 ms, a frame or four): who, which, when, and
    // how far its keyframes reach (px across x for a shake, the scale for a pop).
    window.__anims = [];
    const orig = Element.prototype.animate;
    Element.prototype.animate = function (kf, opts) {
      const pill = this.matches?.('[data-pill]'), tip = this.dataset?.tip, splash = opts?.id === 'burst' && !this.previousElementSibling;
      if (pill || tip != null || splash) {
        const fs = parseFloat(getComputedStyle(this).fontSize), len = v => { const m = String(v ?? '').match(/(-?[\d.]+)(px|em)?/); return m ? Math.abs(+m[1]) * (m[2] === 'em' ? fs : 1) : 0; };
        const amp = Math.max(0, ...(Array.isArray(kf) ? kf : []).map(k => /pop/.test(opts?.id) ? +(String(k.transform).match(/scale\(([\d.]+)/)?.[1] ?? 1) : len(k.translate ?? String(k.transform ?? '').match(/translateX\(([^)]+)\)/)?.[1])));
        window.__anims.push({ at: performance.now(), id: opts?.id, amp, lead: splash && this.parentElement?.dataset.lead != null, name: splash ? this.parentElement?.dataset.burst : pill ? this.querySelector('[data-pill-name]')?.textContent : tip });
      }
      return orig.apply(this, arguments);
    };
  }, SPEED);
  const clicked = await clickText(pg, 'Replay');
  await pg.evaluate(() => { window.__replaySpeed = 1; }); // read once, by the click: later replays play at 1x
  if (!clicked) throw new Error('no Replay button');
  // Sample times are replay time (real ms x SPEED), so every window below is the same at any speed.
  await pg.evaluate(S => {
    const t0 = (window.__t0 = performance.now()), out = (window.__cam = []);
    const f = ft => {
      const plot = [...document.querySelectorAll('[data-plot]')].find(e => e.getBoundingClientRect().width > 0);
      if (plot) {
        const [top, h] = plot.dataset.plot.split(',').map(Number), [y0, y1] = plot.dataset.yRange.split(',').map(Number);
        const pills = [...plot.querySelectorAll('[data-pill]')];
        const tys = pills.filter(e => +e.style.opacity > 0.5).map(e => +e.dataset.ty);
        const ticks = [...plot.querySelectorAll('[data-y-tick]')].map(e => e.textContent);
        const name = e => e.querySelector('[data-pill-name]')?.textContent;
        out.push({
          // ft: the frame's own time (the rAF stamp every animation steps on), in replay ms. t is read after the frame's
          // render, which takes a varying share of a slow frame, so t's gaps are not the frame's.
          t: (performance.now() - t0) * S, ft: (ft - t0) * S, y0, y1, fit: plot.dataset.yFit, fill: tys.length > 1 ? (Math.max(...tys) - Math.min(...tys)) / h : null,
          out: tys.length ? Math.max(0, top - Math.min(...tys), Math.max(...tys) - top - h) : 0, labels: ticks.join(' '), nTicks: ticks.length,
          // The worst vertical overlap (px) between two y labels that show at all (fading ones too), and which.
          ylab: (() => {
            const ls = [...plot.querySelectorAll('svg text[text-anchor=end]')].map(e => {
              let o = 1; for (let n = e; n && n !== plot; n = n.parentElement) o *= +getComputedStyle(n).opacity;
              const r = e.getBoundingClientRect(); return { t: e.textContent, o, top: r.top, bottom: r.bottom };
            }).filter(l => l.o > 0.05 && l.bottom > l.top);
            let worst = 0, pair = '';
            for (let i = 0; i < ls.length; i++) for (let j = i + 1; j < ls.length; j++) {
              const ov = Math.min(ls[i].bottom, ls[j].bottom) - Math.max(ls[i].top, ls[j].top);
              if (ov > worst) [worst, pair] = [ov, `${ls[i].t}/${ls[j].t}`];
            }
            return { worst, pair, n: ls.length };
          })(),
          order: pills.slice().sort((a, b) => +a.dataset.rank - +b.dataset.rank).map(name).join('|'),
          emph: pills.filter(e => e.hasAttribute('data-emph')).map(name), lineEmph: plot.querySelectorAll('path[data-emph]').length,
          markers: [...plot.querySelectorAll('[data-overtake-marker]')].map(e => e.dataset.overtakeMarker),
          swaps: pills.filter(e => e.getAnimations().some(a => a.id === 'pill-swap' && a.playState === 'running')).map(name),
          playing: !!plot.querySelector('[data-race-clock]'), live: plot.dataset.live != null,
          vis: pills.filter(e => +e.style.opacity > 0.5).map(name),
          // Pills shaking now: which shake, and how far (px, any transform or translate) they sit off their place across x.
          shakes: pills.flatMap(e => {
            const a = e.getAnimations().find(a => /shake/.test(a.id) && a.playState === 'running');
            if (!a) return [];
            const cs = getComputedStyle(e), m = cs.transform.match(/matrix\(([^)]+)\)/);
            return [{ name: name(e), id: a.id, dx: (parseFloat(cs.translate) || 0) + (m ? +m[1].split(',')[4] : 0) }];
          }),
          // Line tips popping now (scaled up and back).
          pops: [...plot.querySelectorAll('[data-tip]')].filter(e => e.getAnimations().some(a => /pop/.test(a.id) && a.playState === 'running')).map(e => e.dataset.tip),
          // Overtake splashes on screen: which one, who, where (design units) and in what colour, beside the passer's pill.
          bursts: [...plot.querySelectorAll('[data-burst]')].map(b => {
            const pill = pills.find(e => name(e) === b.dataset.burst), dot = b.querySelector('span');
            return { id: b.dataset.n ?? b.dataset.burst, lead: b.dataset.lead != null, dots: b.childElementCount, size: dot ? parseFloat(getComputedStyle(dot).width) : 0, name: b.dataset.burst, x: +b.dataset.x, y: +b.dataset.y, color: dot && getComputedStyle(dot).backgroundColor, tx: pill ? +pill.dataset.tx : null, ty: pill ? +pill.dataset.ty : null, pillColor: pill && getComputedStyle(pill).borderTopColor };
          }),
          // How far (design px) any line's recent stretch (the last quarter of its drawn window) or tip lies outside the plot band.
          clip: (() => {
            const svg = plot.querySelector('svg'), x0 = +svg.querySelector('clipPath rect').getAttribute('x');
            const ls = [...svg.querySelectorAll('g[clip-path] > path[fill=none]:not([stroke-dasharray])')].map(p => ({ who: p.getAttribute('stroke'), q: (p.getAttribute('d') || '').split(/[ML]/).filter(Boolean).map(s => s.split(',').map(Number)) })).filter(l => l.q.length);
            const end = Math.max(...ls.map(l => l.q.at(-1)[0])), cut = x0 + 0.75 * (end - x0);
            let worst = 0, who = '', y0 = Infinity, y1 = -Infinity;
            for (const l of ls) for (const [px, py] of [...l.q.filter(q => q[0] >= cut), l.q.at(-1)]) {
              const d = Math.max(0, top - py, py - top - h);
              if (d > worst) [worst, who] = [d, `${l.who} at x ${px.toFixed(0)}`];
              [y0, y1] = [Math.min(y0, py), Math.max(y1, py)];
            }
            // span: how much of the plot's height the recent stretches and tips cover (the zoom onto them).
            return { worst, who, lines: ls.length, span: ls.length ? (y1 - y0) / h : null };
          })(),
        });
      }
      if (performance.now() - t0 < 63_000 / S) requestAnimationFrame(f);
    };
    requestAnimationFrame(f);
  }, SPEED);
  await sleep(63_500 / SPEED);
  camAnims = await pg.evaluate(S => window.__anims.map(a => ({ ...a, t: (a.at - window.__t0) * S })), SPEED);
  return (camSamples = await pg.evaluate(() => window.__cam));
};
const near = (ss, s) => ss.reduce((a, b) => (Math.abs(b.t - s * 1000) < Math.abs(a.t - s * 1000) ? b : a));
// A dynamic y axis (owner 2026-11-08: "its so hard to tell the true diff between each model so maybe a
// dynamic y axis will make those diffs much more apparent", pointing at Exa's chart). It replaces the
// steady axis (history-y-steady) and the one-third fill floor (history-y-fill): the axis follows the
// lines in view, narrowing as well as widening, so the pack fills the plot; it eases, never jumps.
// Since 2026-11-08 the lines' recent stretch is never clipped (history-no-recent-clip), so where a line ran
// beyond the tips lately (the leader's peak above its tip at rest) the zoom is judged on that stretch instead:
// the tips span ≥60% of the plot, or the recent stretches and tips span ≥80% (the axis hugs them, air aside).
main(() => check('history-y-dynamic', 'The y axis follows the lines in view: it moves in the replay (widens and narrows), the visible tips span ≥60% of the plot (or the recent stretches ≥80%) at 10 s, 30 s, 50 s and at rest, tips never leave the plot, and it eases (≤4% of its range per 60 Hz frame)', async () => {
  const all = await camRun(), ss = all.filter(s => s.t > 1000);
  const at = [10, 30, 50].map(s => near(ss, s)), rest = all.at(-1);
  let moved = 0, wider = 0, narrower = 0, worst = 0;
  for (let i = 2; i < ss.length; i++) {
    const r = ss[i].y1 - ss[i].y0, r0 = ss[i - 1].y1 - ss[i - 1].y0, eps = r * 1e-4;
    if (Math.abs(ss[i].y0 - ss[i - 1].y0) > eps || Math.abs(ss[i].y1 - ss[i - 1].y1) > eps) moved++;
    if (r > r0 + eps) wider++;
    if (r < r0 - eps) narrower++;
    // Per 60 Hz frame: a slow frame (a loaded machine), or the one after it, may carry more motion without being a jump.
    // Timed by the frames' own stamps (ft), as the axis steps: a sample read late in a slow frame's render and the next
    // read early made a full frame's step look like 1.6 of one (5.3-6.4% "per frame" at a steady 3.3%).
    const k = 16.7 / Math.max(16.7, ss[i].ft - ss[i - 1].ft, ss[i - 1].ft - ss[i - 2].ft);
    worst = Math.max(worst, (Math.abs(ss[i].y0 - ss[i - 1].y0) / r) * k, (Math.abs(ss[i].y1 - ss[i - 1].y1) / r) * k);
  }
  const outs = ss.filter(s => s.out > 2);
  const fills = [...at, rest].map(a => a.fill), spans = [...at, rest].map(a => a.clip.span);
  const zoomed = fills.every((f, i) => (f != null && f >= 0.6) || (spans[i] != null && spans[i] >= 0.8));
  const ok = ss.length > 100 && moved / ss.length >= 0.25 && wider > 0 && narrower > 0 && zoomed && !outs.length && worst <= 0.04;
  const pct = f => (f == null ? 'no tips' : `${(f * 100).toFixed(0)}%`);
  const both = i => `${pct(fills[i])} (recent ${pct(spans[i])})`;
  return { pass: ok, detail: `fill 10s ${both(0)}, 30s ${both(1)}, 50s ${both(2)}, rest ${both(3)}; axis moved in ${((moved / (ss.length || 1)) * 100).toFixed(0)}% of frames (${wider} wider, ${narrower} narrower), worst ${(worst * 100).toFixed(1)}% per frame; tips outside the plot in ${outs.length} frames` };
}));
// Y labels never overlap (orchestrator 2026-11-08, from the pages-flow worker: Trends y-axis labels overlapped mid-
// animation, "800/750"): when the gridlines' step changes, the old labels fade out as the new fade in; one on its way
// out gives way at once to a label it would touch. Checked in every frame of the replay, fading labels included.
main(() => check('history-y-labels-apart', 'No two Trends y-axis labels overlap in any frame of the replay, fading ones included', async () => {
  const ss = (await camRun()).filter(s => s.ylab), bad = ss.filter(s => s.ylab.worst > 1);
  const worst = ss.reduce((m, s) => (s.ylab.worst > m.ylab.worst ? s : m), ss[0]);
  return { pass: ss.length > 100 && !bad.length, detail: `${bad.length} of ${ss.length} frames with labels overlapping${bad.length ? `; worst ${worst.ylab.worst.toFixed(1)}px (${worst.ylab.pair}) at ${(worst.t / 1000).toFixed(1)} s` : ''}` };
}));
// Gaps readable: 6–8 labelled gridlines at rest, and at least 6 through nearly all of the replay.
main(() => check('history-y-gridlines', 'At least 6 labelled y gridlines (6–8 at rest, ≥6 in 90% of replay frames)', async () => {
  const ss = (await camRun()).filter(s => s.t > 1000);
  const ok6 = ss.filter(s => s.nTicks >= 6).length / (ss.length || 1);
  await clickText(pg, 'Skip'); await sleep(1500);
  const rest = await pg.evaluate(() => [...[...document.querySelectorAll('[data-plot]')].find(e => e.getBoundingClientRect().width > 0).querySelectorAll('[data-y-tick]')].map(e => e.textContent));
  return { pass: rest.length >= 6 && rest.length <= 8 && ok6 >= 0.9, detail: `at rest ${rest.length} [${rest.join(' ')}]; ≥6 in ${(ok6 * 100).toFixed(0)}% of replay frames` };
}));
// Every pill says its rank (1, 2, … top to bottom) and its value, so the gap to its neighbour is explicit.
main(() => check('history-pill-rank-value', 'Every Trends pill shows its rank (in order, top to bottom) and its current value', async () => {
  const r = await pg.evaluate(() => {
    const plot = [...document.querySelectorAll('[data-plot]')].find(e => e.getBoundingClientRect().width > 0);
    const pills = [...plot.querySelectorAll('[data-pill]')].filter(e => +e.style.opacity > 0.5).sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
    return pills.map(e => [e.querySelector('[data-pill-rank]')?.textContent, e.querySelector('[data-pill-name]')?.textContent, e.querySelector('[data-pill-value]')?.textContent]);
  });
  const bad = r.filter((p, i) => p[0] !== String(i + 1) || !/^[+−]?\d[\d,]*(\.\d+)?$/.test(p[2] ?? ''));
  return { pass: r.length > 1 && !bad.length, detail: bad.length ? `bad: ${JSON.stringify(bad.slice(0, 3))}` : r.map(p => `${p[0]} ${p[1]} ${p[2]}`).join(', ') };
}));
// Plain line labels (owner 2026-11-08: "the bubble wrap around each model in the trends graph. it doesn't feel like it
// fits"): each line ends in its rank, logo, name in the line's colour and value, with no border, fill or pill shape, and
// no two labels overlap.
main(() => check('trends-labels-plain', 'Trends line labels are plain (no border, background, shadow or pill radius), each still shows its rank, logo, name in its line\'s colour and value, and no two overlap', async () => {
  await clickText(pg, 'Skip'); await sleep(300);
  const r = await pg.evaluate(() => {
    const plot = [...document.querySelectorAll('[data-plot]')].find(e => e.getBoundingClientRect().width > 0);
    return [...plot.querySelectorAll('[data-pill]')].filter(e => +e.style.opacity > 0.5).map(e => {
      const cs = getComputedStyle(e), name = e.querySelector('[data-pill-name]'), rank = e.querySelector('[data-pill-rank]');
      const logo = rank?.nextElementSibling, tip = name && plot.querySelector(`[data-tip="${CSS.escape(name.textContent)}"]`), b = name?.getBoundingClientRect();
      return {
        name: name?.textContent, rank: rank?.textContent, value: e.querySelector('[data-pill-value]')?.textContent, logo: !!logo && logo.getBoundingClientRect().width > 4,
        border: Math.max(...['Top', 'Right', 'Bottom', 'Left'].map(s => parseFloat(cs[`border${s}Width`]) || 0)), radius: parseFloat(cs.borderTopLeftRadius) || 0,
        bg: cs.backgroundColor, shadow: cs.boxShadow, color: name && getComputedStyle(name).color, line: tip && getComputedStyle(tip).fill, top: b?.top, bottom: b?.bottom,
      };
    });
  });
  const bad = r.flatMap(l => [
    l.border > 0 && `${l.name} has a ${l.border}px border`, l.radius > 0 && `${l.name} is rounded (${l.radius}px)`,
    !/^(rgba\(0, 0, 0, 0\)|transparent)$/.test(l.bg) && `${l.name} is filled (${l.bg})`, l.shadow !== 'none' && `${l.name} has a shadow`,
    !/^\d+$/.test(l.rank ?? '') && `${l.name} has no rank`, !l.logo && `${l.name} has no logo`, !l.name && 'a label has no name',
    !/^[+−]?\d[\d,]*(\.\d+)?$/.test(l.value ?? '') && `${l.name} has no value`, l.color !== l.line && `${l.name} is ${l.color}, its line ${l.line}`,
  ].filter(Boolean));
  const ys = r.filter(l => l.top != null).sort((a, b) => a.top - b.top);
  const overlaps = ys.slice(1).filter((l, i) => l.top < ys[i].bottom - 0.5).map(l => l.name);
  if (overlaps.length) bad.push(`overlapping: ${overlaps.join(', ')}`);
  return { pass: r.length > 1 && !bad.length, detail: bad.length ? bad.slice(0, 5).join('; ') : `${r.length} plain labels: ${r.map(l => `${l.rank} ${l.name} ${l.value}`).join(', ')}` };
}));
// Replay time with the page's stalls taken out: a frame over 50 ms of real time (a loaded machine, another lane's work)
// counts as 50 ms, and inside such a frame the clock stops after its first 50 ms. The overtake checks time the chart's
// effects against the swap on this clock, so the chart is never charged for time the page could not run.
const effOf = ss => {
  const cap = 50 * SPEED, stall = [0];
  for (let i = 1; i < ss.length; i++) stall.push(stall[i - 1] + Math.max(0, ss[i].t - ss[i - 1].t - cap));
  return t => {
    let lo = 0, hi = ss.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (ss[m].t <= t) lo = m; else hi = m - 1; }
    return ss[lo].t - stall[lo] + Math.min(t - ss[lo].t, cap);
  };
};
// Every overtake the replay showed: a pill that moved above another between two frames (both there before and
// after) while it played (and was live); t in replay ms, `before` the frame before (the swap came after it). `lead`: the passer became #1. `vis`: either pill shows. `left`: replay
// ms until the replay ended (it clears what is still queued).
const overtakesOf = ss => {
  const end = ss.findLast(s => s.playing)?.t ?? 0, out = [];
  for (let i = 1; i < ss.length; i++) {
    // While it plays and no scene tween runs (the replay's first half second morphs from the resting chart: no overtakes).
    if (ss[i].order === ss[i - 1].order || !ss[i].live || !ss[i - 1].live) continue;
    const was = ss[i - 1].order.split('|'), is = ss[i].order.split('|'), pw = new Map(was.map((n, k) => [n, k]));
    is.forEach((a, ka) => is.slice(ka + 1).forEach(b => {
      if (pw.has(a) && pw.has(b) && pw.get(a) > pw.get(b)) out.push({ a, b, t: ss[i].t, before: ss[i - 1].t, lead: ka === 0 && was[0] !== a, vis: ss[i].vis.includes(a) || ss[i].vis.includes(b), left: end - ss[i].t });
    }));
  }
  return out;
};
// An overtake is obvious: the two pills swap with a slide, the passer's pill and line light up while
// the rest dim, and a marker shows the crossing; one highlight and ring at a time. Since 2026-11-08 the
// splash (history-overtake-burst) and the shake (history-overtake-shake) are back and no longer count here.
main(() => check('history-overtake', 'A rank change in the replay swaps the pills (slide), highlights the passer (pill and line) and marks the crossing; one highlight and ring at a time', async () => {
  const ss = await camRun();
  const starts = ss.filter((s, i) => s.markers.length && s.markers[0] !== ss[i - 1]?.markers[0]);
  const full = starts.filter(e => {
    const [a] = e.markers[0].split('|');
    const w = ss.filter(s => s.t >= e.t - 50 && s.t <= e.t + 400);
    return w.some(s => s.emph.includes(a) && s.lineEmph === 1) && w.some(s => s.swaps.includes(a));
  });
  const many = ss.filter(s => s.markers.length > 1 || s.emph.length > 1).length;
  const changes = ss.filter((s, i) => i && s.order !== ss[i - 1].order).length;
  return { pass: full.length >= 1 && !many, detail: `${starts.length} overtake events in ${((ss.at(-1)?.t ?? 0) / 1000).toFixed(0)} s (${changes} rank changes), ${full.length} with swap + highlight + marker; ${many} frames with two at once` };
}));
// The Arena-style overtake splash on every place change (owner 2026-11-08: "every time a place change happens in
// trends, why am I not seeing any shaking or anything? It doesn't look or feel the same as LMArena"): a burst in the
// passer's colour at its tip for every overtake with a pill on screen, at once or queued (150 ms apart) within 1 s;
// a tip that started splashing up to 200 ms before the swap (its dots still flying out) counts. At most 3 on screen. A lead
// change (a new #1) splashes bigger (more and larger dots). Where the two collide (the opening scramble: ~18 place
// changes in one second), the cap wins: an overtake may go without its own splash only while the layer is full
// (3 on screen in at least half the frames of that second) or the page stalled (a frame over 50 ms), for 15% of
// overtakes at most; no splash lasts over 1.2 s.
main(() => check('history-overtake-burst', 'Every overtake in the replay with a pill on screen splashes in the passer\'s colour at its tip (at once or queued within 1 s; the cap of 3 on screen wins in a crowd, for ≤15%), with the swap, highlight and ring; a lead change splashes bigger', async () => {
  const ss = await camRun(), eff = effOf(ss), ots = overtakesOf(ss).filter(o => o.vis && o.left >= 1000);
  const starts = ss.filter((s, i) => s.markers.length && s.markers[0] !== ss[i - 1]?.markers[0]);
  const bstarts = ss.flatMap((s, i) => s.bursts.filter(b => !ss[i - 1]?.bursts.some(c => c.id === b.id)).map(b => ({ ...b, t: s.t })));
  const went = camAnims.filter(a => a.id === 'burst'); // every splash as it started (the frames can miss a short one)
  const hit = o => went.some(b => b.name === o.a && eff(b.t) >= eff(o.before) - 210 && eff(b.t) - eff(o.t) <= 1000 && (!o.lead || b.lead));
  const full = o => { const w = ss.filter(s => s.t >= o.t && s.t <= o.t + 1000); return w.length > 0 && w.filter(s => s.bursts.length >= 3).length >= w.length / 2; };
  // A frame over 50 ms of real time around it (the queue's timers could not run, and it drops what waited a second): the
  // machine's doing, not the chart's.
  const stalled = o => ss.some((s, i) => i && s.t >= o.t - 100 && ss[i - 1].t <= o.t + 1000 && s.t - ss[i - 1].t > 50 * SPEED);
  const unhit = ots.filter(o => !hit(o)), capped = unhit.filter(full), stalls = unhit.filter(o => !full(o) && stalled(o));
  const missed = unhit.filter(o => !full(o) && !stalled(o)), excused = capped.length + stalls.length;
  // A splash that lingered would keep the layer full and excuse everything: each must be gone within 1.2 s (a lead's 800 ms, and frames).
  const seen = new Map(); for (const s of ss) for (const b of s.bursts) seen.set(b.id, [seen.get(b.id)?.[0] ?? eff(s.t), eff(s.t)]);
  const longest = Math.max(0, ...[...seen.values()].map(([a, z]) => z - a));
  const leads = ots.filter(o => o.lead);
  const good = starts.filter(e => {
    const [a] = e.markers[0].split('|');
    const w = ss.filter(s => s.t >= e.t - 50 && s.t <= e.t + 400);
    const cues = w.some(s => s.emph.includes(a) && s.lineEmph === 1) && w.some(s => s.swaps.includes(a));
    return cues && bstarts.some(b => b.name === a && Math.abs(b.t - e.t) <= 250);
  });
  const crowd = Math.max(0, ...ss.map(s => s.bursts.length));
  const offs = bstarts.filter(b => b.tx == null || Math.hypot(b.x - b.tx, b.y - b.ty) > 8 || b.color !== b.pillColor);
  const why = offs.slice(0, 3).map(b => `${b.name} at ${(b.t / 1000).toFixed(1)} s: ${b.tx == null ? 'no pill' : `${Math.hypot(b.x - b.tx, b.y - b.ty).toFixed(0)}px from its tip, ${b.color} vs ${b.pillColor}`}`).join(', ');
  const big = bstarts.filter(b => b.lead), small = bstarts.filter(b => !b.lead);
  const bigger = big.every(b => small.every(s => b.dots > s.dots && b.size > s.size));
  const miss = missed.slice(0, 3).map(o => `${o.a} past ${o.b}${o.lead ? ' (lead)' : ''} at ${(o.t / 1000).toFixed(1)} s, its splashes at ${went.filter(b => b.name === o.a && Math.abs(b.t - o.t) < 2000).map(b => `${((eff(b.t) - eff(o.t)) / 1000).toFixed(2)}${b.lead ? '*' : ''}`).join('/') || 'none'} s`).join(', ');
  return {
    pass: ots.length >= 1 && !missed.length && excused <= ots.length * 0.15 && longest <= 1200 && good.length >= 1 && crowd <= 3 && !offs.length && bigger && (!leads.length || big.length >= 1),
    detail: `${((ss.at(-1).t - eff(ss.at(-1).t)) / 1000).toFixed(1)} s of stalls taken out; ${ots.length} overtakes with a pill on screen (${leads.length} lead changes), ${went.length} splashes (${big.length} big, longest on screen ${longest.toFixed(0)} ms); ${ots.length - unhit.length} splashed within 1 s, ${capped.length} not while 3 were on screen (cap), ${stalls.length} not across a stalled frame, ${missed.length} missed${miss ? ` (${miss})` : ''}; ${good.length} of ${starts.length} ring events splash with swap + highlight; at most ${crowd} on screen; ${offs.length} off the tip or off colour${why ? ` (${why})` : ''}; lead splashes ${bigger ? 'bigger' : 'NOT bigger'} (${big[0]?.dots ?? '-'} vs ${small[0]?.dots ?? '-'} dots)`,
  };
}));
// LMArena's shake (owner 2026-11-08, same complaint): on every overtake with a pill on screen both pills shake
// across x (a few px, eased out) within 400 ms of the swap and the passer's tip pops (scales up and back); on a
// lead change the new #1's pill shakes harder. Each shake and pop is logged as it starts (at 4x a shake lasts a
// frame or four); the frames show the pills really move.
main(() => check('history-overtake-shake', 'Every overtake in the replay with a pill on screen shakes both pills across x within 400 ms and pops the passer\'s tip; a lead change shakes the new #1 harder', async () => {
  const ss = await camRun(), eff = effOf(ss), ots = overtakesOf(ss).filter(o => o.vis && o.left >= 400), an = camAnims;
  // From a frame before the swap is seen (the frame that commits it may come first) to 400 ms after, stalls taken out.
  const near = (o, n, f) => an.some(a => a.name === n && eff(a.t) - eff(o.t) >= -150 && eff(a.t) - eff(o.t) <= 400 && f(a));
  const shook = (o, n, lead) => near(o, n, a => /shake/.test(a.id) && a.amp >= 1 && (!lead || a.id === 'pill-shake-lead'));
  const why = o => [!shook(o, o.a, o.lead) && (o.lead ? 'no lead shake' : 'passer still'), !shook(o, o.b) && 'passed still', !near(o, o.a, a => /pop/.test(a.id) && a.amp >= 1.2) && 'no tip pop'].filter(Boolean);
  const bad = ots.filter(o => why(o).length), leads = ots.filter(o => o.lead);
  const amps = id => an.filter(a => a.id === id).map(a => a.amp);
  const [norm, lead] = [amps('pill-shake'), amps('pill-shake-lead')];
  const harder = !leads.length || (lead.length && Math.min(...lead) > Math.max(...norm) * 1.4);
  const seen = id => Math.max(0, ...ss.flatMap(s => s.shakes.filter(k => k.id === id).map(k => Math.abs(k.dx))));
  const moves = seen('pill-shake') >= 1 && (!leads.length || seen('pill-shake-lead') >= 1);
  const list = bad.slice(0, 3).map(o => `${o.a} past ${o.b} at ${(o.t / 1000).toFixed(1)} s: ${why(o).join(', ')}`).join('; ');
  // How long the machine's frames last (real ms): a shake shorter than a frame is never drawn moved.
  const gaps = ss.slice(1).map((x, i) => (x.t - ss[i].t) / SPEED).sort((a, b) => a - b), frameMs = gaps[gaps.length >> 1] ?? 0;
  return {
    pass: ots.length >= 1 && !bad.length && harder && moves,
    detail: `frames ${frameMs.toFixed(0)} ms (median, the lead shake ${(380 / SPEED).toFixed(0)} ms at ${SPEED}x (CumulativeChart's LEAD_SHAKE)); ${((ss.at(-1).t - eff(ss.at(-1).t)) / 1000).toFixed(1)} s of stalls taken out; ${ots.length} overtakes with a pill on screen (${leads.length} lead changes); ${an.filter(a => /shake/.test(a.id)).length} shakes, ${an.filter(a => /pop/.test(a.id)).length} tip pops; ${bad.length} without both shakes and the pop${list ? ` (${list})` : ''}; shakes reach ${Math.max(0, ...norm).toFixed(1)}px, lead ${lead.length ? Math.min(...lead).toFixed(1) : '-'}px; seen in frames up to ${seen('pill-shake').toFixed(1)}px and ${seen('pill-shake-lead').toFixed(1)}px`,
  };
}));
// The y axis never clips the lines' recent stretch (owner 2026-11-08: "the end graph at the end cuts off part
// of the line for mistral"): at rest and through the replay, every line's last quarter and every tip lie
// inside the plot band (2px for the clip's own margin); only older history may be clamped at the edge.
main(() => check('history-no-recent-clip', 'No line\'s recent stretch (last quarter of the window) or tip lies outside the plot, at rest and at 10, 20, 30, 40 and 50 s of the replay', async () => {
  const all = await camRun(), ss = all.filter(s => s.t > 1000);
  const at = [...[10, 20, 30, 40, 50].map(s => ({ when: `${s}s`, s: near(ss, s) })), { when: 'rest', s: all.at(-1) }];
  const bad = at.filter(a => !a.s.clip.lines || a.s.clip.worst > 2);
  const frames = ss.filter(s => s.clip.worst > 2).length, worst = ss.reduce((m, s) => (s.clip.worst > m.clip.worst ? s : m), ss[0]);
  return { pass: !bad.length, detail: `${bad.length ? bad.map(a => `${a.when}: ${a.s.clip.worst.toFixed(0)}px out (${a.s.clip.who})`).join('; ') : 'rest and 10–50 s clear'}; ${frames} of ${ss.length} replay frames over 2px, worst ${worst.clip.worst.toFixed(1)}px at ${(worst.t / 1000).toFixed(1)} s` };
}));
// The pill column is for pills only (owner 2026-11-08: "why is the x axis and graph lines going beyond the left
// side of each model name in the trend graph ... the right side of trends where all the model names are should be
// cleared for model names only"): gridlines, axes, ticks, lines, markers and splashes stop at the plot's right edge,
// left of the pills. Measured on the opened card at rest and every frame from 8 s to 40 s of the replay (after the
// first seconds, when the tips are still growing toward the column), at 1440x900 and 1728x1117.
group(() => check('history-pill-column-clear', 'Nothing but pills and their leaders right of the leftmost pill: no gridline, axis, tick, line, marker or splash, at rest and through the replay, at 1440x900 and 1728x1117', async () => {
  const bad = [], seen = [];
  for (const [w, h] of [[1440, 900], [1728, 1117]]) {
    const p = await pageAt(w, h, 'race');
    try {
      await clickCenter(p, '#race-panel'); await sleep(1500);
      await p.evaluate(() => {
        // How far (px) anything drawn in the plot reaches past the leftmost visible pill's left edge.
        window.__over = () => {
          const plot = [...document.querySelectorAll('[data-plot]')].find(e => e.getBoundingClientRect().width > 0);
          const pills = [...plot.querySelectorAll('[data-pill]')].filter(e => +e.style.opacity > 0.5);
          if (!pills.length) return null;
          // Each pill's resting place (an overtake's shake moves it across x for 300 ms; the column stays where it rests).
          const rest = e => { const b = e.offsetParent, r = b.getBoundingClientRect(); return r.left + e.offsetLeft * (r.width / b.offsetWidth); };
          const edge = Math.min(...pills.map(rest));
          const op = e => { let o = 1; for (let n = e; n && n !== plot; n = n.parentElement) o *= +getComputedStyle(n).opacity; return o; };
          const els = [...plot.querySelectorAll('svg line, svg path:not([data-leader]), svg circle, svg text, [data-burst] > span')];
          let worst = 0, who = '';
          for (const e of els) {
            const r = e.getBoundingClientRect();
            if (r.width + r.height === 0 || op(e) < 0.05 || r.right - edge <= worst) continue;
            worst = r.right - edge; who = `${e.tagName}${e.dataset?.xTick !== undefined ? ' x tick ' + e.textContent : ''}${e.getAttribute('stroke') ? ' ' + e.getAttribute('stroke') : ''}`;
          }
          return { worst, who };
        };
      });
      await clickText(p, 'Skip'); await sleep(1500);
      const rest = await p.evaluate(() => window.__over());
      await p.evaluate(s => { window.__replaySpeed = s; }, SPEED);
      if (!(await clickText(p, 'Replay'))) { bad.push(`${w}x${h}: no Replay`); continue; }
      const run = await p.evaluate(S => new Promise(res => {
        const t0 = performance.now(); let worst = { worst: 0, who: '', t: 0 }, n = 0;
        const f = () => {
          const t = (performance.now() - t0) * S; // replay time
          if (t > 8000) { const o = window.__over(); if (o) { n++; if (o.worst > worst.worst) worst = { ...o, t }; } }
          if (t < 40000) requestAnimationFrame(f); else res({ ...worst, n });
        };
        requestAnimationFrame(f);
      }), SPEED);
      if (!rest) bad.push(`${w}x${h}: no pills at rest`);
      else if (rest.worst > 0.5) bad.push(`${w}x${h} at rest: ${rest.who} ${rest.worst.toFixed(0)}px into the pill column`);
      if (!run.n) bad.push(`${w}x${h}: no replay frames sampled`);
      else if (run.worst > 0.5) bad.push(`${w}x${h} at ${(run.t / 1000).toFixed(1)} s: ${run.who} ${run.worst.toFixed(0)}px into the pill column`);
      seen.push(`${w}x${h}: clear at rest and in ${run.n} replay frames (8–40 s)`);
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : seen.join('; ') };
}));
// The filter bar breathes (owner 2026-11-08: "The filters on trends: make them a bit more spacey ... it just feels a little
// cluttered at the top"): 24px between groups on a row, every control (a tray or a chip) the same height, each name level
// with its control's first row, and fewer rows than before: it was 5 rows of controls at 1440x900 (Family's tray wrapped)
// and 4 at 1728x1117.
group(() => check('history-filters-spacing', 'The Trends card\'s filter bar: 24px between groups, every control the same height, each name level with its control, at most 4 rows at 1440x900 and 3 at 1728x1117 (was 5 and 4)', async () => {
  const bad = [], seen = [];
  for (const [w, h, most] of [[1440, 900, 4], [1728, 1117, 3]]) {
    const p = await pageAt(w, h, 'race');
    try {
      await clickCenter(p, '#race-panel'); await sleep(1500);
      const r = await p.evaluate(() => {
        const bar = [...document.querySelectorAll('.flex-wrap')].find(e => e.textContent.startsWith('Metric') && e.getBoundingClientRect().width > 0);
        if (!bar) return null;
        const groups = [...bar.children].map(e => e.getBoundingClientRect());
        // Gaps in layout px, as history-type: from md the stats draw at one zoom (StatsSections' WIDE), so the bar's 24px
        // is drawn 24 x the zoom (owner, 2026-11-15: one scale for the whole stats layout).
        const z = bar.currentCSSZoom ?? 1;
        const gaps = groups.slice(1).flatMap((g, i) => (Math.abs(g.top - groups[i].top) < 2 ? [(g.left - groups[i].right) / z] : []));
        // The controls: boxes with a background of their own (trays and chips), not the buttons inside a tray.
        const all = [...bar.querySelectorAll('*')], bg = e => !/^(rgba\(0, 0, 0, 0\)|transparent)$/.test(getComputedStyle(e).backgroundColor);
        const ctrls = all.filter(e => bg(e) && !all.some(a => a !== e && a.contains(e) && bg(a)) && e.getBoundingClientRect().width > 0);
        const heights = [...new Set(ctrls.map(e => e.getBoundingClientRect().height.toFixed(1)))];
        const rows = [...new Set(ctrls.map(e => Math.round(e.getBoundingClientRect().top / 4)))].length;
        // Each group's name against its first control.
        const level = [...bar.children].flatMap(f => {
          const name = f.querySelector(':scope > span'), c = ctrls.find(e => f.contains(e));
          if (!name || !c) return [];
          const a = name.getBoundingClientRect(), b = c.getBoundingClientRect();
          return [{ name: name.textContent, off: (a.top + a.bottom) / 2 - (b.top + b.bottom) / 2 }];
        });
        return { gaps, heights, rows, level, n: ctrls.length, z };
      });
      if (!r) { bad.push(`${w}x${h}: no filter bar`); continue; }
      const offGap = r.gaps.filter(g => Math.abs(g - 24) > 1), offLevel = r.level.filter(l => Math.abs(l.off) > 1);
      if (offGap.length) bad.push(`${w}x${h}: gaps ${r.gaps.map(g => g.toFixed(0)).join(', ')}px`);
      if (r.heights.length !== 1) bad.push(`${w}x${h}: control heights ${r.heights.join(', ')}px`);
      if (r.rows > most) bad.push(`${w}x${h}: ${r.rows} rows (at most ${most})`);
      if (offLevel.length) bad.push(`${w}x${h}: ${offLevel.map(l => `${l.name} ${l.off.toFixed(1)}px off its control`).join(', ')}`);
      seen.push(`${w}x${h}: ${r.rows} rows, gaps ${[...new Set(r.gaps.map(g => g.toFixed(0)))].join('/')}px at zoom ${r.z.toFixed(3)}, ${r.n} controls all ${r.heights.join('/')}px`);
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : seen.join('; ') };
}));
// Trends zoom (owner 2026-11-08: "is there a way we can include a zoom feature like if people zoom into the trends they can
// zoom into the graph?"). The opened card's hands axis [x0, x1], read off its first and last x tick, its plot area in
// page px, its Reset zoom button and race clock, and the page's scroll; `y` is a point 45% down the plot.
const zoomState = p => p.evaluate(() => {
  const plot = [...document.querySelectorAll('[data-plot]')].find(e => e.getBoundingClientRect().width > 0), r = plot.getBoundingClientRect();
  const k = r.width / plot.querySelector('svg').viewBox.baseVal.width, clip = plot.querySelector('clipPath rect'), [cl, cw] = [+clip.getAttribute('x'), +clip.getAttribute('width')];
  const ts = [...plot.querySelectorAll('[data-x-tick]')].map(e => [+e.textContent.replace(/,/g, ''), +e.getAttribute('x')]).sort((a, b) => a[0] - b[0]);
  const per = ts.length > 1 ? (ts.at(-1)[1] - ts[0][1]) / (ts.at(-1)[0] - ts[0][0]) : NaN, x0 = ts.length > 1 ? ts[0][0] - (ts[0][1] - cl) / per : NaN; // design px per hand
  const reset = [...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Reset zoom' && b.getBoundingClientRect().width > 0);
  const scrolled = [...document.querySelectorAll('*')].reduce((s, e) => s + e.scrollTop, 0); // the page's scroll and every scroller's
  return { x0, x1: x0 + cw / per, left: r.left + cl * k, w: cw * k, y: r.top + r.height * 0.45, reset, clock: !!plot.querySelector('[data-race-clock]'), scrolled, scale: visualViewport.scale };
});
// A pinch in Chrome or Firefox (a wheel with ctrlKey; ⌘ on a Mac works the same) at a fraction `f` across the plot.
const ctrlWheel = async (p, s, f, dy, n) => {
  await p.mouse.move(s.left + f * s.w, s.y); await p.keyboard.down('Control');
  for (let i = 0; i < n; i++) { await p.mouse.wheel({ deltaY: dy }); await sleep(30); }
  await p.keyboard.up('Control'); await sleep(900);
};
group(() => check('trends-zoom', 'In the opened Trends card a pinch or ctrl+wheel over the plot narrows the hands axis around the pointer (no page zoom), a drag pans it, and double-click, Reset zoom or a Hands preset restore every hand; a zoom over the replay ends it; zoomed into the first hands at rest, every line point and the hover readout\'s dots lie inside the plot band; a plain wheel over the chart still moves the page', async () => {
  const p = await pageAt(1440, 900, 'race'), bad = [], seen = [];
  try {
    await clickCenter(p, '#race-panel'); await sleep(1500);
    await clickText(p, 'Skip'); await sleep(1200);
    // Every wheel event as the page saw it once handled: a ctrl+wheel the chart took is cancelled (no browser zoom).
    await p.evaluate(() => { window.__wheels = []; addEventListener('wheel', e => window.__wheels.push({ ctrl: e.ctrlKey, cancelled: e.defaultPrevented })); });
    const full = await zoomState(p), all = full.x1 - full.x0, near = (s, a, b) => Math.abs(s.x0 - a) <= all * 0.01 && Math.abs(s.x1 - b) <= all * 0.01;
    if (!Number.isFinite(all) || all <= 0) return { pass: false, detail: 'no hands axis on the plot (fewer than two x ticks)' };
    const atPointer = s => s.x0 + 0.7 * (s.x1 - s.x0);
    await ctrlWheel(p, full, 0.7, -40, 5);
    const z = await zoomState(p), w = z.x1 - z.x0, wheels = await p.evaluate(() => window.__wheels);
    if (!(w < all * 0.6)) bad.push(`ctrl+wheel left ${w.toFixed(0)} of ${all.toFixed(0)} hands`);
    if (Math.abs(atPointer(z) - atPointer(full)) > all * 0.01) bad.push(`the hand under the pointer moved from ${atPointer(full).toFixed(0)} to ${atPointer(z).toFixed(0)}`);
    if (!wheels.length || wheels.some(e => e.ctrl && !e.cancelled)) bad.push(`${wheels.filter(e => !e.cancelled).length} of ${wheels.length} ctrl+wheel events left to the browser (page zoom)`);
    if (z.scrolled !== full.scrolled) bad.push('the page scrolled');
    if (!z.reset) bad.push('no Reset zoom while zoomed');
    seen.push(`ctrl+wheel: ${full.x0.toFixed(0)}–${full.x1.toFixed(0)} → ${z.x0.toFixed(0)}–${z.x1.toFixed(0)}`);
    // A drag 20% of the plot to the left shows later hands, at the same width.
    await p.mouse.move(z.left + 0.5 * z.w, z.y); await p.mouse.down();
    await p.mouse.move(z.left + 0.3 * z.w, z.y, { steps: 8 }); await p.mouse.up(); await sleep(300);
    const d = await zoomState(p), shift = d.x0 - z.x0;
    if (Math.abs(shift - 0.2 * w) > 0.03 * w || Math.abs(d.x1 - d.x0 - w) > 0.5) bad.push(`a drag moved the window ${shift.toFixed(1)} hands (want ${(0.2 * w).toFixed(1)}), width ${w.toFixed(1)} → ${(d.x1 - d.x0).toFixed(1)}`);
    seen.push(`drag: → ${d.x0.toFixed(0)}–${d.x1.toFixed(0)}`);
    // Double-click, Reset zoom and a Hands preset (the one already on) each bring back every hand.
    await p.mouse.click(d.left + 0.5 * d.w, d.y, { count: 2 }); await sleep(900);
    const dbl = await zoomState(p);
    if (!near(dbl, full.x0, full.x1) || dbl.reset) bad.push(`double-click left ${dbl.x0.toFixed(0)}–${dbl.x1.toFixed(0)}${dbl.reset ? ' and Reset zoom' : ''}`);
    await ctrlWheel(p, dbl, 0.4, -40, 4);
    if (!(await zoomState(p)).reset) bad.push('no Reset zoom after the second zoom');
    await clickText(p, 'Reset zoom'); await sleep(900);
    const rs = await zoomState(p);
    if (!near(rs, full.x0, full.x1) || rs.reset) bad.push(`Reset zoom left ${rs.x0.toFixed(0)}–${rs.x1.toFixed(0)}${rs.reset ? ' and its button' : ''}`);
    await ctrlWheel(p, rs, 0.4, -40, 4);
    await p.evaluate(() => [...document.querySelectorAll('[role=group][aria-label="Hands shown"] button')].find(b => b.getAttribute('aria-pressed') === 'true')?.click()); await sleep(900);
    const pr = await zoomState(p);
    if (!near(pr, full.x0, full.x1)) bad.push(`the Hands preset left ${pr.x0.toFixed(0)}–${pr.x1.toFixed(0)}`);
    // A zoom over the replay ends it (as Skip would) and zooms the resting chart.
    if (!(await clickText(p, 'Replay'))) bad.push('no Replay');
    await sleep(1500);
    const playing = (await zoomState(p)).clock;
    await ctrlWheel(p, pr, 0.5, -40, 5);
    const rz = await zoomState(p);
    if (!playing || rz.clock || !(rz.x1 - rz.x0 < all * 0.9)) bad.push(`a zoom over the replay: ${!playing ? 'it was not playing' : rz.clock ? 'it kept playing' : `${(rz.x1 - rz.x0).toFixed(0)} hands shown`}`);
    await p.mouse.click(rz.left + 0.5 * rz.w, rz.y, { count: 2 }); await sleep(900);
    // Review 3, findings 9 and 10: zoomed into the first hands at rest, the y axis fits that stretch: every line point is
    // inside the plot band (a point past it is cut by the clip; one held at the edge is inside), and the hover readout's
    // dots too (they were drawn in the margins, over the x tick labels).
    const z0 = await zoomState(p);
    await ctrlWheel(p, z0, 0.02, -40, 14); await sleep(1500);
    const ze = await zoomState(p);
    if (!(ze.x1 - ze.x0 < all * 0.35)) bad.push(`zooming into the first hands left ${(ze.x1 - ze.x0).toFixed(0)} of ${all.toFixed(0)} hands`);
    await p.mouse.move(ze.left + 0.3 * ze.w, ze.y); await sleep(600);
    const band = await p.evaluate(() => {
      const plot = [...document.querySelectorAll('[data-plot]')].find(e => e.getBoundingClientRect().width > 0), c = plot.querySelector('clipPath rect');
      const top = +c.getAttribute('y') + 2, bot = top + +c.getAttribute('height') - 4, out = [];
      let n = 0;
      for (const path of plot.querySelectorAll('g[clip-path] path[fill="none"]')) {
        const v = (path.getAttribute('d') || '').match(/-?\d*\.?\d+(?:e-?\d+)?/g)?.map(Number) ?? [];
        for (let i = 1; i < v.length; i += 2) { n++; if (v[i] < top - 0.5 || v[i] > bot + 0.5) out.push(v[i].toFixed(1)); }
      }
      const dots = [...plot.querySelectorAll('g[pointer-events="none"] circle')].map(e => +e.getAttribute('cy')), dotsOut = dots.filter(y => y < top - 0.5 || y > bot + 0.5);
      return { top, bot, n, out: out.length, sample: out.slice(0, 4), dots: dots.length, dotsOut: dotsOut.map(y => y.toFixed(1)) };
    });
    if (!band.n) bad.push('zoomed: no line points read');
    if (band.out) bad.push(`zoomed into hands ${ze.x0.toFixed(0)}–${ze.x1.toFixed(0)}: ${band.out} of ${band.n} line points outside the plot band ${band.top.toFixed(0)}–${band.bot.toFixed(0)} (${band.sample.join(', ')})`);
    if (!band.dots) bad.push('zoomed: no hover readout dots');
    else if (band.dotsOut.length) bad.push(`zoomed: ${band.dotsOut.length} readout dots outside the plot band (${band.dotsOut.join(', ')})`);
    seen.push(`zoomed into ${ze.x0.toFixed(0)}–${ze.x1.toFixed(0)}: ${band.n} line points and ${band.dots} dots inside`);
    await p.mouse.click(ze.left + 0.5 * ze.w, ze.y, { count: 2 }); await sleep(900);
    // Review 4, finding 12: at rest, unzoomed, an old hand's readout has values past the recent fit, so its dots are held
    // at the plot's edge: at least one dot there (the clamp is used: without it that dot falls in the margin), all inside.
    const rest = await zoomState(p);
    let edge = null;
    for (const f of [0.15, 0.1, 0.05, 0.2, 0.25]) {
      await p.mouse.move(rest.left + f * rest.w, rest.y); await sleep(500);
      const r = await p.evaluate(() => {
        const plot = [...document.querySelectorAll('[data-plot]')].find(e => e.getBoundingClientRect().width > 0), c = plot.querySelector('clipPath rect');
        const top = +c.getAttribute('y') + 2, bot = top + +c.getAttribute('height') - 4;
        const dots = [...plot.querySelectorAll('g[pointer-events="none"] circle')].map(e => +e.getAttribute('cy'));
        return { n: dots.length, at: dots.filter(y => Math.abs(y - top) < 0.5 || Math.abs(y - bot) < 0.5).length, out: dots.filter(y => y < top - 0.5 || y > bot + 0.5).map(y => y.toFixed(1)) };
      });
      if (r.out.length) bad.push(`at rest, ${(f * 100).toFixed(0)}% across: ${r.out.length} readout dots outside the plot band (${r.out.join(', ')})`);
      if (r.at) { edge = { f, ...r }; break; }
    }
    if (!edge) bad.push('at rest, no old hand\'s readout reached past the axis (the dot clamp not tested)');
    else seen.push(`at rest ${(edge.f * 100).toFixed(0)}% across: ${edge.at} of ${edge.n} dots held at the edge`);
    // A plain wheel over the plot pages as everywhere (Trends to Profiles) and leaves the axis alone.
    const before = await zoomState(p);
    await p.mouse.move(before.left + 0.5 * before.w, before.y); await p.mouse.wheel({ deltaY: 100 }); await sleep(1800);
    const axis = await zoomState(p);
    if (Math.abs(axis.scrolled - before.scrolled) < 50) bad.push('a plain wheel over the plot did not move the page');
    if (!near(axis, full.x0, full.x1)) bad.push(`a plain wheel changed the axis to ${axis.x0.toFixed(0)}–${axis.x1.toFixed(0)}`);
    seen.push(`plain wheel: page moved ${(axis.scrolled - before.scrolled).toFixed(0)}px`);
    // Review 5, findings 2, 3 and 7: in Chips (no early hands held back) a zoom fits the stretch zoomed into whole: no line
    // point is outside the plot band or held on its edge (the fit's 8% of air keeps every fitted point off it; a point on
    // the edge is one drawn flat there, off its readout). A clamp of every zoomed point made the band rule above vacuous.
    // Back to the opened card (the plain wheel paged on to Profiles), at rest: bb/100 zoomed past every model's early
    // hands (fitAt), then Chips.
    await goto(p, 'race'); await sleep(1500);
    if (!(await zoomState(p).catch(() => null))?.w) { await clickCenter(p, '#race-panel'); await sleep(1500); }
    for (const metric of ['bb/100', 'Chips']) {
      await p.evaluate(metric => [...document.querySelectorAll('[role=group][aria-label=Metric] button')].find(b => b.textContent.trim() === metric && b.getBoundingClientRect().width > 0)?.click(), metric); await sleep(1500);
      await clickText(p, 'Skip').catch(() => {}); await sleep(1200);
      for (const [f, n] of (metric === 'Chips' ? [[0.1, 3], [0.35, 3], [0.6, 3], [0.85, 3], [0.35, 6], [0.65, 6]] : [[0.35, 3], [0.6, 3], [0.85, 3], [0.65, 6]])) {
        const s0 = await zoomState(p);
        await ctrlWheel(p, s0, f, -40, n); await sleep(1500);
        const zc = await zoomState(p);
        // The stretch the zoom fits whole: from a quarter of the window from its right end at every hand to all of it
        // as it narrows (0.75 x its share of every hand, from its left end). A point there must be inside; anywhere,
        // two points in a row on the same edge are a run drawn flat there.
        const from = 0.75 * Math.min(1, (zc.x1 - zc.x0) / all);
        const e = await p.evaluate(from => {
          const plot = [...document.querySelectorAll('[data-plot]')].find(e => e.getBoundingClientRect().width > 0), c = plot.querySelector('clipPath rect');
          const top = +c.getAttribute('y') + 2, bot = top + +c.getAttribute('height') - 4, cut = +c.getAttribute('x') + from * +c.getAttribute('width');
          const at = y => (Math.abs(y - top) < 0.5 ? 1 : Math.abs(y - bot) < 0.5 ? 2 : 0);
          let n = 0, edge = 0, out = 0;
          for (const path of plot.querySelectorAll('g[clip-path] path[fill="none"]')) {
            const v = (path.getAttribute('d') || '').match(/-?\d*\.?\d+(?:e-?\d+)?/g)?.map(Number) ?? [];
            for (let i = 1; i < v.length; i += 2) {
              n++;
              if (at(v[i]) && i > 2 && at(v[i - 2]) === at(v[i])) edge++;
              else if (v[i - 1] >= cut + 0.5 && (v[i] < top - 0.5 || v[i] > bot + 0.5)) out++;
            }
          }
          return { n, edge, out };
        }, from);
        if (!zc.reset || !e.n) bad.push(`${metric} zoom at ${f * 100}%: ${!zc.reset ? 'did not zoom' : 'no line points read'}`);
        else if (e.edge || e.out) bad.push(`${metric} zoomed into hands ${zc.x0.toFixed(0)}–${zc.x1.toFixed(0)}: ${e.edge} of ${e.n} line points in flat runs on the plot's edge, ${e.out} of the stretch it fits whole outside it`);
        else seen.push(`${metric} zoomed into ${zc.x0.toFixed(0)}–${zc.x1.toFixed(0)}: ${e.n} points inside, none on the edge`);
        await p.mouse.click(zc.left + 0.5 * zc.w, zc.y, { count: 2 }); await sleep(900);
      }
    }
  } finally { await p.close(); }
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : seen.join('; ') };
}));
// Review 4, finding 8: the first small step of a pinch-in on the resting Trends card keeps the pack as tall as it was
// (its recent quarter fitted, the window's early rate swings trimmed), not flattened by the early hands' extremes.
group(() => check('trends-pinch-keeps-pack', 'At 1440x900 in the opened Trends card at rest, one small ctrl+wheel step in (a pinch\'s first event) keeps the lines\' recent quarter at least 90% as tall on the plot as before, and holds no more points on the plot\'s edge', async () => {
  const p = await pageAt(1440, 900, 'race');
  try {
    await clickCenter(p, '#race-panel'); await sleep(1500);
    await clickText(p, 'Skip'); await sleep(1500);
    const spread = () => p.evaluate(() => {
      const plot = [...document.querySelectorAll('[data-plot]')].find(e => e.getBoundingClientRect().width > 0), c = plot.querySelector('clipPath rect');
      const [cl, cw] = [+c.getAttribute('x'), +c.getAttribute('width')], ys = [];
      for (const path of plot.querySelectorAll('g[clip-path] path[fill="none"]:not([stroke-dasharray])')) {
        const v = (path.getAttribute('d') || '').match(/-?\d*\.?\d+(?:e-?\d+)?/g)?.map(Number) ?? [];
        for (let i = 0; i + 1 < v.length; i += 2) if (v[i] >= cl + 0.75 * cw && v[i] <= cl + cw) ys.push(v[i + 1]);
      }
      // And the points held on the plot's edge, anywhere, per line (review 5, finding 4: a step must not draw new flat
      // runs there).
      const top = +c.getAttribute('y') + 2, bot = top + +c.getAttribute('height') - 4;
      const per = {};
      for (const path of plot.querySelectorAll('g[clip-path] path[fill="none"]')) {
        const v = (path.getAttribute('d') || '').match(/-?\d*\.?\d+(?:e-?\d+)?/g)?.map(Number) ?? [], k = `${path.getAttribute('stroke')}${path.getAttribute('stroke-dasharray') ? ' ev' : ''}`;
        for (let i = 0; i + 1 < v.length; i += 2) if (v[i] >= cl && v[i] <= cl + cw && (Math.abs(v[i + 1] - top) < 0.5 || Math.abs(v[i + 1] - bot) < 0.5)) per[k] = (per[k] ?? 0) + 1;
      }
      const edge = Object.values(per).reduce((a, b) => a + b, 0);
      return { n: ys.length, h: ys.length ? Math.max(...ys) - Math.min(...ys) : 0, plot: +c.getAttribute('height'), edge, per };
    });
    const a = await spread(), s = await zoomState(p);
    if (!a.n || a.h < 5) return { pass: false, detail: `at rest the recent quarter has ${a.n} points ${a.h.toFixed(0)} tall (nothing tested)` };
    await ctrlWheel(p, s, 0.5, -3, 1); await sleep(1500);
    const z = await zoomState(p), b = await spread();
    if (!z.reset) return { pass: false, detail: 'one ctrl+wheel step did not zoom (nothing tested)' };
    const ratio = b.h / a.h;
    // Each line's first hands (before it has RATE_FROM) are held at the edge, drawn at the chart's samples (a step of the
    // window's hands / SAMPLES): a narrower window samples them more densely, so one sample more there on a line is the
    // grid, not a new run (the step's own 1.5% narrowing moved the total 14 -> 17 with the fit 3% wider, clamping less).
    const grown = Object.entries(b.per).filter(([k, v]) => v > (a.per[k] ?? 0) + 1).map(([k, v]) => `${k} ${a.per[k] ?? 0} → ${v}`);
    const detail = `hands ${s.x0.toFixed(0)}–${s.x1.toFixed(0)} → ${z.x0.toFixed(0)}–${z.x1.toFixed(0)}: the recent quarter ${a.h.toFixed(0)} → ${b.h.toFixed(0)} of ${a.plot.toFixed(0)} design px (${(ratio * 100).toFixed(0)}%); points on the plot's edge ${a.edge} → ${b.edge}${grown.length ? `, more than a sample more on ${grown.join(', ')}` : ', none more than a sample more on any line'}`;
    // Review 5, finding 4: a 3% step moves the fit by about as much (90%, not 60%), and draws no new runs on the edge.
    return { pass: ratio >= 0.9 && !grown.length, detail };
  } finally { await p.close(); }
}));
// The same on a touch screen: two fingers pinch the plot's hands axis (never the page); one finger keeps scrolling the page.
group(() => check('trends-zoom-touch', 'On a phone (390x844, touch) a two-finger pinch on the opened Trends plot zooms its hands axis, not the page; a one-finger swipe on it scrolls the page', async () => {
  const p = await newPage(), bad = [];
  try {
    await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    await p.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 }); await waitStats(p); await sleep(3000);
    await goto(p, 'race'); await sleep(1500);
    const c = await rect(p, '#race-panel');
    await p.touchscreen.tap(c.l + c.w / 2, c.t + c.h / 2); await sleep(2000);
    await clickText(p, 'Skip'); await sleep(1200);
    const cdp = await p.target().createCDPSession(), touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
    const s0 = await zoomState(p), all = s0.x1 - s0.x0;
    if (!Number.isFinite(all) || all <= 0) return { pass: false, detail: 'no hands axis on the plot (fewer than two x ticks)' };
    // Two fingers 40px apart at the plot's centre spread to 200px.
    const cx = s0.left + s0.w / 2, fingers = d => [{ x: cx - d / 2, y: s0.y, id: 0 }, { x: cx + d / 2, y: s0.y, id: 1 }];
    await touch('touchStart', fingers(40));
    for (let i = 1; i <= 16; i++) { await touch('touchMove', fingers(40 + i * 10)); await sleep(16); }
    await touch('touchEnd', []); await sleep(900);
    const s1 = await zoomState(p), w = s1.x1 - s1.x0;
    if (!(w < all * 0.6)) bad.push(`a pinch left ${w.toFixed(0)} of ${all.toFixed(0)} hands`);
    if (s1.scale !== 1) bad.push(`the page zoomed to ${s1.scale.toFixed(2)}x`);
    // One finger swiping up 300px from the plot's centre scrolls the page.
    await touch('touchStart', [{ x: cx, y: s1.y, id: 0 }]);
    for (let i = 1; i <= 15; i++) { await touch('touchMove', [{ x: cx, y: s1.y - i * 20, id: 0 }]); await sleep(16); }
    // Read with the finger still down: on a phone's snapping windows a 300px swipe may settle back on the window it left.
    const s2 = await zoomState(p);
    await touch('touchEnd', []); await sleep(1500);
    if (Math.abs(s2.scrolled - s1.scrolled) < 30) bad.push('a one-finger swipe on the plot did not scroll the page');
    return { pass: !bad.length, detail: bad.length ? bad.join('; ') : `pinch: ${all.toFixed(0)} → ${w.toFixed(0)} hands, page at 1x; swipe scrolled ${(s2.scrolled - s1.scrolled).toFixed(0)}px` };
  } finally { await p.close(); }
}));
// A sound on every collision (owner 2026-11-08, via the orchestrator): a soft whoosh when one line passes another and a
// brighter chime for a new #1, through the site's sound system. Nothing before the viewer has clicked or pressed a key,
// nothing while muted; with sound on, one sound per frame of overtakes at most and never two at once. Sped-up test
// replays are silent, so this one plays at 1x: three 6.5 s stretches of the opening, where the places change most.
group(() => check('history-overtake-sound', 'Trends overtakes sound through the site\'s sound system: nothing before a click or key press, nothing while muted; with sound on, at most one sound per overtake frame and never two at once', async () => {
  const p = await newPage(); await p.setViewport({ width: 1440, height: 900 });
  try {
    // Every Web Audio source the page starts: when it starts and ends (AudioContext time). Sound is stored as on.
    await p.evaluateOnNewDocument(() => {
      window.__snd = [];
      // A buffer source (the whoosh) has a start of its own; an oscillator (the chime) inherits its node's.
      for (const N of [AudioScheduledSourceNode.prototype, AudioBufferSourceNode.prototype].filter(n => Object.hasOwn(n, 'start'))) {
        const start = N.start;
        N.start = function (when) { const at = when || this.context.currentTime; this.__r = { when: at, until: at + (this.buffer?.duration ?? 0) }; window.__snd.push(this.__r); return start.apply(this, arguments); };
      }
      const stop = AudioScheduledSourceNode.prototype.stop;
      AudioScheduledSourceNode.prototype.stop = function (when) { if (this.__r) this.__r.until = Math.max(this.__r.until, when || this.context.currentTime); return stop.apply(this, arguments); };
      try { localStorage.setItem('nollmit:sound', 'on'); } catch {}
    });
    await p.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await waitStats(p); await sleep(3000); await goto(p, 'race'); await sleep(1500);
    // No trusted input yet: open the card and replay with script clicks.
    await p.evaluate(() => document.querySelector('#race-panel').click()); await sleep(1500);
    // Replays the opening at 1x until 6.5 s past its first overtake: the sounds it started, and the frames whose order of
    // pills on screen changed.
    const stretch = async () => {
      await clickText(p, 'Skip'); await sleep(400);
      const n0 = await p.evaluate(() => window.__snd.length);
      if (!(await clickText(p, 'Replay'))) throw new Error('no Replay button');
      const events = await p.evaluate(() => new Promise(res => {
        const t0 = performance.now(); let last = '', n = 0, first = 0;
        const f = () => {
          const plot = [...document.querySelectorAll('[data-plot]')].find(e => e.getBoundingClientRect().width > 0);
          const order = [...plot.querySelectorAll('[data-pill]')].filter(e => +e.style.opacity > 0.5).sort((a, b) => +a.dataset.rank - +b.dataset.rank).map(e => e.querySelector('[data-pill-name]')?.textContent).join('|');
          if (last && order !== last) n++;
          last = order;
          // 6.5 s from the first overtake (up to 30 s for one: a lineup that joined late has one line in the opening).
          if (n && !first) first = performance.now();
          if (performance.now() - (first || t0) < (first ? 6500 : 30000)) requestAnimationFrame(f); else res(n);
        };
        requestAnimationFrame(f);
      }));
      const snd = await p.evaluate(n0 => window.__snd.slice(n0), n0);
      // One sound: sources starting within 100 ms of its first (the chime's two notes).
      const sounds = [];
      for (const r of snd.sort((a, b) => a.when - b.when)) {
        const s = sounds.at(-1);
        if (s && r.when - s.when < 0.1) s.until = Math.max(s.until, r.until); else sounds.push({ ...r });
      }
      const overlaps = sounds.slice(1).filter((s, i) => s.when < sounds[i].until - 0.005).length;
      return { events, sounds: sounds.length, overlaps };
    };
    const before = await stretch();
    await p.keyboard.press('Shift'); await sleep(300); // the first trusted key press unlocks audio
    const on = await stretch();
    await p.evaluate(() => document.querySelector('button[data-sound]').click()); await sleep(300); // mute
    const muted = await stretch();
    const ok = before.sounds === 0 && on.sounds >= 1 && on.sounds <= on.events && !on.overlaps && muted.sounds === 0 && on.events > 0;
    return { pass: ok, detail: `before any key press: ${before.sounds} sounds over ${before.events} overtake frames; sound on: ${on.sounds} sounds over ${on.events} overtake frames, ${on.overlaps} overlapping; muted: ${muted.sounds} sounds over ${muted.events}` };
  } finally { await p.close(); }
}));
// One type for the chart's furniture (owner: "the y axis and x axis of history is not same font").
main(() => check('history-type', 'Trends type: x and y ticks alike, axis titles alike (14px muted body sans: owner round 11 folded 13 into the scale\'s 14), pills 14px (names medium, values tabular)', async () => {
  const r = await pg.evaluate(() => {
    const plot = [...document.querySelectorAll('[data-plot]')].find(e => e.getBoundingClientRect().width > 0);
    // k in layout px: from md the stats are zoomed as one unit (StatsSections' WIDE), and these are its design sizes;
    // drawn (k times the zoom) every one is 11px at least (owner, 2026-11-15: one scale for the whole stats layout).
    const z = plot.currentCSSZoom ?? 1, svg = plot.querySelector('svg'), k = plot.getBoundingClientRect().width / z / svg.viewBox.baseVal.width;
    const body = getComputedStyle(document.body).fontFamily;
    let least = Infinity;
    const st = e => { const c = getComputedStyle(e); least = Math.min(least, parseFloat(c.fontSize) * k * z); return { family: c.fontFamily === body ? 'body' : c.fontFamily.slice(0, 24), px: Math.round(parseFloat(c.fontSize) * k * 4) / 4, weight: c.fontWeight, color: e instanceof SVGElement ? c.fill : c.color, tab: c.fontVariantNumeric.includes('tabular-nums') }; };
    const all = sel => [...plot.querySelectorAll(sel)].map(st);
    return { y: all('[data-y-tick]'), x: all('[data-x-tick]'), titles: all('[data-axis-title]'), names: all('[data-pill-name]'), values: all('[data-pill-value]'), least };
  });
  const bad = [];
  if (r.least < 10.95) bad.push(`text drawn at ${r.least.toFixed(1)}px (at least 11)`);
  const one = (role, xs, want) => {
    if (!xs.length) return bad.push(`${role}: none`);
    const keys = [...new Set(xs.map(s => JSON.stringify(s)))];
    if (keys.length > 1) bad.push(`${role}: ${keys.length} styles`);
    for (const [k, v] of Object.entries(want)) if (xs[0][k] !== v) bad.push(`${role} ${k} ${xs[0][k]} (want ${v})`);
  };
  const MUTED = 'rgba(55, 53, 47, 0.72)';
  one('ticks', [...r.y, ...r.x], { family: 'body', px: 14, color: MUTED, tab: true });
  one('axis titles', r.titles, { family: 'body', px: 14, color: MUTED });
  one('pill names', r.names.map(({ color, ...s }) => s), { family: 'body', px: 14, weight: '500' }); // each in its line's colour (trends-labels-plain)
  for (const v of r.values) if (v.family !== 'body' || v.px !== 14 || !v.tab) { bad.push(`pill value ${JSON.stringify(v)}`); break; }
  const s = o => o ? `${o.family} ${o.px}px ${o.weight} ${o.color ?? ''}${o.tab ? ' tabular' : ''}` : 'none';
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : `ticks ${s(r.y[0])}; titles ${s(r.titles[0])}; pill names ${s(r.names[0])}; values ${s(r.values[0])}` };
}));
// Ticks and pills are history-type's; the hover readout keeps the Profiles cells' 14px.
main(() => check('history-number-style', 'The Trends hover readout uses the body sans, tabular, at the Profiles cells\' 14px', async () => {
  const c = await pg.evaluate(() => { const p = [...document.querySelectorAll('[data-plot]')].find(e => e.getBoundingClientRect().width > 0).getBoundingClientRect(); return [p.left + p.width * 0.45, p.top + p.height * 0.5]; });
  await pg.mouse.move(c[0], c[1]); await sleep(300);
  const r = await pg.evaluate(() => {
    const plot = [...document.querySelectorAll('[data-plot]')].find(e => e.getBoundingClientRect().width > 0);
    // In layout px, as history-type: the stats' one zoom (StatsSections' WIDE) scales the readout with everything else.
    const svg = plot.querySelector('svg'), k = plot.getBoundingClientRect().width / (plot.currentCSSZoom ?? 1) / svg.viewBox.baseVal.width;
    const ref = document.querySelector('#stats-panel td, #stats-card td') || document.body;
    const es = [...plot.querySelectorAll('[data-readout-value]')];
    if (!es.length) return ['readout: none'];
    const bad = new Set();
    for (const e of es) {
      const cs = getComputedStyle(e), px = parseFloat(cs.fontSize) * k;
      if (cs.fontFamily !== getComputedStyle(ref).fontFamily) bad.add(`font ${cs.fontFamily.slice(0, 20)}`);
      if (!cs.fontVariantNumeric.includes('tabular-nums')) bad.add('not tabular');
      if (Math.abs(px - 14) > 0.75) bad.add(`${px.toFixed(1)}px`);
    }
    return bad.size ? [`readout: ${[...bad].join(', ')}`] : [];
  });
  await pg.mouse.move(5, 5);
  return { pass: !r.length, detail: r.length ? r.join('; ') : 'readout: body sans, tabular, 14px on screen' };
}));

// Replay (?replay=a, the owner's pick of the two drafts; revised 2026-11-29): replay is a mode of the whole Stats screen,
// one bar (data-stats-replay-bar) above the tiles that turns into the transport (round 13: the owner chose the top; the
// foot and the &bar switch are gone, so &bar=foot, or &bar=top, shows the same top bar). The replay's state and hand show once, in the bar: no tile title says Replay. The bar covers no button in
// either place; pressing play moves all three tiles (nothing before it: live stays live); entering and leaving replay
// moves nothing outside the tiles (nor the tiles); Back to live brings the live figures back. ?replay=b is today's page.
group(() => check('replay-drafts', 'At ?replay=a (1280x720, 1440x900, 1728x1117, 390x844), and with &bar=foot and &bar=top (no switch now: the same page) at 1440x900: the bar is above the tiles (data-at top, never foot); no tile title contains Replay; the replay hand shows exactly once, in the bar; the bar overlaps no button (About, Stats, sound, nav) live or replaying; live stays live until play; play moves Trends, Profiles and Matchups; nothing outside the tiles (nor a tile) moves over 1px on entering or leaving replay; Back to live restores the live figures; ?replay=b has no bar', async () => {
  const bad = [], notes = [];
  const runs = [];
  for (const [w, h] of [[1280, 720], [1440, 900], [1728, 1117], [390, 844]]) runs.push({ bar: '', w, h });
  for (const bar of ['foot', 'top']) runs.push({ bar, w: 1440, h: 900 });
  const fmt = n => n.toLocaleString('en-US');
  const onScreenJs = 'e => { const r = e?.getBoundingClientRect(); return !!r && r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && e.checkVisibility({ opacityProperty: true, visibilityProperty: true }); }';
  for (const { bar, w, h } of runs) {
    const at = `${bar ? `bar=${bar}` : 'no bar='} ${w}x${h}`, phone = phoneAt(w, h);
    const p = await newPage(); await p.setViewport(phone ? { width: w, height: h, isMobile: true, hasTouch: true } : { width: w, height: h });
    try {
      await p.evaluateOnNewDocument(() => { window.__replaySpeed = 4; });
      await p.goto(`${BASE}/${withQuery(`replay=a${bar ? `&bar=${bar}` : ''}`)}`, { waitUntil: 'domcontentloaded', timeout: 120000 });
      await waitStats(p); await sleep(2000); await goto(p, phone ? 'race' : 'stats'); await sleep(2500);
      const TILES = phone ? ['race-panel', 'stats-panel', 'pairwise-card'] : ['race-panel', 'stats-panel', 'pairwise-panel'];
      const read = () => p.evaluate((ids, onScreenSrc) => {
        const onScreen = eval(onScreenSrc);
        const box = e => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(v => +v.toFixed(1)); };
        const bar = [...document.querySelectorAll('[data-stats-replay-bar]')].find(onScreen);
        // Every visible text node on screen, in order: the "hand N" readouts are counted in it.
        const texts = [], barTexts = []; // outside the bar, in it
        const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        for (let n; (n = walk.nextNode());) {
          const el = n.parentElement;
          if (!el || !n.textContent.trim() || el.closest('script, style, [aria-hidden=true] svg')) continue;
          if (!onScreen(el)) continue;
          (bar?.contains(n) ? barTexts : texts).push(n.textContent);
        }
        const scrub = bar?.querySelector('[data-replay-scrubber]');
        // Buttons on screen not in the bar (sound, nav, About, the tiles' own), and the table screen's Stats button (page px).
        const buttons = [...document.querySelectorAll('button, a[href], [role=button], [data-desk-bar], [data-phone-bar], nav')]
          .filter(e => onScreen(e) && !bar?.contains(e) && !e.contains(bar))
          .map(e => ({ label: (e.getAttribute('aria-label') || e.textContent.trim() || e.tagName).slice(0, 24), box: box(e), inTile: !!e.closest('.card-chrome, [id$=-panel]') }));
        const statsBtn = [...document.querySelectorAll('main button')].find(e => /^Stats\b/.test(e.textContent.trim()) && e.getBoundingClientRect().width > 0);
        const sb = statsBtn && box(statsBtn);
        const titles = [...document.querySelectorAll(['race-panel', 'stats-panel', 'pairwise-panel', 'stats-card', 'pairwise-card', 'race', 'stats-table', 'pairwise'].map(id => `#${id} h2, #${id} h3`).join(','))].map(e => e.textContent.trim());
        // What must not move: the bar, every on-screen button outside it, the Stats button (page px), the tiles.
        const fixed = {};
        if (bar) fixed.bar = box(bar);
        for (const b of buttons) if (!b.inTile) fixed[`button ${b.label}`] = b.box;
        if (sb) fixed['Stats button (page)'] = [sb[0], sb[1] + scrollY, sb[2], sb[3]];
        return {
          ats: [...document.querySelectorAll('[data-stats-replay-bar]')].map(e => e.dataset.at),
          bar: bar ? box(bar) : null,
          barPage: bar ? (r => [r.left, r.top + scrollY, r.width, r.height])(bar.getBoundingClientRect()) : null,
          enter: !!bar?.querySelector('[data-stats-replay]') && onScreen(bar.querySelector('[data-stats-replay]')),
          scrub: scrub ? +scrub.value : null,
          text: texts.join(''), barText: barTexts.join(''),
          buttons, stats: sb ? [sb[0], sb[1] + scrollY, sb[2], sb[3]] : null, titles, fixed,
          tiles: ids.map(id => {
            const el = document.getElementById(id), r = el?.getBoundingClientRect();
            const hook = el?.querySelector('[data-sync-hand]');
            return { id, box: r && [r.left, r.top, r.width, r.height].map(v => +v.toFixed(1)), hand: hook ? +hook.dataset.syncHand : null, step: hook ? +(hook.dataset.syncStep || 0) : 0 };
          }),
        };
      }, TILES, onScreenJs);
      const overlaps = (s, label) => {
        if (!s.bar) return;
        const hit = (a, b) => Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]) > 0.5 && Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]) > 0.5;
        const over = s.buttons.filter(b => hit(s.bar, b.box)).map(b => b.label);
        if (s.stats && hit(s.barPage, s.stats)) over.push('Stats (page)');
        if (over.length) bad.push(`${at} ${label}: the bar overlaps ${over.join(', ')}`);
      };
      const titleReplay = (s, label) => { const t = s.titles.filter(t => /replay/i.test(t)); if (t.length) bad.push(`${at} ${label}: tile titles ${JSON.stringify(t)}`); };
      const shifted = (a, b, label) => {
        const moved = Object.keys(a.fixed).filter(k => b.fixed[k]).map(k => [k, Math.max(...a.fixed[k].map((v, i) => Math.abs(v - b.fixed[k][i])))]).filter(([, d]) => d > 1);
        const gone = ['bar', 'Stats button (page)'].filter(k => a.fixed[k] && !b.fixed[k]);
        const tiles = a.tiles.map((t, i) => Math.max(...t.box.map((v, k) => Math.abs(v - b.tiles[i].box[k])))).filter(d => d > 1);
        if (moved.length || gone.length || tiles.length) bad.push(`${at} ${label}: moved ${moved.map(([k, d]) => `${k} ${d.toFixed(1)}px`).concat(gone.map(k => `${k} gone`), tiles.map(d => `a tile ${d.toFixed(1)}px`)).join(', ')}`);
      };
      const live0 = await read();
      if (!live0.bar || !live0.enter) { bad.push(`${at}: no Stats replay bar with its play control on screen`); continue; }
      if (!phone) {
        const top = Math.min(...live0.tiles.map(t => t.box[1])), bottom = Math.max(...live0.tiles.map(t => t.box[1] + t.box[3]));
        const side = live0.bar[1] + live0.bar[3] <= top + 0.5 ? 'top' : live0.bar[1] >= bottom - 0.5 ? 'foot' : 'between';
        if (side !== 'top') bad.push(`${at}: the bar is at the ${side} of the tiles`);
        if (live0.bar[1] < 44) bad.push(`${at}: the bar's top ${live0.bar[1]}px is under the 44px top bar`);
      }
      if (live0.ats.some(a => a !== 'top')) bad.push(`${at}: a bar placed ${live0.ats.join(', ')} (want top)`);
      titleReplay(live0, 'live'); overlaps(live0, 'live');
      await sleep(1500);
      const live = await read();
      if (live.scrub !== null) bad.push(`${at}: the transport shows before play`);
      if (live.tiles.some((t, i) => t.hand === null || t.hand < live0.tiles[i].hand)) bad.push(`${at}: tiles moved before play (${live0.tiles.map(t => t.hand).join('/')} then ${live.tiles.map(t => t.hand).join('/')})`);
      const liveHands = live.tiles.map(t => t.hand);
      // Play (the bar's own control), then two reads while it plays.
      await p.evaluate(src => { const on = eval(src); [...document.querySelectorAll('[data-stats-replay-bar] [data-stats-replay]')].find(on)?.click(); }, onScreenJs);
      await sleep(700);
      const r1 = await read();
      await sleep(1500);
      const r2 = await read();
      // The hand: as "hand N" anywhere outside the bar (a tile's tag, the chart's clock), as the number N in the bar.
      const handHit = s => {
        const n = s.scrub; if (n === null) return null;
        const num = `(?:${fmt(n).replace(/,/g, ',?')}|${n})(?![\\d,])`;
        const out = (s.text.match(new RegExp(`hand\\s*#?${num}`, 'gi')) || []).length, inBar = (s.barText.match(new RegExp(`(?<![\\d,])${num}`, 'g')) || []).length;
        return { all: out + inBar, inBar, n };
      };
      for (const [s, label] of [[r1, 'playing'], [r2, 'playing later']]) {
        if (s.scrub === null) { bad.push(`${at} ${label}: no transport after play`); continue; }
        const c = handHit(s);
        if (c.all !== 1 || c.inBar !== 1) bad.push(`${at} ${label}: hand ${fmt(c.n)} shows ${c.all} times (${c.inBar} in the bar), want once, in the bar`);
        if (/Replay/.test(s.text)) bad.push(`${at} ${label}: "Replay" shows outside the bar`);
        titleReplay(s, label); overlaps(s, label);
      }
      const notMoved = r2.tiles.map((t, i) => (t.hand === liveHands[i] || t.hand === r1.tiles[i].hand ? t.id : null)).filter(Boolean);
      if (notMoved.length) bad.push(`${at}: after play ${notMoved.join(', ')} did not move (live ${liveHands.join('/')}, ${r1.tiles.map(t => t.hand).join('/')} then ${r2.tiles.map(t => t.hand).join('/')})`);
      shifted(live, r2, 'entering replay');
      // Pause and scrub to 40%: the three tiles at that hand.
      const seek = await p.evaluate(src => {
        const on = eval(src), b = [...document.querySelectorAll('[data-stats-replay-bar]')].find(on);
        const play = b?.querySelector('[data-replay-play]'), s = b?.querySelector('[data-replay-scrubber]');
        if (!s) return null;
        if (play?.getAttribute('aria-label') === 'Pause') play.click();
        const v = Math.round(+s.max * 0.4);
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(s, String(v));
        s.dispatchEvent(new Event('input', { bubbles: true })); s.dispatchEvent(new Event('change', { bubbles: true }));
        return v;
      }, onScreenJs);
      if (seek === null) { bad.push(`${at}: no scrubber while replaying`); continue; }
      await sleep(1200);
      const rep = await read();
      const [tr, pr, mu] = rep.tiles, step = pr.step || 25;
      if (!(tr.hand !== null && Math.abs(tr.hand - seek) <= 1)) bad.push(`${at}: Trends at ${tr.hand}, not the scrubbed hand ${seek}`);
      if (!(pr.hand !== null && tr.hand - pr.hand >= 0 && tr.hand - pr.hand <= step)) bad.push(`${at}: Profiles at ${pr.hand}, not the snapshot for ${tr.hand}`);
      if (!(mu.hand !== null && Math.abs(mu.hand - tr.hand) <= 1)) bad.push(`${at}: Matchups at ${mu.hand}, not ${tr.hand}`);
      const c = handHit(rep);
      if (!c || c.all !== 1 || c.inBar !== 1) bad.push(`${at} paused: hand ${seek} shows ${c?.all} times (${c?.inBar} in the bar)`);
      titleReplay(rep, 'paused'); overlaps(rep, 'paused');
      // Back to live.
      await p.evaluate(src => { const on = eval(src); [...document.querySelectorAll('[data-stats-live]')].find(on)?.click(); }, onScreenJs);
      await sleep(1200);
      const back = await read();
      if (back.scrub !== null || !back.enter) bad.push(`${at}: Back to live left the transport`);
      if (back.tiles.some((t, i) => !(t.hand >= liveHands[i]))) bad.push(`${at}: after Back to live, tiles at ${back.tiles.map(t => t.hand).join('/')} (live ${liveHands.join('/')})`);
      titleReplay(back, 'back to live'); overlaps(back, 'back to live');
      shifted(live, back, 'leaving replay');
      notes.push(`${at}: bar ${live.bar.map(Math.round).join(',')}${live.stats ? `, Stats button page y ${Math.round(live.stats[1])}-${Math.round(live.stats[1] + live.stats[3])} vs bar page y ${Math.round(live.barPage[1])}` : ''}, live ${liveHands.join('/')}, playing ${r1.tiles.map(t => t.hand).join('/')}→${r2.tiles.map(t => t.hand).join('/')}`);
    } finally { await p.close(); }
  }
  // ?replay=b is no longer a draft: today's page, no Stats bar.
  {
    const p = await newPage(); await p.setViewport({ width: 1440, height: 900 });
    try {
      await p.goto(`${BASE}/${withQuery('replay=b')}`, { waitUntil: 'domcontentloaded', timeout: 120000 });
      await waitStats(p); await sleep(1500);
      const n = await p.evaluate(() => document.querySelectorAll('[data-stats-replay-bar], [data-replay-strip], [data-replay-tag]').length);
      if (n) bad.push(`?replay=b: ${n} replay-draft elements (want today's page)`);
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : notes.join('; ') };
}));
// The overview tile gets its own Replay once the lines have stopped (owner 2026-11-08): hidden while
// the replay plays, it fades in after the replay ends or is skipped, restarts it, and never opens the card.
group(() => check('history-overview-replay', 'The Trends tile shows Replay only once the replay has ended or been skipped; it is keyboard-focusable, restarts the replay and leaves the card closed', async () => {
  const p = await pageAt(1440, 900, 'race');
  try {
    const btn = () => p.evaluate(() => { const b = document.querySelector('#race-panel [data-tile-replay]'); if (!b) return null; const r = b.getBoundingClientRect(); return { w: r.width, o: +getComputedStyle(b).opacity, x: r.left + r.width / 2, y: r.top + r.height / 2, tab: b.tabIndex, hidden: !!b.closest('[aria-hidden=true]') }; });
    const cardOpen = () => p.evaluate(() => [...document.querySelectorAll('[role=group][aria-label=Metric]')].some(e => e.getBoundingClientRect().width > 0));
    const clock = () => p.evaluate(() => { const c = document.querySelector('#race-panel [data-race-clock]'); return c && c.getBoundingClientRect().width > 0 ? +c.querySelector('b').textContent.replace(/,/g, '') : null; });
    await p.waitForFunction(() => document.querySelector('#race-panel [data-race-clock]'), { timeout: 15000 }).catch(() => {});
    const playing = [];
    for (let i = 0; i < 3; i++) { playing.push(await btn()); await sleep(400); }
    const shownWhilePlaying = playing.some(b => b && b.w > 0 && b.o > 0.05);
    // Skip from the card, then back to the overview.
    await clickCenter(p, '#race-panel'); await sleep(1500);
    const skipped = await clickText(p, 'Skip'); await sleep(300);
    await clickPrefix(p, 'Back to overview'); await sleep(2500);
    const after = await btn();
    if (!after || after.w === 0) return { pass: false, detail: `${shownWhilePlaying ? 'shown while playing; ' : ''}no tile Replay after ${skipped ? 'Skip' : 'the replay'} ([data-tile-replay])` };
    const focusable = after.tab >= 0 && !after.hidden && await p.evaluate(() => { const b = document.querySelector('#race-panel [data-tile-replay]'); b.focus(); return document.activeElement === b; });
    const hand0 = await clock();
    await p.mouse.click(after.x, after.y); await sleep(1200);
    const hand1 = await clock(), opened = await cardOpen(), gone = await btn();
    const restarted = hand0 == null && hand1 != null;
    const ok = !shownWhilePlaying && after.o > 0.95 && focusable && restarted && !opened && !(gone && gone.w > 0 && gone.o > 0.05);
    return { pass: ok, detail: `while playing ${shownWhilePlaying ? 'shown' : 'hidden'}; after Skip opacity ${after.o.toFixed(2)}, ${focusable ? 'focusable' : 'not focusable'}; click: ${restarted ? `replay restarted (hand ${hand1})` : 'replay did not restart'}, card ${opened ? 'opened' : 'stayed closed'}, button ${gone && gone.w > 0 && gone.o > 0.05 ? 'still shown' : 'hidden'}` };
  } finally { await p.close(); }
}));

main(() => check('replay-no-reset', 'The replay never restarts on open, back or scroll', async () => {
  const playing = await pg.evaluate(() => [...document.querySelectorAll('button')].some(e => e.textContent.trim() === 'Skip' && e.getBoundingClientRect().width > 0));
  if (!playing && !(await clickText(pg, 'Replay'))) return { pass: false, detail: 'neither Skip nor Replay shown' };
  await sleep(2000); const h1 = await replayHand(pg);
  await clickPrefix(pg, 'Back to overview'); await sleep(1500); const h2 = await replayHand(pg);
  await goto(pg, 'race'); await sleep(1500); const h3 = await replayHand(pg);
  return { pass: h1 != null && h2 != null && h3 != null && h1 <= h2 && h2 <= h3 && h3 > h1, detail: `${h1} → ${h2} → ${h3}` };
}));

// --- Time sync (the replay is running from the check above) ---
main(() => check('sync-in-step', 'While Trends replays, Profiles and Matchups stay within one step of its hand', async () => {
  await goto(pg, 'stats'); await sleep(1200);
  const h = await hands(pg);
  const race = h['race-panel'], prof = h['stats-panel'], mu = h['pairwise-panel'];
  if (!race || !prof || !mu) return { pass: false, detail: `hooks missing: ${JSON.stringify(h)}` };
  const step = prof.step || 25;
  const ok = race.hand - prof.hand >= 0 && race.hand - prof.hand <= step && Math.abs(race.hand - mu.hand) <= 1;
  return { pass: ok, detail: `history ${race.hand}, profiles ${prof.hand} (step ${step}), matchups ${mu.hand}` };
}));

// While the replay steps Profiles through its snapshots, rows never sit on top of each other. Rows
// now slide to a new place (each cell's content moves; Chrome ignores transforms on a table row), and
// two rows that swap cross mid-slide by design: the rule is judged on rows at rest.
// Each row's name (the content that moves) and its offset from the row's top; rows without one (dash rows) are left out.
const nameOffsets = () => [...document.querySelectorAll('#stats-card tbody tr')].map(r => { const s = r.querySelector('th > span.inline-block'); return s ? { o: s.getBoundingClientRect().top - r.getBoundingClientRect().top, b: s.getBoundingClientRect() } : null; }).filter(Boolean);
group(() => check('profiles-replay-one-time', 'While the replay plays, a Profiles row shows no figure from today: 3-bet, C-bet, Fold to c-bet, WTSD, W$SD, Fold when check free, Misses and All-in adj. are dashes (the timeline does not carry them); at rest they are back', async () => {
  const p = await pageAt(1440, 900, 'race');
  try {
    if (!(await p.evaluate(() => [...document.querySelectorAll('button')].some(e => e.textContent.trim() === 'Skip' && e.getBoundingClientRect().width > 0)))) await clickText(p, 'Replay');
    await sleep(1500); await goto(p, 'stats-table'); await sleep(1500);
    const LACK = ['3-bet', 'C-bet', 'Fold to c-bet', 'WTSD', 'W$SD', 'Fold when check free', 'Misses', 'All-in adj.'];
    const read = () => p.evaluate(lack => {
      const ths = [...document.querySelectorAll('#stats-card thead tr:last-child th')];
      const cols = lack.map(l => ths.findIndex(th => (th.querySelector('button') ?? th).textContent.trim() === l));
      const playing = !!document.querySelector('[data-race-clock]'); // Trends' clock shows only while the replay plays
      return { cols, playing, rows: [...document.querySelectorAll('#stats-card tbody tr')].filter(tr => tr.querySelector('th a')).map(tr => cols.map(i => (i < 0 ? null : tr.children[i]?.textContent.trim()))) };
    }, LACK);
    const during = await read();
    const bad = [];
    if (during.cols.some(i => i < 0)) bad.push(`columns missing: ${LACK.filter((_, k) => during.cols[k] < 0).join(', ')}`);
    if (!during.playing) bad.push('the replay was not playing');
    const today = during.rows.flatMap(r => r.filter(c => c !== null && c !== '—'));
    if (today.length) bad.push(`while replaying, ${today.length} figures from today (e.g. ${today.slice(0, 3).join(', ')})`);
    await goto(p, 'race'); await sleep(800); await clickText(p, 'Skip'); await sleep(800); await goto(p, 'stats-table'); await sleep(1500);
    const after = await read();
    if (!after.rows.some(r => r.some(c => c !== null && c !== '—'))) bad.push('at rest, still only dashes');
    return { pass: !bad.length, detail: bad.length ? bad.join('; ') : `${during.rows.length} rows: dashes while replaying, figures at rest` };
  } finally { await p.close(); }
}));
main(() => check('profiles-rows-no-overlap', 'During the replay, no two Profiles rows overlap (rows at rest)', async () => {
  await goto(pg, 'race'); await sleep(800); // Skip and Replay live on the Trends card
  const playing = () => pg.evaluate(() => [...document.querySelectorAll('button')].some(e => e.textContent.trim() === 'Skip' && e.getBoundingClientRect().width > 0));
  if (!(await playing()) && !(await clickText(pg, 'Replay'))) return { pass: false, detail: 'neither Skip nor Replay shown' };
  await sleep(500); await goto(pg, 'stats-table'); await sleep(600);
  let worst = 0, samples = 0;
  for (let i = 0; i < 16; i++) {
    const o = await pg.evaluate(src => {
      const rows = (0, eval)(src)();
      if (!rows.length) return null;
      const rest = Math.min(...rows.map(r => r.o));
      if (rows.some(r => Math.abs(r.o - rest) > 3)) return 'moving';
      let w = 0;
      for (let a = 0; a < rows.length; a++) for (let b = a + 1; b < rows.length; b++) w = Math.max(w, Math.min(rows[a].b.bottom, rows[b].b.bottom) - Math.max(rows[a].b.top, rows[b].b.top));
      return w;
    }, `(${nameOffsets})`);
    if (typeof o === 'number') { samples++; worst = Math.max(worst, o); }
    await sleep(250);
  }
  return { pass: samples > 0 && worst <= 2, detail: samples ? `worst overlap ${worst.toFixed(1)}px over ${samples} samples at rest` : 'no rows at rest found' };
}));

// Owner, 2026-11-07: "the animation that you use to switch rows in profits and losses, I want that same
// animation for profiles". While the replay reorders Profiles, a row's content is seen mid-slide.
main(() => check('profiles-rows-slide', 'When the replay reorders Profiles, rows slide to their new place (not snap)', async () => {
  // The replay must be playing: the Trends checks before this one end it (Skip), so the tile's Replay restarts it.
  await goto(pg, 'stats'); await sleep(1200); await pg.evaluate(() => document.querySelector('#race-panel [data-tile-replay]')?.click()); await sleep(300);
  await goto(pg, 'stats-table'); await sleep(300);
  const r = await pg.evaluate(src => new Promise(res => {
    const read = (0, eval)(src);
    const t0 = performance.now(); let mid = 0, frames = 0, order = null, reorders = 0;
    const loop = () => {
      frames++;
      const rows = read();
      const names = [...document.querySelectorAll('#stats-card tbody tr th')].map(e => e.textContent).join('|');
      if (order !== null && names !== order) reorders++;
      order = names;
      if (rows.length) { const rest = Math.min(...rows.map(x => x.o)); if (rows.some(x => x.o - rest > 4)) mid++; }
      if (performance.now() - t0 < 9000 && (mid < 3 || !reorders)) requestAnimationFrame(loop); else res({ mid, frames, reorders });
    };
    requestAnimationFrame(loop);
  }), `(${nameOffsets})`);
  return { pass: r.mid >= 3 && r.reorders > 0, detail: `${r.reorders} reorders, ${r.mid} frames with a row mid-slide (of ${r.frames})` };
}));

// The Trends replay playing, started here (fix-final: matchups-cells-still and -together leaned on a check
// before them having started it, and over 1,000 hands it had ended before they ran): the overview tile's Replay.
// Always from its start: late in a 1,000-hand replay a step changes no Matchups cell for seconds (the full run's "no
// value changed in 4s" with the clock still showing), so one still playing is skipped first.
const replaying = async p => {
  await goto(p, 'race'); await sleep(800); await clickText(p, 'Skip'); await sleep(800);
  await goto(p, 'stats'); await sleep(800);
  await p.evaluate(() => document.querySelector('#race-panel [data-tile-replay]')?.click()); await sleep(1200);
  return p.evaluate(() => !!document.querySelector('[data-race-clock]'));
};
// Owner, 2026-11-07: "I still see the cells jiggle a bit when a number changes". A changed Matchups
// cell only changes colour and figure: every cell stays exactly in its grid slot, at its size.
main(() => check('matchups-cells-still', 'Matchups cells never move or scale when a value changes', async () => {
  if (!(await replaying(pg))) return { pass: false, detail: 'the Trends replay did not start' };
  const r = await pg.evaluate(() => new Promise(res => {
    const sel = '#pairwise-panel [data-cell]';
    const box = c => c.getBoundingClientRect();
    const first = [...document.querySelectorAll(sel)];
    const xs = new Set(first.map(c => Math.round(box(c).left * 2) / 2)), ys = new Set(first.map(c => Math.round(box(c).top * 2) / 2));
    const size = new Map(first.map(c => [c.dataset.cell, [box(c).width, box(c).height]]));
    const text0 = new Map(first.map(c => [c.dataset.cell, c.textContent]));
    const near = (set, v) => [...set].some(x => Math.abs(x - v) <= 0.5);
    let worst = 0, off = 0, changed = 0, firstAt = 0; const t0 = performance.now();
    const loop = () => {
      for (const c of document.querySelectorAll(sel)) {
        const b = box(c), s = size.get(c.dataset.cell);
        if (!near(xs, b.left) || !near(ys, b.top)) off++;
        if (s) worst = Math.max(worst, Math.abs(b.width - s[0]), Math.abs(b.height - s[1]));
        if (text0.has(c.dataset.cell) && text0.get(c.dataset.cell) !== c.textContent) { changed++; text0.set(c.dataset.cell, c.textContent); }
      }
      // 4 s from the first change (up to 30 s for it: a lineup that joined late meets no pair in the replay's first seconds).
      if (changed && !firstAt) firstAt = performance.now();
      if (performance.now() - (firstAt || t0) < (firstAt ? 4000 : 30000)) requestAnimationFrame(loop); else res({ worst, off, changed });
    };
    requestAnimationFrame(loop);
  }));
  return { pass: r.changed > 0 && r.off === 0 && r.worst <= 0.5, detail: r.changed ? `${r.changed} value changes; ${r.off} cell frames off their grid slot, worst size change ${r.worst.toFixed(1)}px` : 'no value changed in 30s (is the replay running?)' };
}));

// Owner, 2026-11-09: "It looks like we for-loop over each cell rather than update each cell at once" (the Trends replay).
// Each changed cell's flash started 20 ms after the one before (a ripple), a frame after its figure changed. Every cell a
// replay step changes shows its new figure and starts its flash in one frame, none delayed.
main(() => check('matchups-cells-together', 'During the Trends replay, every Matchups cell a step changes shows its new figure and starts its flash in the same frame, none delayed (no ripple)', async () => {
  if (!(await replaying(pg))) return { pass: false, detail: 'the Trends replay did not start' };
  const r = await pg.evaluate(() => new Promise(res => {
    const fig = new Map(), seen = new WeakSet(); const t0 = performance.now();
    let steps = 0, cells = 0, late = 0, delayed = 0, flashes = 0, first = 0;
    const loop = () => {
      let changed = 0;
      for (const c of document.querySelectorAll('#pairwise-panel td[data-cell]')) {
        const t = c.querySelector('[aria-hidden]')?.textContent ?? '';
        const was = fig.get(c.dataset.cell); fig.set(c.dataset.cell, t);
        // A pair's first figure (it had none: they had not met) is no change of value: it does not flash.
        const fresh = c.getAnimations().filter(a => !seen.has(a)); fresh.forEach(a => seen.add(a));
        flashes += fresh.length; delayed += fresh.filter(a => a.effect.getTiming().delay > 0).length;
        if (!was || !t || was === t) continue;
        changed++; if (!fresh.length) late++; // its figure changed this frame, its flash did not start with it
      }
      if (changed) { steps++; cells += changed; }
      // 4 s from the first step that changes a figure (up to 30 s for it: a lineup that joined late meets no pair in the
      // replay's first seconds, so nothing changes there and nothing was tested).
      if (steps && !first) first = performance.now();
      if (performance.now() - (first || t0) < (first ? 4000 : 30000)) requestAnimationFrame(loop); else res({ steps, cells, late, delayed, flashes });
    };
    requestAnimationFrame(loop);
  }));
  return { pass: r.steps > 0 && !r.late && !r.delayed, detail: r.steps ? `${r.steps} steps, ${r.cells} cell changes, ${r.flashes} flashes: ${r.late} flashes a frame late, ${r.delayed} delayed` : 'no figure changed in 30s (is the replay running?)' };
}));

// Owner, 2026-11-07: "Trends ... pretty smooth. For profiles, it's not as smooth" (the tile's text
// shrank to ~45% on the first frame of the glide and grew back, as the card's table replaced it scaled
// down), and the card took over from the gliding tile with a jump in size. While a tile glides to its
// card, Profiles' figures stay at their size, and the card takes over exactly where the tile ends.
// Owner, 2026-11-09: "When I click into and out of Matchups it snaps, whereas the other two graphs expand and minimize
// naturally." Opening, Matchups' figures showed the card's size scaled down into the tile (smaller than the tile's) and
// its names and Total column jumped to the card's layout; closing, its matrix kept a glide begun while the stage was
// hidden under the card and drew far off its tile. Both ways each tile's figures never shrink below the tile's size and
// its table stays inside the tile; the card takes over when the tile has landed (not on a timer a busy machine outruns).
main(() => check('glide-smooth', 'Opening and closing Profiles and Matchups: no jump at the hand-over, their figures never drawn smaller than on the tile, the table inside its tile in every frame', async () => {
  const bad = [], seen = [];
  for (const [tile, card, id] of [['#stats-panel', '#stats-card', 'stats-table'], ['#pairwise-panel', '#pairwise-card', 'pairwise']]) {
    await goto(pg, 'stats'); await sleep(1500);
    const pt = await pg.evaluate(s => { const b = document.querySelector(s).getBoundingClientRect(); return [b.left + b.width / 2, b.top + 20]; }, tile);
    const run = pg.evaluate(([tile, card]) => new Promise(res => {
      const y0 = scrollY, out = []; const t0 = performance.now();
      const loop = () => {
        const on = scrollY === y0;
        const el = on ? document.querySelector(tile) : document.querySelector(`${card} .card-chrome`);
        const b = el.getBoundingClientRect();
        // A figure's drawn text height (a Range over its text, so every transform above it counts).
        const td = [...el.querySelectorAll('tbody td')].find(e => /^\d/.test(e.textContent.trim()));
        const text = td && [...td.querySelectorAll('*'), td].flatMap(e => [...e.childNodes]).find(n => n.nodeType === 3 && /\d/.test(n.textContent));
        let s = 0; if (text) { const r = document.createRange(); r.selectNodeContents(text); s = r.getBoundingClientRect().height; }
        const t = el.querySelector('table')?.getBoundingClientRect();
        out.push({ on, b: [b.left, b.top, b.right, b.bottom], s, t: t && [t.left, t.top, t.right, t.bottom], t0: performance.now() - t0 });
        // Until 300 ms after the card took over (it waits for the tile to land: longer on a busy machine), 3 s at most.
        const over = out.findIndex(x => !x.on);
        if (performance.now() - t0 < 3000 && (over < 0 || performance.now() - t0 < out[over].t0 + 300)) requestAnimationFrame(loop); else res(out);
      };
      requestAnimationFrame(loop);
    }), [tile, card]);
    // The tile's figure size at rest, before it opens.
    const at = await pg.evaluate(s => { const e = [...document.querySelectorAll(`${s} tbody td`)].map(td => [...td.querySelectorAll('*'), td].flatMap(x => [...x.childNodes]).find(n => n.nodeType === 3 && /\d/.test(n.textContent))).find(Boolean); if (!e) return 0; const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect().height; }, tile);
    // Frames of the tile on screen whose table leaves the tile, or whose figures are drawn under 90% of the tile's size.
    const off = fr => fr.filter(x => x.on && x.t && (x.t[0] < x.b[0] - 2 || x.t[1] < x.b[1] - 2 || x.t[2] > x.b[2] + 2 || x.t[3] > x.b[3] + 2)).length;
    const small = fr => fr.filter(x => x.on && x.s && at && x.s < at * 0.9).length;
    await pg.mouse.click(pt[0], pt[1]);
    const f = await run;
    if (off(f)) bad.push(`${id}: the table off its tile in ${off(f)} frames opening`);
    if (small(f)) bad.push(`${id}: figures drawn under the tile's size in ${small(f)} frames opening`);
    const i = f.findIndex(x => !x.on);
    if (i < 1) {
      bad.push(`${id}: ${i < 0 ? 'never reached its card in 3 s' : 'the card took over before the tile had been drawn gliding'}`);
      await sleep(1500); await clickPrefix(pg, 'Back to overview'); await sleep(1500); // leave the page on the overview for the checks after
      continue;
    }
    const jump = Math.max(...f[i].b.map((v, k) => Math.abs(v - f[i - 1].b[k])));
    const rest = f.at(-1).s || 1; // the text's height once the card has landed
    const lo = Math.min(...f.map(x => x.s / rest)), hi = Math.max(...f.map(x => x.s / rest));
    seen.push(`${id} hand-over ${jump.toFixed(1)}px${id === 'stats-table' ? `, text ×${lo.toFixed(2)}–${hi.toFixed(2)}` : ''}`);
    if (jump > 2) bad.push(`${id}: the card takes over ${jump.toFixed(0)}px off the tile`);
    if (id === 'stats-table' && (lo < 0.85 || hi > 1.15)) bad.push(`Profiles text drawn at ×${lo.toFixed(2)}–${hi.toFixed(2)} of its size mid-glide`);
    // Closing: the tile on screen once the page is back on the overview (opacity: not under the card).
    const back = pg.evaluate(([tile]) => new Promise(res => {
      const out = [], t0 = performance.now();
      const op = e => { let v = 1; for (; e; e = e.parentElement) v *= +getComputedStyle(e).opacity; return v; };
      const loop = () => {
        const el = document.querySelector(tile), b = el.getBoundingClientRect(), t = el.querySelector('table')?.getBoundingClientRect();
        const td = [...el.querySelectorAll('tbody td')].find(e => /^\d|^[+−]/.test(e.textContent.trim()));
        const text = td && [...td.querySelectorAll('*'), td].flatMap(e => [...e.childNodes]).find(n => n.nodeType === 3 && /\d/.test(n.textContent));
        let s = 0; if (text) { const r = document.createRange(); r.selectNodeContents(text); s = r.getBoundingClientRect().height; }
        out.push({ on: op(el) > 0.5, b: [b.left, b.top, b.right, b.bottom], s, t: t && [t.left, t.top, t.right, t.bottom] });
        if (performance.now() - t0 < 1000) requestAnimationFrame(loop); else res(out);
      };
      requestAnimationFrame(loop);
    }), [tile]);
    await clickPrefix(pg, 'Back to overview');
    const g = await back;
    if (off(g)) bad.push(`${id}: the table off its tile in ${off(g)} frames closing`);
    if (small(g)) bad.push(`${id}: figures drawn under the tile's size in ${small(g)} frames closing`);
    await sleep(1200);
  }
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : seen.join('; ') };
}));

// Owner, 2026-11-10, the third time on this seam: "when I open and close matchups, it does not feel like a smooth
// experience. There's some flashing ... With trends, it's very smooth ... for matchups and profiles, there's just
// something off." Profiles and Matchups hand over between two elements (the tile and its card), and every difference
// between them showed as a one-frame pop; closing painted a blank frame. glide-smooth measured the DOM and passed
// through all of it, so these three judge the painted frames (CDP screencast) by content and order, never by timing,
// at four sizes, closing with Back to overview and with Escape. Trends, which never swaps elements, is filmed and
// judged the same way as the control. One run of films serves all three checks (the first of them pays for it).
// Each frame carries the DOM state it was painted from (test-only): a ResizeObserver, which runs after rAF and layout
// and before paint, samples the page and paints the sample's number into a 6px marker in the bottom-left corner.
const filmable = p => p.evaluate(() => {
  const F = window.__film = { k: 0, on: false, s: [] };
  const mark = document.createElement('div'), probe = document.createElement('div');
  mark.style.cssText = 'position:fixed;left:0;bottom:0;width:6px;height:6px;z-index:2147483647;pointer-events:none';
  probe.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;visibility:hidden;pointer-events:none';
  document.body.append(mark, probe);
  const R = e => { const b = e.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom]; };
  const shown = e => { const b = e.getBoundingClientRect(); return b.width > 0 && b.height > 0; };
  const part = e => e.matches('[role=group][aria-label=Lineup]') && e.closest('#pairwise-panel, #pairwise-card') ? 'Lineup control' : e.matches('[data-scope]') ? 'Leader'
    : e.matches('p') ? 'definition line' : e.matches('tr.add-in') ? 'group header row' : e.matches('.add-in') && e.closest('table') ? 'extra columns'
    : e.matches('.add-in') && e.querySelector('button') ? 'button row' : e.matches('.add-in') ? 'Total column'
    : e.matches('[translate=no]') && e.closest('tbody, a[title], [data-row-name]') ? 'row names' : e.textContent.trim() === 'Open ↓' ? 'Open ↓' : null;
  const sample = () => {
    const { tile, card, screen } = F.cfg;
    const t = document.querySelector(tile), c = card && document.querySelector(`${card} .card-chrome`);
    const onCard = !!c && document.getElementById(screen).getBoundingClientRect().top < 2;
    const el = onCard ? c : t;
    // A part drawn fully transparent (an add-in before its fade starts) paints nothing: its box would only measure what
    // shows through it (the tile's own columns under the card's layout), read as the part appearing in one frame.
    const seen = e => { for (let x = e; x && x !== el; x = x.parentElement) if (+getComputedStyle(x).opacity < 0.01) return false; return true; };
    // Its opacity as the page has it in this frame (the fade's own clock), against the card or tile.
    const op = e => { let o = 1; for (let x = e; x && x !== el; x = x.parentElement) o *= +getComputedStyle(x).opacity; return o; };
    // A part inside the card's scroller is drawn only where the scroller shows it (scrolled away, its box lies over the header).
    const sc = el.querySelector('.panel-scroll'), S = sc && R(sc);
    const box = e => { const b = R(e); return S && sc.contains(e) ? [Math.max(b[0], S[0]), Math.max(b[1], S[1]), Math.min(b[2], S[2]), Math.min(b[3], S[3])] : b; };
    const parts = [...el.querySelectorAll('[role=group], [data-scope], p, .add-in, [translate=no], span[aria-hidden]')].filter(e => shown(e) && seen(e)).map(e => [part(e), box(e), op(e)]).filter(([k]) => k);
    const names = [...el.querySelectorAll('[data-row-name] [translate=no]')]; // the tile's names are spans now (no href), the card's links
    const rows = [...el.querySelectorAll('tbody tr')].map((tr, i) => {
      const cells = [...tr.querySelectorAll(card === '#pairwise-card' ? 'td[data-hands]' : 'td')].filter(d => shown(d) && /\d/.test(d.textContent)).map(R);
      // Matchups' names are a column of their own: the row's name by the model its cells name (data-cell "row|col"), not
      // by its index among the names (a name column that holds one more or one fewer row for a frame paired a row's
      // numbers with another row's name box, read as "numbers but no name").
      const who = card === '#pairwise-card' && tr.querySelector('td[data-cell]')?.dataset.cell.split('|')[0];
      const name = card === '#pairwise-card' ? (names.find(e => e.closest('[data-row-name]')?.title === who) ?? names[i]) : tr.querySelector('th [translate=no]');
      // Its opacity (a row fading as a whole, or faded by picked rows): faint text on a tint still reads as ink, on white not.
      let o = 1; for (let x = tr; x && x !== el; x = x.parentElement) o *= +getComputedStyle(x).opacity;
      if (!cells.length || !name || !shown(name)) return null;
      const cy = [Math.min(...cells.map(b => b[1])), Math.max(...cells.map(b => b[3]))], cx = [Math.min(...cells.map(b => b[0])), Math.max(...cells.map(b => b[2]))];
      // Painted where its numbers are: a row the room clips (a phone's tile at the window's foot as its glide starts) is not
      // drawn, and the ink there is whatever shows instead (the About band's pill), not its numbers.
      const hit = el.contains(document.elementFromPoint((cx[0] + cx[1]) / 2, (cy[0] + cy[1]) / 2));
      return { n: name.textContent.trim(), o, hit, nx: R(name), cy, cx, tr: R(tr) };
    }).filter(Boolean);
    const tip = [...el.querySelectorAll('[role=tooltip]')].find(e => shown(e) && getComputedStyle(e).visibility === 'visible');
    return { t: document.timeline.currentTime, y: scrollY, card: onCard, box: R(el), parts, rows, tip: tip && R(tip), sc: sc && R(sc), st: sc ? sc.scrollTop + sc.scrollLeft : 0, head: Math.max(0, ...[...el.querySelectorAll('thead th')].map(e => e.getBoundingClientRect().bottom)), title: R(el.querySelector('h2')) };
  };
  new ResizeObserver(() => {
    if (!F.on) return;
    F.s[++F.k] = sample();
    mark.style.background = `rgb(${F.k & 255},${(F.k >> 8) & 255},90)`;
  }).observe(probe);
  let flip = 0;
  const loop = () => { probe.style.width = `${(flip ^= 1) + 1}px`; requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
});
// A screencast PNG (8-bit RGB or RGBA, not interlaced) to RGBA pixels: no image dependency in the checks.
const png = b64 => {
  const b = Buffer.from(b64, 'base64'), idat = [];
  let o = 8, w = 0, h = 0, c = 4;
  while (o < b.length) {
    const n = b.readUInt32BE(o), t = b.toString('latin1', o + 4, o + 8);
    if (t === 'IHDR') { w = b.readUInt32BE(o + 8); h = b.readUInt32BE(o + 12); c = b[o + 17] === 6 ? 4 : 3; }
    if (t === 'IDAT') idat.push(b.subarray(o + 8, o + 8 + n));
    o += 12 + n;
  }
  const raw = inflateSync(Buffer.concat(idat)), s = w * c, px = Buffer.alloc(w * h * 4);
  let prev = Buffer.alloc(s);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (s + 1)], cur = raw.subarray(y * (s + 1) + 1, (y + 1) * (s + 1));
    for (let i = 0; i < s; i++) {
      const a = i >= c ? cur[i - c] : 0, u = prev[i], ul = i >= c ? prev[i - c] : 0;
      const pa = Math.abs(u - ul), pb = Math.abs(a - ul), pc = Math.abs(a + u - 2 * ul);
      cur[i] += f === 1 ? a : f === 2 ? u : f === 3 ? (a + u) >> 1 : f === 4 ? (pa <= pb && pa <= pc ? a : pb <= pc ? u : ul) : 0;
    }
    for (let x = 0, j = y * w * 4; x < w; x++, j += 4) { px[j] = cur[x * c]; px[j + 1] = cur[x * c + 1]; px[j + 2] = cur[x * c + 2]; }
    prev = cur;
  }
  return { w, h, px };
};
const clip = (f, [l, t, r, b]) => [Math.max(0, Math.ceil(l)), Math.max(0, Math.ceil(t)), Math.min(f.w, Math.floor(r)), Math.min(f.h, Math.floor(b))];
const meet = ([l, t, r, b], [L, T, R, B]) => [Math.max(l, L), Math.max(t, T), Math.min(r, R), Math.min(b, B)];
// The share of a box's pixels (every other one) that pass `test`.
const share = (f, box, test) => {
  const [l, t, r, b] = clip(f, box); let n = 0, all = 0;
  for (let y = t; y < b; y += 2) for (let x = l; x < r; x += 2) { const i = (y * f.w + x) * 4; all++; if (test(f.px[i], f.px[i + 1], f.px[i + 2])) n++; }
  return all ? n / all : 0;
};
// Whether ANY pixel of a box (every one, not every other) passes `test`: a thin anti-aliased glyph can fall between a sampled grid.
const anyInk = (f, box, test) => {
  const [l, t, r, b] = clip(f, box);
  for (let y = t; y < b; y++) for (let x = l; x < r; x++) { const i = (y * f.w + x) * 4; if (test(f.px[i], f.px[i + 1], f.px[i + 2])) return true; }
  return false;
};
const PAGE = (r, g, b) => Math.abs(r - 250) + Math.abs(g - 250) + Math.abs(b - 249) <= 6; // the page colour (pages-one-background)
const INK = (r, g, b) => r + g + b < 300; // text at full strength (TEXT is 155); the darkest cell tint sums 464
// How much a set of boxes is drawn: the darkness summed over their pixels, in pixels of black.
const dark = (f, boxes) => boxes.reduce((d, box) => {
  const [l, t, r, b] = clip(f, box);
  for (let y = t; y < b; y++) for (let x = l; x < r; x++) { const i = (y * f.w + x) * 4; d += 765 - f.px[i] - f.px[i + 1] - f.px[i + 2]; }
  return d;
}, 0) / 765;
// The longest run of scrollbar grey along the 10px strips at a box's right and bottom edges.
const thumb = (f, [l, t, r, b]) => {
  [l, t, r, b] = clip(f, [l, t, r, b]);
  const grey = (x, y) => { const i = (y * f.w + x) * 4, p = [f.px[i], f.px[i + 1], f.px[i + 2]]; return Math.max(...p) - Math.min(...p) <= 6 && p[0] >= 140 && p[0] <= 215; };
  let most = 0;
  for (let x = r - 10; x < r; x++) for (let y = t, run = 0; y < b; y++) most = Math.max(most, run = grey(x, y) ? run + 1 : 0);
  for (let y = b - 10; y < b; y++) for (let x = l, run = 0; x < r; x++) most = Math.max(most, run = grey(x, y) ? run + 1 : 0);
  return most;
};
// Where two frames differ inside a box, as regions of 16px blocks. Both frames are blurred 3x3, and a pixel counts as
// changed only when no pixel within 1px of it in the other frame matches it (SAME, summed RGB), both ways; a block
// counts with BLOCK_PX changed pixels. Measured on this page's frames (1440x900): two frames of the still page differ
// in 0 pixels; Trends' tile and its own screen at the jump in 0; Profiles' tile and card at its matching hand-over in
// 253 pixels scattered over the table (text drawn at another sub-pixel phase), no block; unblurred, those were 9,432
// pixels in 40 blocks. The Lineup control popping in is 1,938 changed pixels, the hover readout 20,296.
const SAME = 60, BLOCK_PX = 12;
const regions = (A, B, box) => {
  const [l, t, r, b] = clip(A, box), w = r - l, h = b - t;
  // Both frames blurred over 3x3 first: text drawn at another sub-pixel phase blurs to the same picture.
  const blur = F => { const o = new Float32Array(w * h * 3); for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) for (let c = 0; c < 3; c++) { let v = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) v += F.px[((t + y + dy) * F.w + l + x + dx) * 4 + c]; o[(y * w + x) * 3 + c] = v / 9; } return o; };
  const P = blur(A), Q = blur(B), blocks = new Map();
  const d = (X, Y, i, j) => Math.abs(X[i] - Y[j]) + Math.abs(X[i + 1] - Y[j + 1]) + Math.abs(X[i + 2] - Y[j + 2]);
  const near = (X, Y, i, x, y) => { for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (d(X, Y, i, ((y + dy) * w + x + dx) * 3) <= SAME) return true; return false; };
  for (let y = 3; y < h - 3; y++) for (let x = 3; x < w - 3; x++) {
    const i = (y * w + x) * 3;
    if (d(P, Q, i, i) <= SAME || (near(P, Q, i, x, y) && near(Q, P, i, x, y))) continue;
    const k = `${(l + x) >> 4},${(t + y) >> 4}`; blocks.set(k, (blocks.get(k) ?? 0) + 1);
  }
  const hot = new Set([...blocks].filter(([, n]) => n >= BLOCK_PX).map(([k]) => k)), out = [];
  for (const k0 of hot) {
    const todo = [k0], box = [Infinity, Infinity, -Infinity, -Infinity]; let px = 0; hot.delete(k0);
    while (todo.length) {
      const [x, y] = todo.pop().split(',').map(Number); px += blocks.get(`${x},${y}`);
      box[0] = Math.min(box[0], x * 16); box[1] = Math.min(box[1], y * 16); box[2] = Math.max(box[2], x * 16 + 16); box[3] = Math.max(box[3], y * 16 + 16);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const n = `${x + dx},${y + dy}`; if (hot.delete(n)) todo.push(n); }
    }
    out.push({ box, px });
  }
  return { out, px: [...blocks.values()].reduce((a, n) => a + n, 0) };
};
// What sits in a region: the smallest named things of either frame that overlap it.
const what = (box, ...ss) => {
  const items = ss.flatMap(s => [...s.parts, ...s.rows.map(r => [`row ${r.n}`, r.tr]), ['title', s.title]]);
  const hit = items.filter(([, r]) => { const m = meet(r, box); return m[2] > m[0] && m[3] > m[1]; }).sort((a, b) => (a[1][2] - a[1][0]) * (a[1][3] - a[1][1]) - (b[1][2] - b[1][0]) * (b[1][3] - b[1][1]));
  return [...new Set(hit.map(([k]) => k))].slice(0, 2).join(' / ') || 'nothing named';
};
const BLANK = 0.05; // under 5% of the card's box painted: neither card nor tile (a blank frame measures 0.1-0.4%, the lowest real one 30%+)
const SECTIONS = { Trends: ['#race-panel', null, 'race'], Profiles: ['#stats-panel', '#stats-card', 'stats-table'], Matchups: ['#pairwise-panel', '#pairwise-card', 'pairwise'] };
// The frames painted around one open or close, each with the sample it was painted from; `post`: after the press.
const film = async (p, cfg, act, to) => {
  const cdp = p.__cdp ??= await p.createCDPSession(), data = [];
  const W = await p.evaluate(c => { Object.assign(window.__film, { cfg: c, s: [], on: true }); return [innerWidth, innerHeight]; }, cfg);
  const on = f => { data.push(f.data); cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {}); };
  cdp.on('Page.screencastFrame', on);
  await cdp.send('Page.startScreencast', { format: 'png', everyNthFrame: 1, maxWidth: W[0], maxHeight: W[1] });
  await sleep(400);
  const mark = await p.evaluate(() => window.__film.k);
  await act();
  await p.waitForFunction(id => Math.abs(document.getElementById(id).getBoundingClientRect().top) < 2, { timeout: 15000, polling: 100 }, to).catch(() => {});
  await sleep(1300);
  await cdp.send('Page.stopScreencast'); cdp.off('Page.screencastFrame', on);
  const s = await p.evaluate(() => { window.__film.on = false; return window.__film.s; });
  const frames = data.map(png).map(f => { const i = ((f.h - 3) * f.w + 2) * 4; return { ...f, k: f.px[i + 2] === 90 ? f.px[i] + 256 * f.px[i + 1] : 0 }; }).filter(f => f.k >= mark && s[f.k]).sort((a, b) => a.k - b.k);
  // The last frame from before the press, then every frame after it, in the order they were painted (the screencast can
  // deliver them out of order).
  return Object.assign(frames.filter((f, i) => f.k > mark || frames[i + 1]?.k > mark).map(f => ({ ...f, s: s[f.k], post: f.k > mark })), { S: s });
};
// The fades of what a card adds (Section's IN and OUT, globals.css' add-in and add-out: ease-out over 300 and 120 ms) take
// FADE_SPAN of their time to pass from 10% to 90% (or back; cubic-bezier(0, 0, 0.58, 1)). A drop-out (gone for one frame,
// then back) is a pop over any gap.
const IN_MS = 300, OUT_MS = 120, FADE_SPAN = 0.679;
// Judges one film for all three checks; returns their findings (the frames are dropped after).
const judge = (fr, name, how, state) => {
  const out = { name, blank: [], same: [], clean: [], cal: {} }, post = fr.filter(f => f.post);
  if (post.length < 3) { out.same.push(`${name}: only ${post.length} frames painted`); return out; }
  const ref = how === 'open' ? post.at(-1).s.box : fr[0].s.box; // the card's box (Trends: its opened tile)
  fr.forEach(f => { f.ink = share(f, ref, (r, g, b) => !PAGE(r, g, b)); });
  post.forEach((f, i) => f.ink < BLANK && out.blank.push(`${name}: frame ${i + 1} of ${post.length} is blank (${(100 * f.ink).toFixed(1)}% painted in the card's box)`));
  out.cal.ink = Math.min(...post.map(f => f.ink));
  // The swap (the page's jump, sample kSwap): the last frame painted before it, and the first after it with anything
  // painted. The screencast drops frames on a busy machine: a frame either side counts only if nothing moved between
  // it and the swap (every sample in between has its box and scroll) or every frame in between was captured (blank
  // ones); otherwise the hand-over was not seen and the film is taken again.
  const S = fr.S, yEnd = post.at(-1).s.y, kSwap = S.findLastIndex(x => x && Math.abs(x.y - yEnd) > 2) + 1;
  const i = post.findLastIndex(f => f.k < kSwap), j = post.findIndex(f => f.k >= kSwap && f.ink >= BLANK), caught = new Set(fr.map(f => f.k));
  const still = (a, b) => S.slice(a, b + 1).every(x => x && Math.abs(x.y - S[a].y) <= 2 && x.box.every((v, n) => Math.abs(v - S[a].box[n]) <= 0.5));
  const seen = (a, b) => still(a, b) || Array.from({ length: b - a + 1 }, (_, n) => a + n).every(k => caught.has(k));
  if (i < 0 || j < 0 || !seen(post[i].k, kSwap - 1) || !seen(kSwap, post[j].k)) out.missed = true;
  else if (name.startsWith('Trends') && post[j].w < DESK_MIN_W) out.cal.swap = 0; // Trends' phone legend steps 4px at its jump (its own, out of this work)
  else {
    const a = post[i], b = post[j], box = (how === 'open' ? b : a).s.box;
    const moved = Math.max(...a.s.box.map((v, n) => Math.abs(v - b.s.box[n])));
    if (moved > 2) out.same.push(`${name}: the box moves ${moved.toFixed(0)}px at the swap`);
    const { out: rs, px } = regions(a, b, box);
    out.cal.swap = px;
    if (rs.length) out.same.push(`${name}: at the swap (frame ${i + 1} → ${j + 1}) the picture changes at ${rs.slice(0, 4).map(r => `${what(r.box, a.s, b.s)} (${r.box[2] - r.box[0]}x${r.box[3] - r.box[1]} at ${r.box[0]},${r.box[1]})`).join('; ')}${rs.length > 4 ? ` and ${rs.length - 4} more` : ''}`);
    const still = regions(post.at(-2), post.at(-1), box);
    out.cal.still = still.px;
  }
  // While it glides: what the card adds (and the tile's "Open ↓", the Leader, the row names) fades; nothing appears,
  // vanishes or drops out between two frames painted one after the other. Blank frames are A's; they are skipped here.
  const seq = fr.filter(f => f.ink >= BLANK), gap = (a, b) => b.k - a.k - fr.filter(f => f.ink < BLANK && f.k > a.k && f.k < b.k).length;
  const at = n => fr.indexOf(seq[n]) + (fr[0].post ? 1 : 0); // a frame's number after the press
  const keys = new Set(seq.flatMap(f => f.s.parts.map(([k]) => k)));
  // Two frames painted one after the other can still lie far apart in time: on a busy machine the page draws a frame every
  // 50-150 ms, and the compositor runs the fades (opacity) between them, so a frame's pixels can be most of a 120 ms fade
  // ahead of the page it was painted from (measured: drawn gone while the page still had the part at 1.00, 0.04 a frame
  // later). So a change the pixels show in one frame is judged on the page's own frames from just before the first to just
  // after the second (every one sampled, each with its frame time): a pop is the part's opacity crossing from 10% to 90%
  // (or back) between two of them closer in time than its fade takes to, a fade that does not run or ran out unpainted.
  const popped = (k, ka, kb, dir) => {
    const o = x => (x ? Math.max(0, ...x.parts.filter(([q]) => q === k).map(p => p[2])) : NaN);
    for (let j = Math.max(0, ka - 1); j < Math.min(S.length - 1, kb + 1); j++) {
      const a = o(S[j]), b = o(S[j + 1]), dt = S[j + 1]?.t - S[j]?.t;
      if (!(dir > 0 ? a <= 0.1 && b >= 0.9 : a >= 0.9 && b <= 0.1)) continue;
      if (dt < FADE_SPAN * (dir > 0 ? IN_MS : OUT_MS)) return `the page's opacity ${a.toFixed(2)} → ${b.toFixed(2)} in ${Math.round(dt)} ms`;
    }
    return null;
  };
  for (const k of keys) {
    if (name.startsWith('Trends') && k === 'Open ↓') continue; // Trends' tile hides it at once too, by design so far
    const d = seq.map(f => dark(f, f.s.parts.filter(([q]) => q === k).map(([, r]) => meet(r, f.s.box))));
    const top = Math.max(...d); if (top < 40) continue;
    const r = d.map(v => v / top);
    for (let n = 1; n < seq.length; n++) {
      if (gap(seq[n - 1], seq[n]) > 1) continue; // a frame between them was not captured
      if (seq[n].s.st !== seq[n - 1].s.st) continue; // scrolled into or out of the card's view (a closing card returns to its top), not drawn or dropped
      if (r[n - 1] <= 0.1 && r[n] >= 0.9) { const p = popped(k, seq[n - 1].k, seq[n].k, 1); if (p) out.clean.push(`${name}: ${k} appears in one frame (${at(n - 1)} → ${at(n)}, ${p})`); }
      if (r[n - 1] >= 0.9 && r[n] <= 0.1) {
        const p = r[n + 1] >= 0.8 ? 'and is back the next' : popped(k, seq[n - 1].k, seq[n].k, -1);
        if (p) out.clean.push(`${name}: ${k} ${r[n + 1] >= 0.8 ? 'drops out for one frame' : 'vanishes in one frame'} (${at(n - 1)} → ${at(n)}, ${p})`);
      }
    }
  }
  const torn = new Map(), tips = [], bars = [], jumps = [];
  seq.forEach((f, n) => {
    // A scrolled card closes from where it is: its content never jumps to its top in one frame (it did as the glide back started).
    // (A smooth scroll back that a slow frame stretches is moving already: the jump starts from a still scroll.)
    if (n > 1 && gap(seq[n - 1], f) <= 1 && Math.abs(f.s.st - seq[n - 1].s.st) >= 30 && seq[n - 1].s.st === seq[n - 2].s.st) jumps.push(`${seq[n - 1].s.st} → ${f.s.st}px (${at(n - 1)} → ${at(n)})`);
    const [l, t, r, b] = f.s.box;
    for (const row of f.s.rows) {
      if (!row.hit || row.o < 0.99 || row.cy[0] < Math.max(t, 44, f.s.head - 1) || Math.max(row.cy[1], row.nx[3]) > Math.min(b, f.h) || row.nx[0] < l || row.nx[2] > r) continue; // clipped, or under the sticky bar or the card's pinned header (scrolled)
      if (share(f, [row.cx[0], row.cy[0], row.cx[1], row.cy[1]], INK) * (row.cx[1] - row.cx[0]) * (row.cy[1] - row.cy[0]) / 4 < 8) continue; // no numbers drawn
      if (!anyInk(f, [row.nx[0], row.cy[0], row.nx[2], row.cy[1]], INK) && !torn.has(row.n)) torn.set(row.n, at(n));
    }
    if (f.post && f.s.tip && share(f, f.s.tip, (r, g, b) => r + g + b >= 759) > 0.5) tips.push(at(n));
    // Trends' tile shows its scrollbars while gliding too (its own, out of this work): judged on Profiles and Matchups.
    if (state === 'default' && !name.startsWith('Trends') && !f.s.card && f.s.sc && thumb(f, meet(f.s.sc, f.s.box)) >= 30) bars.push(at(n));
  });
  for (const [row, n] of torn) out.clean.push(`${name}: row "${row}" has its numbers but no name (frame ${n})`);
  if (tips.length) out.clean.push(`${name}: a hover tooltip shows with the pointer still (frames ${tips[0]}–${tips.at(-1)})`);
  if (bars.length) out.clean.push(`${name}: a scrollbar shows on the gliding tile (frames ${bars[0]}–${bars.at(-1)})`);
  if (jumps.length) out.clean.push(`${name}: the content's scroll jumps in one frame (${jumps.join(', ')})`);
  return out;
};
let filmed;
// Desktop sizes only: in the phone layout (DESK_MIN_W) there are no tiles and no hand-over (owner, 2026-11-15: each part is one full window
// on a phone, PhoneStats), which phone-stats-windows checks instead.
const films = () => (filmed ??= alone(async () => {
  const out = [];
  for (const [w, h] of [[1440, 900], [1512, 982], [1728, 1117]]) {
    const p = await pageAt(w, h, 'race', undefined, true);
    // Puppeteer launches Chrome with --hide-scrollbars; the films show them, as a mouse user's browser does.
    await (p.__cdp ??= await p.createCDPSession()).send('Emulation.setScrollbarsHidden', { hidden: false });
    await clickText(p, 'Skip'); await sleep(1000); // the replay over, only the glides change pixels
    // The stream held while filming (fix-final): a live hand landing at a swap changed the Leader and the rows between
    // the frames compared, which no hand-over does. The figures stay as loaded; every comparison is the same.
    await p.evaluate(() => { window.__stream.scripted = true; });
    await goto(p, 'stats'); await sleep(1500);
    await filmable(p);
    for (const [sec, [tile, card, screen]] of Object.entries(SECTIONS)) {
      const take = async (how, state, act) => {
        for (let n = 1; ; n++) {
          await sleep(800);
          const fr = await film(p, { tile, card, screen }, act, how === 'open' ? screen : 'stats');
          const r = judge(fr, `${sec} ${how} ${w}x${h}${state === 'default' ? '' : ` (${state})`}`, how, state);
          if (!r.missed || n === 4) { if (r.missed) r.same.push(`${r.name}: the swap was not captured in 4 films`); out.push(r); return; }
          await (how === 'open' ? back() : open()); await sleep(2500); // undo it and film it again
        }
      };
      const open = async () => { const pt = await p.evaluate(s => { const b = document.querySelector(s).getBoundingClientRect(); return [b.left + b.width / 2, b.top + 20]; }, tile); await p.mouse.click(pt[0], pt[1]); };
      const back = () => clickPrefix(p, 'Back to overview'), esc = () => p.keyboard.press('Escape');
      await take('open', 'default', open); await take('close by Back', 'default', back);
      await take('open', 'default', open); await take('close by Escape', 'default', esc);
      if (sec === 'Trends') continue;
      // The viewer changes the card, then closes and opens it again.
      await open(); await sleep(3000);
      const changed = await p.evaluate(c => {
        const q = s => [...document.querySelectorAll(`${c} ${s}`)];
        const press = (s, t) => { const b = q(s).find(e => e.textContent.trim().startsWith(t) && !e.disabled); b?.click(); return !!b; };
        if (c === '#pairwise-card') return press('button', 'All models') ? 'lineup All models' : '';
        const did = [press('thead th button', 'VPIP') && 'sorted by VPIP', press('button', 'All models') && 'All models'];
        q('tbody tr td').filter((_, i, a) => i === 0 || i === Math.floor(a.length / 2)).forEach(td => td.click());
        return did.filter(Boolean).concat('2 rows picked').join(', ');
      }, card);
      await sleep(800);
      const scrolled = await p.evaluate(c => { const s = document.querySelector(`${c} .panel-scroll`); s.scrollTop = 60; return s.scrollTop; }, card);
      await sleep(500);
      const state = `${changed}${scrolled ? `, scrolled ${scrolled}px` : ''}`;
      await take('close by Back', state, back); await take('open', state, open);
      await back(); await sleep(2500);
    }
    // A hand landing mid-glide (review 3, finding 11: with the stream held, nothing covered it): per section, an open and
    // a close with a stats message 100 ms after the press, the table's hand count one more each take, one more hand for the last model, which then leads (a
    // re-sort), and one of its pairs changed. Judged by handover-no-blank and glide-clean only: the figures change at the
    // swap by design. Filmed after every other take, so the changed figures meet none of them.
    const st = (await engineStats(p))?.stats;
    let landed = 0;
    if (st?.models?.length > 1) for (const [sec, [tile, card, screen]] of Object.entries(SECTIONS)) {
      const open = async () => { const pt = await p.evaluate(s => { const b = document.querySelector(s).getBoundingClientRect(); return [b.left + b.width / 2, b.top + 20]; }, tile); await p.mouse.click(pt[0], pt[1]); };
      for (const how of ['open', 'close by Back']) {
        const act = async () => {
          await (how === 'open' ? open() : clickPrefix(p, 'Back to overview')); await sleep(100);
          await p.evaluate((st, n) => {
            const s = structuredClone(st), ms = [...s.models].sort((a, b) => b.bb100 - a.bb100), top = ms[0], last = ms.at(-1);
            last.hands += n; last.net_chips += 1000 * n; last.bb100 = top.bb100 + 5 * n;
            const v = last.vs?.[top.name]; if (v) { v.hands += n; v.net_chips += 100 * n; }
            // As the engine sends a hand (review 4, finding 13): the envelope with the table's hand count one up per take,
            // every model's name in order, and the changed row, so Trends' timeline stretches mid-glide.
            const { models, ...envelope } = s;
            window.__stream.feed({ type: 'stats', payload: { ...envelope, scope: { ...envelope.scope, hands: envelope.scope.hands + n }, model_names: models.map(m => m.name), changed: [last] } });
          }, st, ++landed);
        };
        await sleep(800);
        const fr = await film(p, { tile, card, screen }, act, how === 'open' ? screen : 'stats');
        out.push({ ...judge(fr, `${sec} ${how} ${w}x${h} (a hand landing)`, how, 'default'), same: [], missed: false });
      }
      await sleep(2500);
    }
    // A real pointer move over a cell still shows its readout.
    await (async () => {
      await p.mouse.click(...await p.evaluate(() => { const b = document.querySelector('#pairwise-panel').getBoundingClientRect(); return [b.left + b.width / 2, b.top + 20]; }));
      await sleep(3000);
      const c = await p.evaluate(() => [...document.querySelectorAll('#pairwise-card td[data-hands]')].map(e => { const b = e.getBoundingClientRect(); return [e, b.left + b.width / 2, b.top + b.height / 2]; }).find(([e, x, y]) => e.contains(document.elementFromPoint(x, y)))?.slice(1));
      if (c) { await p.mouse.move(c[0] - 3, c[1] - 3); await p.mouse.move(c[0], c[1], { steps: 3 }); await sleep(600); }
      if (!c || !await p.evaluate(() => !!document.querySelector('#pairwise-card [role=tooltip]'))) out.push({ blank: [], same: [], clean: [`Matchups ${w}x${h}: a real pointer move over a cell shows no readout`], cal: {} });
    })();
    await p.close();
  }
  return out;
}));
const report = (key, ok) => async () => {
  const fs = await films(), bad = fs.flatMap(f => f[key]), n = fs.filter(f => f.cal.ink !== undefined).length;
  const by = ['Trends', 'Profiles', 'Matchups'].map(x => `${x} ${bad.filter(b => b.startsWith(x)).length}`).join(', ');
  return { pass: !bad.length, detail: bad.length ? `${bad.length} (${by}): ${bad.slice(0, 12).join('; ')}${bad.length > 12 ? '; …' : ''}` : ok(fs, n) };
};
main(() => check('handover-no-blank', 'Opening and closing Trends, Profiles and Matchups (Back to overview and Escape, 1440x900, 1512x982, 1728x1117; phones have no hand-over) never paints a frame with neither the card nor the tile in the card\'s box', report('blank',
  (fs, n) => `${n} opens and closes filmed, at least ${(100 * Math.min(...fs.map(f => f.cal.ink ?? 1))).toFixed(0)}% of the card's box painted in every frame`)));
main(() => check('handover-same-picture', 'At each hand-over between tile and card (opening and closing, as opened and after the viewer changed the lineup, the sort, All models, picked rows or the scroll), the last frame before the swap and the first after it show the same picture in the card\'s box, the box itself within 2px', report('same',
  (fs, n) => `${n} hand-overs, changed pixels at the swap ≤ ${Math.max(...fs.map(f => f.cal.swap ?? 0))}, at rest ≤ ${Math.max(...fs.map(f => f.cal.still ?? 0))}`)));
main(() => check('glide-clean', 'While a tile glides to its card and back: no scrollbar on it, no hover readout the pointer did not ask for (a real move still shows one), no row with numbers but no name, no scroll jumping in one frame, and nothing the card adds (Lineup, Total, extra columns, the definition and button rows, Open ↓, the Leader, the names) appears, vanishes or drops out in one frame', report('clean',
  (fs, n) => `${n} glides, every frame clean`)));
// Closing a card marked the room as leaving (what the card adds fades out) and nothing cleared it: a card reached
// afterwards without its tile (wheel, keys, Next) showed no extra columns, group header, button row, definition or Total.
main(() => check('card-adds-after-close', 'After Profiles or Matchups is opened and closed with Back to overview, its card reached by paging shows everything it adds (extra columns, group header, button row, definition line, Total) at full opacity', async () => {
  const low = [];
  for (const [tile, card, screen] of [['#stats-panel', '#stats-card', 'stats-table'], ['#pairwise-panel', '#pairwise-card', 'pairwise']]) {
    await goto(pg, 'stats'); await sleep(1500);
    await pg.mouse.click(...await pg.evaluate(s => { const b = document.querySelector(s).getBoundingClientRect(); return [b.left + b.width / 2, b.top + 20]; }, tile));
    await sleep(3000); await clickPrefix(pg, 'Back to overview'); await sleep(2500);
    await goto(pg, screen); await sleep(1500);
    const r = await pg.evaluate(c => {
      const ps = [...document.querySelectorAll(`${c} :is(.add-in, .added)`)].filter(e => { const b = e.getBoundingClientRect(); return b.width > 0 && b.height > 0; });
      return { n: ps.length, lo: Math.min(1, ...ps.map(e => +getComputedStyle(e).opacity)) };
    }, card);
    if (!r.n || r.lo < 0.99) low.push(`${screen}: ${r.n} parts, lowest opacity ${r.lo.toFixed(2)}`);
  }
  await goto(pg, 'stats'); await sleep(500);
  return { pass: !low.length, detail: low.length ? low.join('; ') : 'every part the cards add at opacity 1' };
}));

// --- Matchups and Profiles opened ---
main(() => check('matchups-no-fade', 'Opening Matchups grows the matrix without fading it', async () => {
  await goto(pg, 'stats'); await sleep(1500);
  const box = await pg.evaluate(() => { const b = document.querySelector('#pairwise-panel').getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; });
  await pg.mouse.click(box[0], box[1]);
  let min = 1;
  for (let i = 0; i < 14; i++) {
    await sleep(50);
    const o = await pg.evaluate(() => {
      const op = e => { let v = 1; for (; e; e = e.parentElement) v *= +getComputedStyle(e).opacity; return v; };
      const ts = [...document.querySelectorAll('table')].filter(t => { const b = t.getBoundingClientRect(); return b.width > 200 && b.top < innerHeight && b.bottom > 0 && b.left < innerWidth && b.right > 0; });
      return ts.length ? Math.max(...ts.map(op)) : 1;
    });
    min = Math.min(min, o);
  }
  return { pass: min >= 0.95, detail: `lowest matrix opacity ${min.toFixed(2)}` };
}));
// Every matrix cell has one shape, and the matrix grows from the tile into the card without stretching: the card's
// cells have the tile's shape. Was "squares on the tile and in the card" until 2026-11-08, when the overview took the
// table stage's width (page-edges-match): square cells could not fill the wider Matchups tile, so they widen with the
// column (full figures), never taller than wide.
main(() => check('matchups-cell-shape', 'Matchups cells: one shape on the tile, never taller than wide; the card\'s cells the tile\'s shape (the matrix grows without stretching)', async () => {
  const shape = sel => pg.evaluate(sel => {
    const c = [...document.querySelectorAll(`${sel} td[data-cell]`)].map(e => e.getBoundingClientRect()).filter(r => r.width > 4 && r.height > 4).map(r => r.width / r.height);
    return c.length ? { lo: Math.min(...c), hi: Math.max(...c) } : null;
  }, sel);
  await goto(pg, 'stats'); await sleep(1500); const tile = await shape('#pairwise-panel');
  await goto(pg, 'pairwise'); await sleep(1500); const card = await shape('#pairwise-card');
  if (!tile || !card) return { pass: false, detail: 'no cells' };
  const ok = tile.hi / tile.lo <= 1.02 && tile.lo >= 0.98 && Math.abs(card.lo / tile.lo - 1) <= 0.05 && card.hi / card.lo <= 1.02;
  return { pass: ok, detail: `tile ${tile.lo.toFixed(2)}–${tile.hi.toFixed(2)}:1, card ${card.lo.toFixed(2)}–${card.hi.toFixed(2)}:1 (width:height)` };
}));
main(() => check('profiles-table-only', 'Opened Profiles shows the table only', async () => {
  await goto(pg, 'stats-table'); await sleep(1500);
  const t = await pg.evaluate(() => { const s = document.getElementById('stats-table'); const b = s.getBoundingClientRect(); return `${s.innerText}\n${[...document.querySelectorAll('.card-chrome')].filter(c => { const r = c.getBoundingClientRect(); return r.top >= -2 && r.top < innerHeight / 2 && r.width > 900; }).map(c => c.innerText).join('\n')}`; });
  const bad = ['with its 95% interval', '±'].filter(s => t.includes(s));
  return { pass: bad.length === 0, detail: bad.length ? `found ${bad.join(', ')}` : 'ok' };
}));

// A detail screen shows its own card alone: no other card peeking out behind or beside it.
main(() => check('detail-alone', 'An opened card is the only card visible (no card peeking out behind it)', async () => {
  const bad = [];
  for (const id of ['race', 'stats-table', 'pairwise']) {
    await goto(pg, id); await sleep(1500);
    const n = await pg.evaluate(() => [...document.querySelectorAll('.card-chrome')].filter(c => {
      const r = c.getBoundingClientRect(); if (r.width < 40 || r.height < 40) return false;
      const vis = Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 44)) * Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0));
      let o = 1; for (let e = c; e; e = e.parentElement) o *= +getComputedStyle(e).opacity;
      return vis > 400 && o > 0.05;
    }).length);
    if (n > 1) bad.push(`${id}: ${n} cards visible`);
  }
  return { pass: !bad.length, detail: bad.length ? bad.join(', ') : 'each opened card is alone' };
}));
// The Matchups tile is a readable preview: its cells show numbers.
main(() => check('matchups-tile-numbers', 'The Matchups tile shows a number in its cells', async () => {
  await goto(pg, 'stats'); await sleep(1500);
  const r = await pg.evaluate(() => { const cells = [...document.querySelectorAll('#pairwise-panel td')].filter(c => c.getBoundingClientRect().width > 4); const withNum = cells.filter(c => /[0-9]/.test(c.textContent)); const fs = withNum.length ? parseFloat(getComputedStyle(withNum[0]).fontSize) : 0; return { cells: cells.length, withNum: withNum.length, fs }; });
  return { pass: r.withNum >= r.cells * 0.5 && r.fs >= 10, detail: `${r.withNum}/${r.cells} cells with numbers, ${r.fs}px text` };
}));

// Owner's rules from 2026-11-07: Profiles leads with Hands (no bb/100 on the tile, no rank spread); no scope line,
// session picker or Bars view on the cards; Matchups gets the wider tile; tiles never scroll. 2026-11-08: the card
// shows every stat at once, the "Last 50 hands" sparkline gone (see profiles-all-stats, profiles-no-sparkline).
const PROFILE_STATS = ['Hands', 'bb/100', 'All-in adj.', 'VPIP', 'PFR', '3-bet', 'AF', 'C-bet', 'Fold to c-bet', 'WTSD', 'W$SD', 'Fold when check free', 'Misses'];
// A header's label: its sort button's text (the th also holds its tooltip's), or the th's own (the tile, Model).
const headLabels = (p, sel) => p.evaluate(sel => [...document.querySelectorAll(`${sel} thead tr:last-child th`)].map(th => (th.querySelector('button') ?? th).textContent.trim()), sel);
main(() => check('profiles-columns', 'Profiles columns are Model, Hands, VPIP, PFR, AF (tile), then Model and every stat in order (card)', async () => {
  await goto(pg, 'stats'); await sleep(1500); const tile = (await headLabels(pg, '#stats-panel')).join(',');
  await goto(pg, 'stats-table'); await sleep(1500); const card = (await headLabels(pg, '#stats-card')).join(',');
  return { pass: tile === 'Model,Hands,VPIP,PFR,AF' && card === ['Model', ...PROFILE_STATS].join(','), detail: `tile ${tile} | card ${card}` };
}));
// Owner, 2026-11-08: "the last 50 hands in profiles just sucks. they look like straight lines. plus we don't need a
// line graph considering trends covers that."
main(() => check('profiles-no-sparkline', 'The opened Profiles card has no Last 50 hands column and no sparkline', async () => {
  await goto(pg, 'stats-table'); await sleep(1500);
  const r = await pg.evaluate(() => ({ head: [...document.querySelectorAll('#stats-card thead th')].some(th => th.textContent.trim().startsWith('Last 50')), lines: document.querySelectorAll('#stats-card tbody svg polyline').length }));
  return { pass: !r.head && !r.lines, detail: `${r.head ? 'a Last 50 hands column' : 'no trend column'}, ${r.lines} sparklines` };
}));
// Owner, 2026-11-08: "when I click into profiles we should include c bet, fold to cbet and all the other stats
// outright." Every stat at once (no "All stats" link), all in view without a sideways scroll at his two laptop
// windows; names whole, the Model column hugging them (no band before Hands), no figure clipped.
main(() => check('profiles-all-stats', 'The opened Profiles card shows all 13 stats at once at 1440x900 and 1728x1117: no All stats link, no sideways scroll, names whole and hugged, figures unclipped', async () => {
  const bad = [], seen = [];
  for (const [w, h] of [[1440, 900], [1728, 1117]]) {
    const p2 = await sharedAt(w, h, 'stats-table');
    const r = await p2.evaluate(() => {
      const card = document.getElementById('stats-card'), sc = card.querySelector('.panel-scroll'), box = sc.getBoundingClientRect();
      const ths = [...card.querySelectorAll('thead tr:last-child th')].slice(1);
      const shown = ths.filter(th => { const b = th.getBoundingClientRect(); return b.width >= 20 && b.left >= box.left - 1 && b.right <= box.right + 1; }).map(th => (th.querySelector('button') ?? th).textContent.trim());
      const names = [...card.querySelectorAll('tbody th [translate=no]')].filter(n => n.getBoundingClientRect().width > 0);
      // The Model column's room after its widest name (and its warning mark): the cell's padding, nothing more.
      const slack = Math.min(...[...card.querySelectorAll('tbody th[scope=row]')].filter(t => t.getBoundingClientRect().height > 4).map(t => t.getBoundingClientRect().right - t.firstElementChild.getBoundingClientRect().right));
      return {
        shown, sideways: sc.scrollWidth - sc.clientWidth, slack,
        cut: names.filter(n => n.scrollWidth > n.clientWidth + 1).map(n => n.textContent),
        clipped: [...card.querySelectorAll('tbody td')].filter(td => td.scrollWidth > td.clientWidth + 1).map(td => td.textContent.trim()),
        link: [...card.querySelectorAll('button')].some(b => /^(All stats|Fewer stats)/.test(b.textContent.trim())),
      };
    });
    const missing = PROFILE_STATS.filter(l => !r.shown.includes(l));
    seen.push(`${w}x${h}: ${r.shown.length} stats in view, ${Math.round(r.slack)}px after the widest name`);
    if (missing.length) bad.push(`${w}x${h}: not in view: ${missing.join(', ')}`);
    if (r.sideways > 1) bad.push(`${w}x${h}: scrolls ${r.sideways}px sideways`);
    if (r.link) bad.push(`${w}x${h}: an All stats link`);
    if (r.cut.length) bad.push(`${w}x${h}: names cut: ${r.cut.join(', ')}`);
    if (r.clipped.length) bad.push(`${w}x${h}: figures clipped: ${r.clipped.slice(0, 4).join(', ')}`);
    if (r.slack > 24) bad.push(`${w}x${h}: ${Math.round(r.slack)}px empty after the widest name`);
  }
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : seen.join(' | ') };
}));
// Owner, 2026-11-08: "we shouldn't care about errors, latency and cost per hand considering it's all coming from
// openrouter." No Errors, Latency or Cost column in the card (with All stats opened, where an older build kept them),
// and no error rate, retry rate, latency or cost in the model drawer.
main(() => check('profiles-no-llm-cost', 'No Errors, Latency or Cost columns in the Profiles card, and no error, retry, latency or cost figures in the model drawer', async () => {
  await goto(pg, 'stats-table'); await sleep(1500);
  const more = await clickPrefix(pg, 'All stats'); if (more) await sleep(800);
  const heads = await headLabels(pg, '#stats-card');
  if (more) { await clickPrefix(pg, 'Fewer stats'); await sleep(500); }
  const opened = await pg.evaluate(() => { const a = document.querySelector('#stats-card tbody th a[href^="#model="]'); a?.click(); return !!a; });
  await sleep(1200);
  const drawer = await pg.evaluate(() => { const d = document.querySelector('dialog[open]'); return d && [...d.querySelectorAll('h3, dt')].map(e => e.textContent.trim()); });
  if (drawer) { await pg.keyboard.press('Escape'); await sleep(800); }
  const bad = [...heads.filter(t => /^(Errors|Latency|Cost)/.test(t)).map(t => `card column ${t}`), ...(drawer ?? []).filter(t => /error|retry|latency|cost/i.test(t)).map(t => `drawer ${t}`)];
  if (!opened || !drawer) bad.push('the drawer did not open');
  return { pass: !bad.length, detail: bad.join(', ') || `card: ${heads.length - 1} stat columns; drawer: ${drawer.join(', ')}` };
}));
// Owner, 2026-11-08, on errors that are the model's own (an illegal or unreadable reply, played as a fold): "oh okay
// that'd be great to track". The card's Misses column shows the engine's miss_rate for each row (one decimal; a dash
// from an engine without it), its header says what it counts, and it sorts lowest first (lower is better).
main(() => check('profiles-misses', 'The Profiles card\'s Misses column shows the engine\'s miss_rate per model, defines it, and sorts lowest first', async () => {
  // At rest: a replayed row shows a dash for Misses (the timeline does not carry it), so a replay still playing is skipped.
  await goto(pg, 'race'); await sleep(800); await clickText(pg, 'Skip'); await sleep(800);
  await goto(pg, 'stats-table'); await sleep(1500);
  // The all-time stats, from the engine the page's build points at.
  const e = await engineStats(pg);
  if (!e) return { pass: false, detail: 'the page never opened the engine stream' };
  const r = await pg.evaluate(async (url, models) => {
    const ths = [...document.querySelectorAll('#stats-card thead tr:last-child th')];
    const i = ths.findIndex(th => th.querySelector('button')?.textContent.trim() === 'Misses');
    if (i < 0) return { err: 'no Misses column' };
    const rows = [...document.querySelectorAll('#stats-card tbody tr')].filter(tr => tr.querySelector('th a'))
      .map(tr => { const name = tr.querySelector('th [translate=no]').textContent; return { name, cell: tr.children[i].textContent.trim(), rate: models.find(m => m.name === name)?.miss_rate }; });
    return { url, rows, tip: ths[i].querySelector('[role=tooltip]')?.textContent ?? '' };
  }, e.url, e.stats.models);
  if (r.err) return { pass: false, detail: r.err };
  const sortBy = label => pg.evaluate(label => {
    const th = [...document.querySelectorAll('#stats-card thead tr:last-child th')].find(t => t.querySelector('button')?.textContent.trim() === label);
    th?.querySelector('button').click();
  }, label);
  const ariaSort = label => pg.evaluate(label => [...document.querySelectorAll('#stats-card thead tr:last-child th')].find(t => t.querySelector('button')?.textContent.trim() === label)?.getAttribute('aria-sort'), label);
  await sortBy('Misses'); await sleep(600); const order = await ariaSort('Misses');
  await sortBy('bb/100'); await sleep(600); // back to the default order
  const off = r.rows.filter(({ cell, rate }) => (rate == null ? cell !== '—' : !/^\d+\.\d%$/.test(cell) || Math.abs(parseFloat(cell) - rate * 100) > 0.1));
  const bad = [];
  if (!r.rows.length) bad.push('no rows');
  if (off.length) bad.push(`cells off the engine: ${off.slice(0, 3).map(o => `${o.name} ${o.cell} vs ${o.rate}`).join(', ')}`);
  if (!/illegal or unreadable/.test(r.tip)) bad.push(`header says "${r.tip.slice(0, 60)}"`);
  if (order !== 'ascending') bad.push(`first sort ${order}, not ascending`);
  const shown = r.rows.filter(o => o.rate != null).map(o => `${o.name} ${o.cell}`);
  return { pass: !bad.length, detail: bad.join('; ') || `${r.rows.length} rows match ${r.url}${shown.length ? ` (${shown.slice(0, 3).join(', ')}…)` : ' (no miss_rate from this engine: dashes)'}; sorts lowest first` };
}));
// The Profiles tile names its models (truncated if need be) at every overview size, not logos alone.
main(() => check('profiles-tile-names', 'The Profiles tile shows model names at 1440x900 and 1728x1117', async () => {
  const bad = [];
  for (const [w, h] of [[1440, 900], [1728, 1117]]) {
    const p2 = await sharedAt(w, h);
    const n = await p2.evaluate(() => [...document.querySelectorAll('#stats-panel tbody th span[translate=no]')].filter(e => e.getBoundingClientRect().width > 30).length);
    if (n < 5) bad.push(`${w}x${h}: ${n} names visible`);
  }
  return { pass: !bad.length, detail: bad.join(', ') || 'names visible at both sizes' };
}));
// No hole between the names and Hands on the Profiles tile (owner, repeatedly, 2026-11-08): the space from the
// end of the longest name to the Hands figures is no bigger than the space between two number columns.
main(() => check('profiles-no-name-gap', 'The Profiles tile has no gap between the model names and the Hands column', async () => {
  const bad = [], seen = [];
  for (const [w, h] of [[1440, 900], [1728, 1117], [1910, 1278]]) {
    const p2 = await sharedAt(w, h);
    // The Model column hugs the longest name (only its cell padding after it), and no name is cut short.
    const r = await p2.evaluate(() => {
      const ths = [...document.querySelectorAll('#stats-panel tbody th')].filter(t => t.getBoundingClientRect().height > 4);
      const names = ths.map(t => t.querySelector('[translate=no]')).filter(Boolean);
      const nameEnd = Math.max(...names.map(n => n.getBoundingClientRect().right));
      const colEnd = Math.max(...ths.map(t => t.getBoundingClientRect().right));
      return { slack: colEnd - nameEnd, cut: names.filter(n => n.scrollWidth > n.clientWidth + 1).length };
    });
    seen.push(`${w}x${h}: ${Math.round(r.slack)}px after the longest name, ${r.cut} cut`);
    if (r.slack > 24 || r.cut) bad.push(w);
  }
  return { pass: !bad.length, detail: seen.join(' | ') };
}));
main(() => check('cards-no-scope', 'No hands/all time/blinds line, Session picker or Bars view on Profiles and Matchups', async () => {
  const bad = [];
  for (const [id, card] of [['stats-table', '#stats-card'], ['pairwise', '#pairwise-card']]) {
    await goto(pg, id); await sleep(1500);
    const r = await pg.evaluate(c => { const e = document.querySelector(c); return { t: e.innerText, sel: !!e.querySelector('select'), bars: [...e.querySelectorAll('button')].some(b => b.textContent.trim() === 'Bars') }; }, card);
    if (/blinds \d|all time ·|Rank spread/.test(r.t)) bad.push(`${id}: scope text`);
    if (r.sel) bad.push(`${id}: session picker`);
    if (r.bars) bad.push(`${id}: Bars view`);
  }
  return { pass: !bad.length, detail: bad.join(', ') || 'none' };
}));
// Was "Matchups is wider than Profiles", then "at least comparable" (70% of Profiles' area). Owner, 2026-11-08:
// "matchups should be the bigger square compared to profiles. right now the numbers are too dense". At the
// three common laptop windows the Matchups tile is wider and larger than Profiles (Trends still leads:
// overview-history-leads). Reports Trends's share of the overview's tile area.
main(() => check('matchups-bigger', 'On the overview the Matchups tile is wider and larger than Profiles at 1440x900, 1512x982 and 1728x1117', async () => {
  const bad = [], seen = [];
  for (const [w, h] of [[1440, 900], [1512, 982], [1728, 1117]]) {
    const once = w === 1512, p = once ? await pageAt(w, h) : await sharedAt(w, h); // no other check uses 1512x982
    const [race, prof, mu] = await Promise.all(['#race-panel', '#stats-panel', '#pairwise-panel'].map(s => rect(p, s)));
    if (once) await p.close();
    const area = b => b.w * b.h;
    seen.push(`${w}x${h}: Matchups ${mu.w.toFixed(0)}x${mu.h.toFixed(0)} vs Profiles ${prof.w.toFixed(0)}x${prof.h.toFixed(0)} (${(area(mu) / area(prof)).toFixed(2)}x), Trends ${(area(race) / (area(race) + area(prof) + area(mu)) * 100).toFixed(0)}% of the area`);
    if (!(mu.w > prof.w && area(mu) > area(prof))) bad.push(`${w}x${h}: Matchups ${mu.w.toFixed(0)}x${mu.h.toFixed(0)} is not bigger than Profiles ${prof.w.toFixed(0)}x${prof.h.toFixed(0)}`);
  }
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : seen.join(' | ') };
}));
// The same instruction: the tile's figures are not dense. Each cell is at least MIN px a side (td box),
// every figure sits at the tile's one size with at least 2px clear on each side (shortened to +1.1k when
// it would not), and no cell with a matchup is left without its figure.
// Owner, 2026-11-08: "matchups should be bigger so that the numbers are easier to read ... no need for a [Total]
// column for preview of matchups ... use that new space for the matchups graph". Was 32px / 40px; with the Total
// column and Profiles' spare width turned into height for the square: 33px / 42.5px (about 33.3 and 43.2; at 1440x900
// Trends' row cannot give more without its chart's text dropping under 13px, history-type). Since the overview took the
// table stage's width (2026-11-08, page-edges-match) the cells widen with the column instead (66px at 1440x900, 106px at
// 1728x1117): every figure shows in full (never +1.1k), and the height Trends' dominance leaves is at least 32.5px / 37.5px.
group(() => check('matchups-cells-roomy', 'Matchups tile cells show every figure in full (the replay\'s four-digit ones too), at least 32.5px (1440x900) / 37.5px (1728x1117) tall, one figure size, never edge to edge or blank', async () => {
  const bad = [], seen = [];
  for (const [w, h, min] of [[1440, 900, 32.5], [1728, 1117, 37.5]]) {
    const p = await pageAt(w, h);
    // The replay's first seconds: pairs with few hands together reach four digits (owner, 2026-11-09: "+1k", "+2.4k").
    // Skip, then the tile's Replay restarts it from the first hand.
    await goto(p, 'race'); await sleep(800); await clickText(p, 'Skip'); await sleep(300); await clickPrefix(p, 'Back to overview'); await sleep(2500);
    await p.evaluate(() => document.querySelector('#race-panel [data-tile-replay]')?.click());
    const play = await p.evaluate(() => new Promise(res => {
      const short = new Set(), long = new Set(), t0 = performance.now();
      const loop = () => {
        for (const e of document.querySelectorAll('#pairwise-panel td[data-cell] [aria-hidden]')) {
          const t = e.textContent;
          if (/k$/.test(t)) short.add(t); else if (/\d{4}/.test(t)) long.add(t);
        }
        if (performance.now() - t0 < 5000) requestAnimationFrame(loop); else res({ short: [...short], long: [...long] });
      };
      requestAnimationFrame(loop);
    }));
    if (play.short.length) bad.push(`${w}x${h}: replay figures shortened (${play.short.slice(0, 3).join(', ')})`);
    // Skip the replay: the final figures are the widest.
    await goto(p, 'race'); await sleep(800); await clickText(p, 'Skip'); await sleep(800); await goto(p, 'stats'); await sleep(1500);
    const r = await p.evaluate(() => {
      const cells = [...document.querySelectorAll('#pairwise-panel td[data-cell]')].map(td => {
        const b = td.getBoundingClientRect(), fig = td.querySelector('[aria-hidden]');
        let tw = 0; if (fig && fig.textContent) { const g = document.createRange(); g.selectNodeContents(fig); tw = g.getBoundingClientRect().width; }
        return { w: b.width, h: b.height, tw, text: fig?.textContent ?? null, size: fig ? getComputedStyle(fig).fontSize : null };
      });
      const totals = [...document.querySelectorAll('#pairwise-panel div[data-cell] [aria-hidden]')].map(e => getComputedStyle(e).fontSize);
      return { cells, totals };
    });
    await p.close();
    const fig = r.cells.filter(c => c.text !== null);
    const side = Math.min(...r.cells.map(c => c.h)), wide = Math.min(...r.cells.map(c => c.w));
    const tight = fig.filter(c => c.text && (c.w - c.tw) / 2 < 2);
    const blank = fig.filter(c => !c.text);
    const short = fig.filter(c => c.text && /k$/.test(c.text)); // shortened to +1.1k / +1k
    const sizes = new Set([...fig.map(c => c.size), ...r.totals]);
    seen.push(`${w}x${h}: ${play.long.length} four-digit figures in full in the replay, cells ${wide.toFixed(1)}x${side.toFixed(1)}px, figures ${[...sizes].join('/')}, least clearance ${Math.min(...fig.filter(c => c.text).map(c => (c.w - c.tw) / 2)).toFixed(1)}px`);
    if (!r.cells.length) bad.push(`${w}x${h}: no cells`);
    if (side < min) bad.push(`${w}x${h}: cells ${side.toFixed(1)}px tall (< ${min})`);
    if (short.length) bad.push(`${w}x${h}: ${short.length} figures shortened (${short.slice(0, 3).map(c => c.text).join(', ')})`);
    if (sizes.size !== 1) bad.push(`${w}x${h}: figure sizes ${[...sizes].join(', ')}`);
    if (tight.length) bad.push(`${w}x${h}: ${tight.length} figures edge to edge (${tight.slice(0, 3).map(c => c.text).join(', ')})`);
    if (blank.length) bad.push(`${w}x${h}: ${blank.length} matchups without a figure`);
  }
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : seen.join(' | ') };
}));
// The Matchups tile is its names, its square and its totals, edge to edge: no empty band beside them.
main(() => check('matchups-tile-filled', 'The Matchups matrix and its names fill the tile (no empty space beside them)', async () => {
  await goto(pg, 'stats'); await sleep(1200);
  const r = await pg.evaluate(() => {
    const t = document.querySelector('#pairwise-panel').getBoundingClientRect();
    const cells = [...document.querySelectorAll('#pairwise-panel td, #pairwise-panel [data-row-name], #pairwise-panel th, #pairwise-panel div[data-cell]')].map(e => e.getBoundingClientRect()).filter(b => b.width > 2 && b.height > 2);
    const l = Math.min(...cells.map(b => b.left)), rt = Math.max(...cells.map(b => b.right));
    const names = [...document.querySelectorAll('#pairwise-panel [data-row-name] span')].map(e => e.getBoundingClientRect()).filter(b => b.width > 2);
    return { span: (rt - l) / (t.width - 32), nameLeft: names.length ? (Math.min(...names.map(b => b.left)) - t.left - 16) / (t.width - 32) : 1 };
  });
  return { pass: r.span >= 0.95 && r.nameLeft <= 0.12, detail: `matrix and names span ${(r.span * 100).toFixed(0)}% of the tile, longest name starts ${(r.nameLeft * 100).toFixed(0)}% in` };
}));
// Owner, 2026-11-08 (via the orchestrator): no model name cut short anywhere; the Matchups tile showed "Nemotron 3.5 S..."
// at 1728x1117. Every Matchups name shows whole, on the tile and in the card, at the owner's window sizes: its text is
// no wider than its box (a Range over the text, so a cut of a fraction of a pixel counts too).
const EDGE_SIZES = [[1440, 900], [1512, 982], [1728, 1117], [1910, 1278]];
group(() => check('matchups-names-full', 'No Matchups model name is cut short, on the tile or in the card, at 1440x900, 1512x982, 1728x1117 and 1910x1278', async () => {
  const bad = [], seen = [];
  const cut = (p, sel) => p.evaluate(sel => [...document.querySelectorAll(sel)].filter(e => e.getBoundingClientRect().width > 0).filter(e => {
    const r = document.createRange(); r.selectNodeContents(e);
    const b = e.getBoundingClientRect(), s = getComputedStyle(e), k = b.width / (e.offsetWidth || 1); // k: a transform's scale
    return e.scrollWidth > e.clientWidth || r.getBoundingClientRect().width > b.width - (parseFloat(s.paddingLeft) + parseFloat(s.paddingRight)) * k + 0.25;
  }).map(e => e.textContent.trim()), sel);
  for (const [w, h] of EDGE_SIZES) {
    const p = await pageAt(w, h);
    try {
      const n = await p.evaluate(() => document.querySelectorAll('#pairwise-panel [data-row-name] [translate=no]').length);
      const tile = await cut(p, '#pairwise-panel [data-row-name] [translate=no]');
      await goto(p, 'pairwise'); await sleep(1500);
      const card = await cut(p, '#pairwise-card a [translate=no]');
      seen.push(`${w}x${h}: ${n} names, ${tile.length + card.length} cut`);
      if (!n) bad.push(`${w}x${h}: no names on the tile`);
      if (tile.length) bad.push(`${w}x${h} tile: ${tile.join(', ')}`);
      if (card.length) bad.push(`${w}x${h} card: ${card.join(', ')}`);
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? `cut short: ${bad.join('; ')}` : seen.join(' | ') };
}));
main(() => check('tiles-no-scroll', 'Overview tiles never scroll (no scrollbar on a preview)', async () => {
  const bad = await pg.evaluate(() => ['#stats-panel', '#pairwise-panel', '#race-panel'].flatMap(s => [...document.querySelectorAll(`${s} *`)].filter(e => ['auto', 'scroll'].includes(getComputedStyle(e).overflowY)).map(() => s)));
  return { pass: !bad.length, detail: bad.length ? `scrollable inside ${[...new Set(bad)].join(', ')}` : 'none' };
}));

// Owner, 2026-11-07: the overview was "too big"; "the history graph should be the 'biggest' one ...
// the first thing that people look at"; not wall-to-wall. At 1440x900 and 1728x1117: Trends on top and
// the largest tile (1.5x the area of each other tile; the tallest row until 2026-11-08, when the second row
// grew to give Matchups bigger cells: now at most 1.1x Trends' row), with page around it (24px below; 16px above
// since 2026-11-08, when a short window gave its top margin to the "About ↓" band so Matchups' cells keep 32px).
// Beside it, since 2026-11-08 ("the same amount of white space that is to the left and right of the table ... for the
// stats page"), the table screen's page: the block spans the table stage's edges (±2px). Until then: at most 1400px
// and 80% of the window, 64px at the sides.
// Then the opened Matchups card ("so much white space to the left"; "takes up too much of the screen"):
// it hugs names, matrix and totals (no band over 8px between its edge and its content) and leaves
// page around it (at most 70% of the window's width and 85% of its height).
main(() => check('overview-history-leads', 'Trends is the dominant tile, first in reading order; the overview keeps page around it', async () => {
  const bad = [], seen = [];
  for (const [w, h] of [[1440, 900], [1728, 1117]]) {
    const p = await sharedAt(w, h);
    const [race, prof, mu] = await Promise.all(['#race-panel', '#stats-panel', '#pairwise-panel'].map(s => rect(p, s)));
    const area = b => b.w * b.h;
    const stage = await rect(p, '.stage-zoom');
    const left = Math.min(race.l, prof.l), right = Math.max(race.r, mu.r), top = race.t - 44, bottom = h - Math.max(prof.b, mu.b);
    seen.push(`${w}x${h}: Trends ${race.w.toFixed(0)}x${race.h.toFixed(0)}, Profiles ${prof.w.toFixed(0)}x${prof.h.toFixed(0)}, Matchups ${mu.w.toFixed(0)}x${mu.h.toFixed(0)}, block ${left.toFixed(0)}..${right.toFixed(0)} (table stage ${stage.l.toFixed(0)}..${stage.r.toFixed(0)}), ${top.toFixed(0)}/${bottom.toFixed(0)} above/below`);
    if (!(race.b <= Math.min(prof.t, mu.t))) bad.push(`${w}x${h}: Trends is not on top`);
    if (area(race) < 1.5 * Math.max(area(prof), area(mu))) bad.push(`${w}x${h}: Trends ${(area(race) / Math.max(area(prof), area(mu))).toFixed(2)}x the next tile's area`);
    if (race.h * 1.1 < Math.max(prof.h, mu.h) - 1) bad.push(`${w}x${h}: the second row is ${(Math.max(prof.h, mu.h) / race.h).toFixed(2)}x Trends' row (at most 1.1)`);
    if (Math.abs(left - stage.l) > 2 || Math.abs(right - stage.r) > 2) bad.push(`${w}x${h}: block ${left.toFixed(0)}..${right.toFixed(0)}, not the table stage's ${stage.l.toFixed(0)}..${stage.r.toFixed(0)}`);
    if (top < 15.5 || bottom < 23.5) bad.push(`${w}x${h}: page above/below the block ${top.toFixed(1)}/${bottom.toFixed(1)}px`); // less subpixel rounding: a block that fills its room sits at 16px
  }
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : seen.join(' | ') };
}));
// Owner, 2026-11-08: "The same amount of white space that is to the left and right of the table and the profits and
// losses page, I think that's how much white space there should be for the stats page and also how much white space there
// should be for the About page." One column for every screen: the overview's tiles, each opened card (Trends, Profiles,
// Matchups) and About's column span the table stage's left and right edges (±2px) at the owner's window sizes, and the
// sticky bar's text starts where the cards' content does (a tile's title).
group(() => check('page-edges-match', 'The overview, every opened card and About span the table stage\'s left and right edges (±2px) at 1440x900, 1512x982, 1728x1117 and 1910x1278; the sticky bar\'s text starts at the cards\' content edge', async () => {
  const bad = [], seen = [];
  const edges = (p, sel) => p.evaluate(sel => {
    const bs = [...document.querySelectorAll(sel)].map(e => e.getBoundingClientRect()).filter(b => b.width > 0);
    return bs.length ? [Math.min(...bs.map(b => b.left)), Math.max(...bs.map(b => b.right))] : null;
  }, sel);
  for (const [w, h] of EDGE_SIZES) {
    const p = await pageAt(w, h);
    try {
      const stage = await edges(p, '.stage-zoom');
      const got = { overview: await edges(p, '#race-panel, #stats-panel, #pairwise-panel') };
      // The bar's first text (its "No-LLMit") against the Trends tile's title.
      const bar = await p.evaluate(() => {
        const el = [...document.querySelectorAll('div.fixed')].find(d => d.textContent.includes('Back to table'));
        const t = el && [...el.querySelectorAll('span')].find(e => e.textContent.trim() && e.getBoundingClientRect().width > 0);
        const title = document.querySelector('#race-panel h2');
        return t && title ? t.getBoundingClientRect().left - title.getBoundingClientRect().left : null;
      });
      for (const [id, name, sel] of [['race', 'Trends card', '#race-panel'], ['stats-table', 'Profiles card', '#stats-card .card-chrome'], ['pairwise', 'Matchups card', '#pairwise-card .card-chrome'], ['about', 'About', 'section[aria-label=About] .panel-scroll > div > div']]) {
        await goto(p, id); await sleep(1500);
        got[name] = await edges(p, sel);
      }
      const off = Object.entries(got).filter(([, e]) => !e || Math.abs(e[0] - stage[0]) > 2 || Math.abs(e[1] - stage[1]) > 2);
      seen.push(`${w}x${h}: stage ${stage.map(v => v.toFixed(0)).join('..')}, all within ${Math.max(...Object.values(got).filter(Boolean).flatMap(e => [Math.abs(e[0] - stage[0]), Math.abs(e[1] - stage[1])])).toFixed(1)}px; bar text ${bar === null ? 'missing' : `${bar.toFixed(1)}px`} from the titles`);
      for (const [name, e] of off) bad.push(`${w}x${h} ${name}: ${e ? e.map(v => v.toFixed(0)).join('..') : 'missing'}, not the stage's ${stage.map(v => v.toFixed(0)).join('..')}`);
      if (bar === null || Math.abs(bar) > 2) bad.push(`${w}x${h}: the sticky bar's text starts ${bar === null ? '(no bar)' : `${bar.toFixed(0)}px`} from the cards' content edge`);
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : seen.join(' | ') };
}));
// Since 2026-11-08 the card spans the table stage's column like the overview (page-edges-match): its matrix widens to fill
// it (the tile's cell shape), so it still hugs; until then it was at most 70% of the window's width, 64px from its side.
main(() => check('matchups-card-hugs', 'The opened Matchups card spans the table stage\'s column, hugs its names, matrix and totals, and is not floor to ceiling', async () => {
  const bad = [], seen = [];
  for (const [w, h] of [[1440, 900], [1728, 1117]]) {
    const p = await sharedAt(w, h, 'pairwise');
    const r = await p.evaluate(() => {
      const card = document.querySelector('#pairwise-card .card-chrome'), c = card.getBoundingClientRect(), s = document.querySelector('.stage-zoom').getBoundingClientRect();
      const names = [...card.querySelectorAll('a span')].map(e => e.getBoundingClientRect()).filter(b => b.width > 2);
      const right = [...card.querySelectorAll('div[data-cell], td[data-cell]')].map(e => e.getBoundingClientRect().right);
      return { c: { l: c.left, r: c.right, w: c.width, h: c.height }, s: { l: s.left, r: s.right }, gapL: Math.min(...names.map(b => b.left)) - (c.left + 16), gapR: c.right - 16 - Math.max(...right) };
    });
    seen.push(`${w}x${h}: card ${r.c.w.toFixed(0)}x${r.c.h.toFixed(0)} at ${r.c.l.toFixed(0)}..${r.c.r.toFixed(0)} (table stage ${r.s.l.toFixed(0)}..${r.s.r.toFixed(0)}), bands ${r.gapL.toFixed(0)}/${r.gapR.toFixed(0)}px`);
    if (r.gapL > 8 || r.gapR > 8) bad.push(`${w}x${h}: empty band beside the matrix (${r.gapL.toFixed(0)}px left, ${r.gapR.toFixed(0)}px right)`);
    if (Math.abs(r.c.l - r.s.l) > 2 || Math.abs(r.c.r - r.s.r) > 2 || r.c.h > 0.85 * h) bad.push(`${w}x${h}: card ${r.c.w.toFixed(0)}x${r.c.h.toFixed(0)} at ${r.c.l.toFixed(0)}..${r.c.r.toFixed(0)}, not the table stage's ${r.s.l.toFixed(0)}..${r.s.r.toFixed(0)} or over 85% of the height`);
  }
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : seen.join(' | ') };
}));
// Owner, 2026-11-08: "we need to do an audit on the fonts and sizes and all". One family (the body's sans),
// tabular figures, and one small scale by role on every stats tile and card (Trends's chart internals are
// checked by history-type and history-number-style): titles 20px bold; controls 14px medium; column headers and secondary
// text 13px (muted); the Matchups tile's figures one size (11px). Model names and data figures were 14px (names bold);
// owner, 2026-11-15, preferring the stats at 67-80% zoom to the "bigger, bolder font" at 100%: from md, 12px on the
// tiles and 13px in the cards, names and totals 500 (phones keep 14px and bold). Owner, 2026-11-15 again ("standardize
// this so that it doesn't change this drastically"): from md the stats are laid out at one reference size and zoomed as
// one unit (StatsSections' WIDE), so these are layout sizes; one figure size, 13px, on the tiles and in the cards (the
// Matchups tile's too), and every text drawn at 11px at least (its size times its zoom) at the window checked.
main(() => check('stats-type-scale', 'Every text role on the stats tiles and cards uses the agreed family, size, weight and colour', async () => {
  const TEXT = 'rgb(55, 53, 47)', MUTED = 'rgba(55, 53, 47, 0.72)', BLUE = 'rgb(31, 111, 196)';
  // [role, selector, size px, weights, colours (null: any), figures must be tabular]. Owner round 11: 13px folded into
  // the scale's 14 (globals.css's --text-body).
  const roles = {
    stats: [
      ['tile titles', '#race-panel h2, #stats-panel h2, #pairwise-panel h2', 20, [700], [TEXT]],
      ['Open ↓', '#race-panel h2 ~ div > span[aria-hidden], #stats-panel h2 ~ div > span[aria-hidden], #pairwise-panel h2 ~ div > span[aria-hidden]', 14, [500], [BLUE]],
      ['Leader line', '#race-panel h2 ~ div span.tabular-nums', 14, [400, 700], null, true],
      ['Profiles headers', '#stats-panel thead th', 14, [500], [MUTED]],
      ['Profiles names', '#stats-panel tbody th [translate=no]', 14, [500], [TEXT]],
      ['Profiles figures', '#stats-panel tbody td', 14, [400], null, true],
      ['Matchups names', '#pairwise-panel [data-row-name] [translate=no]', 14, [500], [TEXT]],
      ['Matchups tile figures', '#pairwise-panel td[data-cell] [aria-hidden]', 14, [400], null, true],
    ],
    'stats-table': [
      ['card title', '#stats-card h2', 20, [700], [TEXT]],
      ['Leader line', '#stats-card h2 ~ div span.tabular-nums', 14, [400, 700], null, true],
      ['definition', '#stats-card p', 14, [400], [MUTED]],
      ['Profiles headers', '#stats-card thead th', 14, [500], [MUTED, TEXT]],
      ['Profiles names', '#stats-card tbody th [translate=no]', 14, [500], [TEXT]],
      ['Profiles figures', '#stats-card tbody td > span', 14, [400], null, true],
      ['toggles', '#stats-card div.add-in > button', 14, [500], [BLUE]],
    ],
    pairwise: [
      ['card title', '#pairwise-card h2', 20, [700], [TEXT]],
      ['Leader line', '#pairwise-card h2 ~ div span.tabular-nums', 14, [400, 700], null, true],
      ['Matchups names', '#pairwise-card a [translate=no]', 14, [500], [TEXT]],
      ['Matchups Total header', '#pairwise-card [title^="Big blinds won from the models shown"]', 14, [500], [MUTED]],
      ['Matchups figures', '#pairwise-card td[data-cell] [aria-hidden]', 14, [400], null, true],
      ['Matchups totals', '#pairwise-card div[data-cell] [aria-hidden]', 14, [500], null, true],
    ],
    '': [
      ['Profits & Losses', '#table ol li', 14, [700], null, true],
    ],
  };
  const bad = [], seen = [];
  for (const [screen, list] of Object.entries(roles)) {
    if (screen) { await goto(pg, screen); await sleep(1500); } else { await pg.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' })); await sleep(800); }
    const out = await pg.evaluate(list => {
      const body = getComputedStyle(document.body).fontFamily;
      return list.map(([role, sel, size, weights, colours, tab]) => {
        // Every visible element under the selector that holds text itself (screen-reader copies, closed tooltips
        // and Profiles' 13px ▲▼ marks aside).
        const els = [...document.querySelectorAll(sel)].flatMap(e => [e, ...e.querySelectorAll('*')])
          .filter(e => !e.closest('.sr-only, [role=tooltip], svg, [title=Highest], [title=Lowest]') && e.getBoundingClientRect().width > 0 && [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()));
        const why = new Set();
        for (const e of els) {
          const s = getComputedStyle(e), own = [...e.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('');
          if (s.fontFamily !== body) why.add(`family ${s.fontFamily.split(',')[0]}`);
          if (parseFloat(s.fontSize) !== size) why.add(`${s.fontSize}`);
          if (parseFloat(s.fontSize) * (e.currentCSSZoom ?? 1) < 10.95) why.add(`drawn at ${(parseFloat(s.fontSize) * e.currentCSSZoom).toFixed(1)}px`);
          if (!weights.includes(+s.fontWeight)) why.add(`weight ${s.fontWeight}`);
          if (colours && !colours.includes(s.color)) why.add(`colour ${s.color}`);
          // A figure (not a name with a digit in it, like GPT-OSS 120B) is tabular.
          if (tab && /^[+−-]?\$?\d[\d,.]*(%|k| s)?\.?$/.test(own.trim()) && !s.fontVariantNumeric.includes('tabular-nums')) why.add('not tabular');
        }
        return { role, n: els.length, why: [...why] };
      });
    }, list);
    for (const o of out) {
      if (!o.n) bad.push(`${screen || 'table'} ${o.role}: none found`);
      else if (o.why.length) bad.push(`${screen || 'table'} ${o.role}: ${o.why.join(', ')}`);
    }
    seen.push(`${screen || 'table'} ${out.reduce((a, o) => a + o.n, 0)} elements`);
  }
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : `${seen.join(', ')}: all on the scale` };
}));

// The overview must hold its proportions at any window size or browser zoom: rows and matrix
// cells are sized by content, never stretched by the window's height (cells were square until 2026-11-08: now they
// widen with the column, never taller than wide, at most 3:1), and it spans the table stage's column (page-edges-match).
group(() => check('stats-any-viewport', 'The overview keeps its proportions from 1280x720 to 3840x2160 (any zoom), in the table stage\'s column', async () => {
  const bad = [];
  for (const [w, h] of [[1280, 720], [1440, 900], [2560, 1440], [3840, 2160]]) {
    const p2 = await newPage(); await p2.setViewport({ width: w, height: h });
    await p2.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 }); await waitStats(p2); await sleep(1000);
    await goto(p2, 'stats'); await sleep(2000);
    const m = await p2.evaluate(() => {
      const rows = [...document.querySelectorAll('#stats-panel tbody tr, #stats-panel [role=row]')].map(r => r.getBoundingClientRect().height).filter(x => x > 0);
      const cells = [...document.querySelectorAll('#pairwise-panel td')].map(c => c.getBoundingClientRect()).filter(r => r.width > 4 && r.height > 4);
      const ratio = cells.length ? Math.max(...cells.map(r => r.width / r.height)) : 0, tall = cells.length ? Math.max(...cells.map(r => r.height / r.width)) : 0;
      const tiles = ['#race-panel', '#stats-panel', '#pairwise-panel'].map(s => document.querySelector(s).getBoundingClientRect()), stage = document.querySelector('.stage-zoom').getBoundingClientRect();
      const off = Math.max(Math.abs(Math.min(...tiles.map(b => b.left)) - stage.left), Math.abs(Math.max(...tiles.map(b => b.right)) - stage.right));
      const race = document.querySelector('#race-panel').getBoundingClientRect();
      const svg = [...document.querySelectorAll('#race-panel svg')].sort((a, b) => b.getBoundingClientRect().width - a.getBoundingClientRect().width)[0];
      const fill = svg ? svg.getBoundingClientRect().width / race.width : 0;
      // Profiles' rows split the second row evenly (the tile's height less its 72px header), whatever the scale.
      const tile = document.querySelector('#stats-panel').getBoundingClientRect().height;
      return { row: rows.length ? Math.max(...rows) : 0, even: (tile - 72) / 10, ratio, tall, fill, off };
    });
    await p2.close();
    const why = [];
    if (Math.abs(m.row - m.even) > 3) why.push(`Profiles rows ${m.row.toFixed(0)}px tall, not ${m.even.toFixed(0)}px`);
    if (m.tall > 1.05 || m.ratio > 3) why.push(`Matchups cells ${m.ratio.toFixed(2)}:1 (width:height)`);
    if (m.off > 2) why.push(`overview ${m.off.toFixed(0)}px off the table stage's edges`);
    if (m.fill < 0.8) why.push(`Trends chart fills ${(m.fill * 100).toFixed(0)}% of its tile`);
    if (why.length) bad.push(`${w}x${h}: ${why.join(', ')}`);
  }
  return { pass: bad.length === 0, detail: bad.length ? bad.join(' | ') : 'all four sizes hold' };
}));

// --- Stats paging. Owner, 2026-11-08: "scrolling up and down profiles stats history is not consistent";
// "when i get all the way down to matchups i should be able to scroll down again and then it takes me back
// to overview"; "why is there a url for stats? there shouldn't be right now". ---
const decay = (ramp, k) => { const d = [...ramp]; let v = ramp.at(-1); while (v > 1) { v *= k; d.push(Math.max(1, Math.round(v))); } return d; };
const SWIPE = decay([2, 5, 10, 18, 28, 36, 40], 0.93); // a trackpad flick: ramp, then about a second of momentum
const GENTLE = decay([1, 2, 3, 5, 7, 9, 10], 0.9); // a slow two-finger scroll, small deltas
// Wheel events 16 ms apart without waiting for each to be handled: a trackpad's cadence (the renderer may coalesce).
const fireWheel = async (p, ds, dir) => { const ps = []; for (const d of ds) { ps.push(p.mouse.wheel({ deltaY: d * dir })); await sleep(16); } await Promise.all(ps); };
const shiftSpace = async p => { await p.keyboard.down('Shift'); await p.keyboard.press('Space'); await p.keyboard.up('Shift'); };
const GESTURES = {
  'trackpad swipe': (p, dir) => fireWheel(p, SWIPE, dir),
  'gentle swipe': (p, dir) => fireWheel(p, GENTLE, dir),
  'wheel notch': (p, dir) => p.mouse.wheel({ deltaY: 100 * dir }),
  // Chrome's own touchpad path (began/changed/ended phases, one latched gesture).
  // At (x, y), the viewport's middle unless given (the dial's gestures aim at the pointer).
  'phased gesture': async (p, dir, x = p.viewport().width / 2, y = p.viewport().height / 2) => { p.__cdp ??= await p.target().createCDPSession(); await p.__cdp.send('Input.synthesizeScrollGesture', { x, y, yDistance: -300 * dir, gestureSourceType: 'mouse', speed: 1500 }); },
  PageDown: (p, dir) => p.keyboard.press(dir > 0 ? 'PageDown' : 'PageUp'),
  ArrowDown: (p, dir) => p.keyboard.press(dir > 0 ? 'ArrowDown' : 'ArrowUp'),
  Space: (p, dir) => (dir > 0 ? p.keyboard.press('Space') : shiftSpace(p)),
};
// Waits for the page to rest: still for 450 ms and on a screen edge (a loaded machine can stall a scroll's frames), or 5 s at most.
// `key`: the window property whose `last` is when the page last moved (__mv in step, __dm in dialStep).
const atRest = async (p, key) => {
  for (let t = Date.now(); Date.now() - t < 5000; await sleep(60)) {
    const r = await p.evaluate(k => ({ quiet: performance.now() - window[k].last, edge: [...document.querySelectorAll('[data-screen]')].some(e => Math.abs(e.getBoundingClientRect().top) < 2) }), key);
    if (r.quiet >= 450 && r.edge) break;
  }
};
// The card that recedes under each transition's incoming card (the stage under Profiles, Profiles under Matchups).
const UNDER = { 'race>stats-table': '#race-panel', 'stats-table>pairwise': '#stats-card .card-chrome' };
// Runs one gesture and waits for the page to rest: the screen it rests on (null: between two), how long from the
// input's start until the page stopped, and, for a card transition, how long the card underneath took to fade
// (opacity 0.9 to 0.1, either way).
async function step(p, kind, dir, under) {
  await p.evaluate(under => {
    const vis = el => { let o = 1; for (let e = el; e && e !== document.documentElement; e = e.parentElement) o *= +getComputedStyle(e).opacity; return o; };
    const m = (window.__mv = { t0: performance.now(), first: null, last: performance.now(), y: scrollY, hi: null, lo: null, done: false });
    const el = under && document.querySelector(under), o0 = el ? vis(el) : 0;
    const f = () => {
      if (scrollY !== m.y) { m.y = scrollY; m.last = performance.now(); m.first ??= m.last; }
      if (el) { const o = vis(el); if (o0 > 0.5 ? o < 0.9 && m.hi === null : o > 0.1 && m.lo === null) (o0 > 0.5 ? (m.hi = performance.now()) : (m.lo = performance.now())); if (o0 > 0.5 ? o < 0.1 && m.lo === null : o > 0.9 && m.hi === null) (o0 > 0.5 ? (m.lo = performance.now()) : (m.hi = performance.now())); }
      if (!m.done) requestAnimationFrame(f);
    };
    requestAnimationFrame(f);
  }, under ?? null);
  await GESTURES[kind](p, dir);
  // A loaded machine can handle the input late: wait up to 1.5 s for the page to start moving (none: it stays put).
  await p.waitForFunction(() => window.__mv.first !== null, { timeout: 1500, polling: 50 }).catch(() => {});
  await atRest(p, '__mv');
  return p.evaluate(() => {
    const m = window.__mv; m.done = true;
    const hit = [...document.querySelectorAll('[data-screen]')].find(e => Math.abs(e.getBoundingClientRect().top) < 2);
    return { id: hit ? (hit.id || 'table') : null, y: Math.round(scrollY), ms: m.first === null ? 0 : Math.round(m.last - m.first), fade: m.hi !== null && m.lo !== null ? Math.round(Math.abs(m.lo - m.hi)) : null, hash: location.hash };
  });
}
// Owner, 2026-11-08: "include the same down arrow for about as we do for stats". Under the overview, "About ↓"
// in the Stats ↓ button's exact style, in the band under the tiles (not over them), landing on About like a gesture.
group(() => check('about-button', '"About ↓" sits under the overview in the band below the tiles, 8px clear: identical to "Stats ↓" at 1728x1117 and at 1440x900 (owner round 11: no compact About); it lands on About', async () => {
  const bad = [], seen = [];
  const STYLE = ['fontSize', 'fontWeight', 'fontFamily', 'color', 'backgroundColor', 'borderTopColor', 'borderTopWidth', 'borderTopLeftRadius', 'paddingTop', 'paddingLeft', 'boxShadow', 'height'];
  for (const [w, h] of [[1440, 900], [1728, 1117]]) {
    const p = await pageAt(w, h);
    const r = await p.evaluate(STYLE => {
      const find = t => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === t && b.getBoundingClientRect().width > 0 && b.getBoundingClientRect().top >= 0 && b.getBoundingClientRect().bottom <= innerHeight);
      const about = find('About'), stats = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Stats');
      if (!about || !stats) return { missing: !about ? 'About ↓' : 'Stats ↓' };
      const st = e => { const c = getComputedStyle(e); return Object.fromEntries(STYLE.map(k => [k, c[k]])); };
      const compact = false, SIZE = [];
      const a = st(about), s = st(stats), diff = STYLE.filter(k => !(compact && SIZE.includes(k)) && a[k] !== s[k]).map(k => `${k} ${a[k]} vs ${s[k]}`);
      const arrow = !!about.querySelector('svg');
      const b = about.getBoundingClientRect(), tiles = Math.max(...['#race-panel', '#stats-panel', '#pairwise-panel'].map(q => document.querySelector(q).getBoundingClientRect().bottom));
      return { diff, arrow, compact, h: b.height, clear: b.top - tiles, below: innerHeight - b.bottom, x: b.left + b.width / 2 - document.body.clientWidth / 2 }; // centred in the page, not over a classic scrollbar's reserved gutter
    }, STYLE);
    if (r.missing) { bad.push(`${w}x${h}: no ${r.missing} button on screen`); await p.close(); continue; }
    seen.push(`${w}x${h}: ${r.compact ? 'compact' : 'full-size'} ${r.h.toFixed(1)}px, ${r.clear.toFixed(0)}px under the tiles, ${r.below.toFixed(0)}px above the window's edge`);
    if (r.diff.length) bad.push(`${w}x${h}: style differs: ${r.diff.join(', ')}`);
    if (!r.arrow) bad.push(`${w}x${h}: no ↓ arrow`);
    // 8px clear, less subpixel rounding.
    if (r.clear < 7.5 || r.below < 7.5 || Math.abs(r.x) > 2) bad.push(`${w}x${h}: ${r.clear.toFixed(0)}px under the tiles, ${r.below.toFixed(0)}px above the edge, ${r.x.toFixed(0)}px off centre`);
    const clicked = await clickText(p, 'About');
    // Up to 5 s: a loaded machine can stretch the smooth scroll.
    const on = await p.waitForFunction(() => Math.abs(document.getElementById('about').getBoundingClientRect().top) < 2 && !location.hash, { timeout: 5000 }).then(() => true, () => false);
    if (!on) bad.push(`${w}x${h}: the click did not land on About (clicked ${clicked}; ${await p.evaluate(() => `y ${Math.round(scrollY)}, About at ${Math.round(document.getElementById('about').getBoundingClientRect().top)}, hash '${location.hash}', inert: ${[...document.querySelectorAll('[inert]')].map(e => e.id || e.className.toString().slice(0, 30)).join(' / ')}`)})`);
    await p.close();
  }
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : seen.join(' | ') };
}));
// Owner, 2026-11-08: "the background color for the table page is different from the background color for the stats page
// and the About page. Why is it like a whole new window that shows up?" One page colour behind the table screen, the
// overview and About: the colour painted at the page's side margins (every box hit there composited over the canvas), at
// rest on each screen and half-way between two (no seam where one screen meets the next).
main(() => check('pages-one-background', 'One page background: the table screen, the stats overview and About show the same colour at their margins, at rest and half-way between them (no seam)', async () => {
  const p = await sharedAt(1440, 900);
  const r = await p.evaluate(() => {
    const rgba = c => { const v = (c.match(/[\d.]+/g) || []).map(Number); return v.length < 3 ? [0, 0, 0, 0] : [v[0], v[1], v[2], v[3] ?? 1]; };
    const alpha = e => { let o = 1; for (; e; e = e.parentElement) o *= +getComputedStyle(e).opacity; return o; };
    const [html, body] = [document.documentElement, document.body].map(e => rgba(getComputedStyle(e).backgroundColor));
    // The canvas takes the root's background, else the body's (which then paints nowhere else), else white.
    const canvas = html[3] > 0 ? html : body[3] > 0 ? body : [255, 255, 255, 1];
    const at = (x, y) => document.elementsFromPoint(x, y).reverse().reduce((col, e) => {
      if (e === document.documentElement || (e === document.body && html[3] === 0)) return col;
      const c = rgba(getComputedStyle(e).backgroundColor), a = c[3] * alpha(e);
      return col.map((v, i) => v * (1 - a) + c[i] * a);
    }, canvas.slice(0, 3)).map(Math.round).join(',');
    const top = el => el.getBoundingClientRect().top + scrollY;
    const t = top(document.querySelector('section[data-screen]')), s = top(document.getElementById('stats')), a = top(document.getElementById('about'));
    const w = document.documentElement.clientWidth, out = {};
    for (const [name, y] of [['table', t], ['table|overview', (t + s) / 2], ['overview', s], ['overview|About', (s + a) / 2], ['About', a]]) {
      window.scrollTo({ top: y, behavior: 'instant' });
      // Both side margins, top to bottom (the sticky bar and a connection bar aside).
      const seen = new Set();
      for (let py = 60; py < innerHeight - 50; py += 40) for (const px of [6, w - 6]) seen.add(at(px, py));
      out[name] = [...seen];
    }
    window.scrollTo({ top: s, behavior: 'instant' });
    return out;
  });
  const all = new Set(Object.values(r).flat());
  return { pass: all.size === 1, detail: Object.entries(r).map(([k, v]) => `${k} ${v.map(c => `rgb(${c})`).join(' + ')}`).join(', ') };
}));
// The same words: "All the assets in the stats stay put. I thought they would move because it just feels like we're
// overlaying a given page on top of the stats, rather than moving on to a new page." Paging table → overview → About and
// back, both screens move with the page: in every frame each one's content keeps its place on its own screen (nothing
// pinned, nothing sliding over), the outgoing content's top edge travels most of the window's height, and once the
// gesture lands nothing of the outgoing screen is left on screen.
late(() => check('pages-move', 'The main screens move like pages: table → overview → About and back (key and wheel), the outgoing screen\'s content scrolls away with the page while the next comes in, and none of it stays on screen when the gesture lands', async () => {
  const bad = [], seen = [];
  const p = await pageAt(1440, 900);
  await p.mouse.move(30, 450); // the page's side margin, as in main-scroll
  // Each main screen: its snap point and the top of its content (offsets are read against the snap point).
  const MARK = { table: ['section[data-screen]', 'section[data-screen] > div'], stats: ['#stats', '#race-panel'], about: ['#about', 'section[aria-label=About] :is(h1, h2)'] };
  const LEGS = [['table', 1, 'stats'], ['stats', 1, 'about'], ['about', -1, 'stats'], ['stats', -1, 'table']];
  // A key and a wheel notch: one gesture each (whether a long swipe stays one gesture is main-scroll's and scroll-consistency's).
  for (const kind of ['PageDown', 'wheel notch']) {
    await p.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' })); await sleep(900);
    for (const [from, dir, to] of LEGS) {
      await p.evaluate(M => {
        const row = () => Object.fromEntries(Object.entries(M).map(([k, [snap, mark]]) => {
          const t = document.querySelector(mark).getBoundingClientRect().top;
          return [k, [t - document.querySelector(snap).getBoundingClientRect().top, t]];
        }));
        const m = (window.__pm = { f: [row()], on: true });
        const f = () => { m.f.push(row()); if (m.on) requestAnimationFrame(f); };
        requestAnimationFrame(f);
      }, MARK);
      const r = await step(p, kind, dir);
      const out = await p.evaluate((from, to) => {
        const m = window.__pm; m.on = false;
        // The worst frame's offset from where the screen's content sits on its own screen.
        const drift = k => Math.max(...m.f.map(row => Math.abs(row[k][0] - m.f[0][k][0])));
        // Everything of the outgoing screen still on screen: its content, and the overview's "About ↓".
        const SEL = { table: 'section[data-screen] > *', stats: '#race-panel, #stats-panel, #pairwise-panel', about: 'section[aria-label=About] :is(h1, h2, h3, p, a, button, footer, pre, .card-chrome)' };
        const els = [...document.querySelectorAll(SEL[from])];
        if (from === 'stats') els.push([...document.querySelectorAll('[data-stage] button')].find(b => b.textContent.trim() === 'About'));
        const left = els.filter(e => { const b = e?.getBoundingClientRect(); return b && b.width > 0 && b.height > 0 && b.bottom > 1 && b.top < innerHeight - 1; })
          .map(e => e.id || e.textContent.trim().slice(0, 16) || e.tagName.toLowerCase());
        return { out: drift(from), in: drift(to), travel: Math.abs(m.f.at(-1)[from][1] - m.f[0][from][1]), left, frames: m.f.length, h: innerHeight };
      }, from, to);
      const name = `${kind} ${from} ${dir > 0 ? '↓' : '↑'} ${to}`;
      seen.push(`${name}: out ${out.travel.toFixed(0)}px, drift ${out.out.toFixed(0)}/${out.in.toFixed(0)}px over ${out.frames} frames`);
      if (r.id !== to) { bad.push(`${name}: landed on ${r.id ?? `y ${r.y}`}`); break; }
      const why = [];
      if (out.out > 2) why.push(`${from} drifts ${out.out.toFixed(0)}px on its screen (pinned or sliding)`);
      if (out.in > 2) why.push(`${to} drifts ${out.in.toFixed(0)}px on its screen (pinned underneath or sliding over)`);
      if (out.travel < 0.8 * out.h) why.push(`${from} moved ${out.travel.toFixed(0)}px`);
      if (out.left.length) why.push(`still on screen: ${[...new Set(out.left)].slice(0, 4).join(', ')}`);
      if (why.length) bad.push(`${name}: ${why.join(', ')}`);
      await sleep(350);
    }
  }
  await p.close();
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : seen.join(' | ') };
}));
// Owner, 2026-11-08: "the About page in general just doesn't look like it belongs, so we need to change the UX/UI of the
// About page to fit in with the rest." Then, 2026-11-09: "we're not just changing the content we're changing the layout cuz
// right now it's just......bad"; of two layout drafts he picked the spec sheet (components/About.tsx), held to the rules here.
// Its text is on the stats type scale: the thesis at the site title's 28px bold, card titles 20px bold, section labels 13px muted
// uppercase, figures 20px bold, body 14px, labels 13px muted, links and buttons blue (the donate button white on its blue fill,
// about-support-prominent), a number may take the stats' gain or loss colour, all in the body's sans (the code aside). Any card
// in it is a stats card (radius, ring and shadow, padding, white); a disabled control (the home page's Play button,
// about-play-soon) keeps its own muted look. No heading carries an emoji, and About fits one window at the overview's width
// and centre (not wall to wall) at 1440x900 and 1728x1117. Owner, 2026-11-13: "all the text that aren't headers and whatnot
// in the about page can be bigger": the body is 16px (line-height 1.5) and the labels 14px muted; the headings and the 13px
// uppercase labels (the eyebrow, a row's name) stay as they were; a button's own 14px label (the waitlist's) may stay.
// React has taken over the page (its props are on About's first button): the server's HTML ignores clicks until then.
const aboutReady = p => p.waitForFunction(() => { const b = document.querySelector('[data-about] button'); return !!b && Object.keys(b).some(k => k.startsWith('__react')); }, { timeout: 60000, polling: 100 }).catch(() => {});
main(() => check('about-fits', 'About is on the stats type scale (thesis 28px bold, titles and figures 20px bold, section labels 14px muted uppercase (owner round 11: 13 folded into the scale\'s 14), body 16px, labels 14px muted, the filled donate button white, body sans), any card in it is a stats card, no heading has an emoji, and it fits one window at the overview\'s width and centre at 1440x900 and 1728x1117', async () => {
  const bad = [], seen = [];
  for (const [w, h] of [[1440, 900], [1728, 1117]]) {
    const p = await sharedAt(w, h, 'about');
    // The rule is for the page as it normally is: while the connection bar shows (a page resumed from a freeze reconnects,
    // about 2 s), every screen gives it 40px (--bar-h) and About may scroll inside itself. Wait for it to clear (30 s at
    // most), polling on a timer: a shared page can be its window's background tab, which draws no frames.
    const clear = await p.waitForFunction(() => getComputedStyle(document.querySelector('[data-page]')).getPropertyValue('--bar-h').trim() === '0px', { timeout: 30000, polling: 200 }).then(() => true, () => false);
    if (!clear) bad.push(`${w}x${h}: the connection bar never cleared (measured with it)`);
    const r = await p.evaluate(() => {
      const TEXT = 'rgb(55, 53, 47)', MUTED = 'rgba(55, 53, 47, 0.72)', BLUE = 'rgb(31, 111, 196)', WHITE = 'rgb(255, 255, 255)', NET = ['rgb(15, 123, 108)', 'rgb(200, 50, 50)'];
      const about = document.querySelector('section[aria-label=About]'), race = document.getElementById('race-panel');
      const view = about.querySelector('[data-about]');
      const why = new Set();
      // Cards: the stats cards' chrome, computed exactly as an overview tile's.
      const ref = getComputedStyle(race), KEYS = ['borderTopLeftRadius', 'boxShadow', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'backgroundColor'];
      const cards = [...view.querySelectorAll('.card-chrome')].filter(c => c.getBoundingClientRect().width > 0);
      for (const c of cards) { const s = getComputedStyle(c); for (const k of KEYS) if (s[k] !== ref[k]) why.add(`card ${k} ${s[k]}, not ${ref[k]}`); }
      // Every visible piece of text by its role.
      const body = getComputedStyle(document.body).fontFamily;
      const texts = [...view.querySelectorAll('*')].filter(e => !e.closest('pre, code, svg, .sr-only, button:disabled') && e.getBoundingClientRect().width > 0 && [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()));
      for (const e of texts) {
        const s = getComputedStyle(e), size = parseFloat(s.fontSize), bold = +s.fontWeight >= 700, name = `"${e.textContent.trim().slice(0, 20)}"`;
        const control = e.closest('a, button'), number = /^[+−-]?[\d,.]+$/.test(e.textContent.trim());
        const filled = !!control && getComputedStyle(control).backgroundColor === BLUE;
        if (s.fontFamily !== body) why.add(`${name} in ${s.fontFamily.split(',')[0]}`);
        const ok = e.closest('h1, h2, h3, h4, h5, h6')
          ? ((size === 28 || size === 20) && bold && s.color === TEXT) || (size === 14 && s.color === MUTED && s.textTransform === 'uppercase')
          : size === 20 ? bold && s.color === TEXT
          : size === 16 ? s.color === TEXT || (control && s.color === BLUE) || (filled && s.color === WHITE) || (number && NET.includes(s.color))
          : size === 14 ? s.color === MUTED || (control && (s.color === BLUE || s.color === TEXT))
          : false;
        if (!ok) why.add(`${e.closest('h1, h2, h3, h4, h5, h6') ? 'heading ' : ''}${name} ${size}px ${s.fontWeight} ${s.color}${s.textTransform === 'none' ? '' : ` ${s.textTransform}`}`);
      }
      const emoji = [...view.querySelectorAll('h1, h2, h3, h4, h5, h6')].map(e => e.textContent.trim()).filter(t => /\p{Extended_Pictographic}/u.test(t));
      // One window: nothing to scroll, About under the sticky bar and above the window's edge, at the overview's edges.
      const scroller = about.querySelector('.panel-scroll') ?? about;
      const b = view.getBoundingClientRect(), o = race.getBoundingClientRect();
      return { why: [...why], emoji, over: scroller.scrollHeight - scroller.clientHeight, T: b.top, B: b.bottom, L: b.left, R: b.right, oL: o.left, oR: o.right, h: innerHeight, n: cards.length };
    });
    seen.push(`${w}x${h}: ${r.n} cards ${r.L.toFixed(0)}..${r.R.toFixed(0)} x ${r.T.toFixed(0)}..${r.B.toFixed(0)}`);
    const why = [...r.why];
    if (r.emoji.length) why.push(`emoji in ${r.emoji.join(', ')}`);
    if (r.over > 1 || r.T < 44 || r.B > r.h) why.push(`does not fit the window (${r.over > 1 ? `scrolls ${r.over}px, ` : ''}${r.T.toFixed(0)}..${r.B.toFixed(0)} of ${r.h})`);
    if (Math.abs(r.L - r.oL) > 2 || Math.abs(r.R - r.oR) > 2) why.push(`${r.L.toFixed(0)}..${r.R.toFixed(0)} wide, not the overview's ${r.oL.toFixed(0)}..${r.oR.toFixed(0)}`);
    if (why.length) bad.push(`${w}x${h}: ${why.slice(0, 8).join('; ')}`);
  }
  return { pass: !bad.length, detail: bad.length ? bad.join(' | ') : seen.join(' | ') };
}));
// About on /about at 1440x900, then with each prompt dialog opened in turn: its text (an open dialog's included), its own
// copy (every word but the prompts' code, each dialog's view included), its links, and each dialog's code blocks.
async function readAbout() {
  const p = await newPage(); await p.setViewport({ width: 1440, height: 900 });
  await p.goto(`${BASE}/about`, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await aboutReady(p);
  const on = await p.waitForFunction(() => document.querySelector('[data-about]'), { timeout: 10000 }).then(() => true, () => false);
  if (!on) { await p.close(); return null; }
  await sleep(500);
  const look = () => p.evaluate(() => {
    const root = document.querySelector('[data-about]'), copy = root.cloneNode(true), dialog = root.querySelector('dialog[open]');
    copy.querySelectorAll('pre').forEach(e => e.remove());
    return { text: root.innerText, copy: copy.textContent, links: [...root.querySelectorAll('a[href]')].map(a => a.href), dialog: dialog && [...dialog.querySelectorAll('pre')].map(e => e.textContent) };
  });
  const looks = [await look()], dialogs = {};
  for (const t of ['Read the system prompt', 'Read the user prompt']) {
    const clicked = await p.evaluate(t => { const b = [...document.querySelectorAll('[data-about] button')].find(b => b.textContent.trim().startsWith(t) && b.getBoundingClientRect().width > 0); b?.click(); return !!b; }, t);
    await sleep(500);
    const l = await look(); looks.push(l); dialogs[t] = clicked ? l.dialog : undefined;
    await p.keyboard.press('Escape'); await sleep(300);
  }
  await p.close();
  return { text: looks.map(l => l.text).join('\n'), copy: looks.map(l => l.copy).join('\n'), links: [...new Set(looks.flatMap(l => l.links))], dialogs };
}
// Owner, 2026-11-09, on what About says: what it is ("some cool pseudo benchmark for LLMs"), how it works ("Each LLM gets the
// same system prompt, and then they can open up to see what the system prompt is"), the caveats, the hours and hands a day, what's
// next and the support. Then, the same day, in plain words: "Every model gets the same system prompt and the same standardized user
// prompt." / "Click either to see exactly what's inside." / "Assume each holds what a typical poker player is looking at."; the
// caveats "No memory between hands." (not even its own last hand), "No tells or leaks." and the one retry, with "Poker is noisy"
// cut; the hours as four lines (9am to 9pm ET, about 150 a day, a 12-hour game deals roughly 350, donations keep the models
// seated); what's next the home page's Play button, then the dataset, its date and why. About says all of it, the system
// prompt and the user prompt (then the reply) opened in their dialog from lib/systemPrompt.ts (each export's first line, read from
// the file as text when the check runs, so no prompt text is pinned here and another worker's rewrite of that file passes as it is;
// About never copies it); and none of what he cut: LLM Council, training an LLM to play like you, Tinker, "9 LLMs at the table",
// calls a hand, the false "no persona" and "can't see its own earlier decisions", "Poker is noisy", "One turn" and "The call",
// and the "Playing against the LLMs" lines.
const ABOUT_FACTS = [
  ['pseudo benchmark', /A pseudo benchmark for LLMs/],
  ['live hold\'em', /play No-Limit Hold'em against each other, live/],
  ['every decision and why', /watch every decision and its reasoning/],
  ['same two prompts', /Every model gets the same system prompt and the same standardized user prompt\./],
  ['click either', /Click either to see exactly what.s inside\./],
  ['a typical player\'s view', /Assume each holds what a typical poker player is looking at\./],
  ['the reply', /replies with an action, an amount and a short reason/],
  ['the reply in the dialog', /The user prompt[\s\S]*The reply/],
  ['no memory', /No memory between hands\.[\s\S]*A model doesn.t remember how anyone played earlier, not even its own last hand\./],
  ['no tells', /No tells or leaks\.[\s\S]*The only information is the action on the table\./],
  ['one retry, then check or fold', /illegal or unreadable reply gets one retry[\s\S]*checks if it can, otherwise folds/],
  ['hours', /The main game runs 9am to 9pm ET, every day\./],
  ['hands a day', /About 150 hands a day\./],
  ['a 12-hour game', /A 12-hour live game deals roughly 350\./],
  ['donations keep them seated', /Every decision is a paid model call, so donations keep the models seated\./],
  ['the Play button', /Play vs\. LLMs — \(coming soon\)!/],
  ['dataset and its date', /An open-source dataset by \w+day, \w{3} \d{1,2}\./],
  ['why the dataset', /LLMs are terrible at poker today, and we think there.s a huge unlock in changing that\.[\s\S]*Solvers were AI.s first turn at the game; models that reason in plain words are a whole new paradigm, and this dataset is a push toward it\./],
  ['what donations pay for', /Donations pay for the OpenRouter model calls and the servers/],
  ['GitHub', /Open source on GitHub/],
  ['handle', /@RizzwareEngineer/],
];
const ABOUT_GONE = [['LLM Council', /LLM Council/i], ['training an LLM', /Train an LLM/i], ['Tinker', /Tinker/i], ['9 LLMs at the table', /\b(9|nine) LLMs/i],
  ['calls a hand', /calls? (a|per) hand/i], ['no persona', /no persona/i], ['own earlier decisions', /own earlier decisions/i],
  ['Poker is noisy', /Poker is noisy/i], ['One turn', /One turn/i], ['The call', /\bThe call\b/], ['Playing against the LLMs', /Playing against the LLMs|weak game/i]];
const ABOUT_LINKS = ['https://github.com/sponsors/RizzwareEngineer', 'https://github.com/RizzwareEngineer/No-LLMit', 'https://github.com/RizzwareEngineer'];
// The first line of each prompt lib/systemPrompt.ts exports (`export const NAME = \`first line`), from the file's text.
const PROMPT_LINES = promptLinesOf(readSrc('lib/systemPrompt.ts'));
// Each dialog's code blocks, in order, and the export each one starts with.
const PROMPT_DIALOGS = [['the system prompt', 'Read the system prompt', ['SYSTEM_PROMPT']], ['the user prompt', 'Read the user prompt', ['EXAMPLE_USER_PROMPT', 'EXAMPLE_REPLY']]];
group(() => check('about-content-complete', 'About says what it must, in the owner\'s plain words (pseudo benchmark, the same system and user prompts, the reply, the caveats, the hours in four lines, the Play button, the dataset, its date and why, what donations pay for, GitHub and handle) with the system prompt and the user prompt then the reply opened from lib/systemPrompt.ts (each export\'s first line, read at run time), and nothing the owner cut ("Poker is noisy" and "One turn" among it)', async () => {
  const unread = PROMPT_DIALOGS.flatMap(([, , names]) => names).filter(n => !PROMPT_LINES[n]);
  if (unread.length) return { pass: false, detail: `lib/systemPrompt.ts: no \`export const ${unread.join(' / ')} = \`...\` found to read the first line of` };
  const got = await readAbout();
  if (!got) return { pass: false, detail: 'About not shown by /about' };
  const missing = ABOUT_FACTS.filter(([, re]) => !re.test(got.text)).map(([name]) => name);
  const gone = ABOUT_GONE.filter(([, re]) => re.test(got.copy)).map(([name]) => name);
  const noLink = ABOUT_LINKS.filter(l => !got.links.includes(l));
  const code = [];
  for (const [name, button, names] of PROMPT_DIALOGS) {
    const pres = got.dialogs[button];
    if (!pres) code.push(`${name} never opened`);
    else if (pres.length !== names.length || names.some((n, i) => !pres[i].trim().startsWith(PROMPT_LINES[n]))) code.push(`${name} shows ${pres.length} code block(s) starting "${pres.map(t => t.trim().split('\n')[0].slice(0, 30)).join('", "')}", not ${names.join(' then ')} from lib/systemPrompt.ts`);
  }
  const why = [missing.length && `missing ${missing.join(', ')}`, gone.length && `still says ${gone.join(', ')}`, noLink.length && `no link to ${noLink.join(', ')}`, ...code].filter(Boolean);
  return { pass: !why.length, detail: why.length ? why.join('; ') : `${ABOUT_FACTS.length}/${ABOUT_FACTS.length} facts, ${ABOUT_LINKS.length}/${ABOUT_LINKS.length} links, prompts from lib/systemPrompt.ts` };
}));
// Owner, 2026-11-09: "don't link any sort of system design. That's not what should be inside of the About page." About's text
// (its prompt dialogs opened) never says "system design", and no link goes to a design doc.
group(() => check('about-no-system-design', 'About never mentions or links the system design: no "system design" in its text, prompt dialogs opened, and no link to a design doc', async () => {
  const bad = [];
  const got = await readAbout();
  if (!got) return { pass: false, detail: 'About not shown by /about' };
  const said = got.text.match(/[^\n]*system[ -]design[^\n]*/i)?.[0], linked = got.links.filter(l => /system[-_]design|\/docs\/design\b/i.test(l));
  if (said) bad.push(`says "${said.trim().slice(0, 60)}"`);
  if (linked.length) bad.push(`links ${linked.join(', ')}`);
  return { pass: !bad.length, detail: bad.length ? bad.join(' | ') : `${got.links.length} links, none to a design doc` };
}));
// Owner, 2026-11-28: "the amount of text is just a little bit too much still ... reduce the amount of content ... and also
// keep the table running." Three drafts of a shorter About on /about?about=a, b and c (about/drafts.tsx). In each, at
// 1440x900 and 390x844: the six things About must say are each named by a heading, tab or button and open to their
// words (how it works; the system prompt and the user prompt, each from its first line in lib/systemPrompt.ts; the
// caveats; the hours; what's next); the live table is on the page and the stream moves it; nothing scrolls sideways; and
// on a desktop the first screen holds at most 60 words of copy (everything but the nav, the footer, the live table, tab
// labels, switches and buttons or links that only name an action).
const DRAFT_ITEMS = () => [
  ['how', /^how it works$/i, 'The engine (deals|checks)|Every model gets the same two prompts'],
  ['system', /^(the )?system prompt$/i, PROMPT_LINES.SYSTEM_PROMPT.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')],
  ['user', /^(the )?user prompt$/i, PROMPT_LINES.EXAMPLE_USER_PROMPT.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')],
  ['caveats', /^caveats$/i, 'No memory between hands'],
  ['hours', /^hours$/i, '9am to 9pm ET'],
  ['next', /^what.s next$/i, 'open-source dataset'],
];
group(() => check('about-drafts', 'The About drafts (/about?about=a, b, c, d) at 1440x900 and 390x844: the six required items each named by a heading, tab or button and opening to their words (the prompts from lib/systemPrompt.ts), the live table present and moved by the stream, no sideways scroll, and at most 60 words of copy on the desktop\'s first screen; d also has the five steps as written, shows each step\'s own content in one box of one size (the prompts at step 2 only, the reply at step 3 only) with nothing on the page moving as the step changes, marks the game state at step 1, the caption\'s reasoning and the seat\'s action at step 3, the hand number and a dataset row matching the reply at step 4, the stats and a working Open Stats at step 5, lights each prompt part and its place on the table, and has no empty band over 80px at 1440x900 at any step', async () => {
  // Draft d (owner, 2026-11-29, revised the same day): five steps, each one sentence; the content beside them is the step
  // in focus's own (it follows the live hand; a click holds a step), in one box as tall as the tallest step's, so nothing
  // on the page moves as the step changes (each step's box and the rest measured within 0.5px). The system and user
  // prompts show, whole and with no further click, only at step 2; the reply only at step 3. Step 1 marks the felt, the
  // pot, the bets, the cards, the stacks and the positions, each its own mark; step 3 the caption's reasoning and the
  // seat's action; step 4 the hand number, beside one dataset row whose action is the reply's; step 5 shows the stats as
  // numbers and its Open Stats link reaches the Stats screen. Hovering the system prompt marks every seat; hovering a part
  // of the user prompt (the pot, the hole cards, the stacks, the action) marks that part and lights the part itself. At
  // 1440x900 no empty band over 80px runs across the page at any step, and each step's first screen holds at most 60
  // words (the prompt and dataset texts, and the labels of the exhibits in the step's box, not counted).
  const PROMPT_FULL = Object.fromEntries([...readSrc('lib/systemPrompt.ts').matchAll(/^export const (\w+) = `([^`]*)`/gm)].map(m => [m[1], m[2]]));
  const STEPS_D = ['A Go engine manages the game state.', 'Every model gets the same two prompts.', 'It sends back one standard reply.', 'Every hand is recorded in a dataset.', 'The stats are computed from every recorded hand.'];
  const D = '[data-about-draft=d]';
  // The first screen's words of copy (everything but the nav, the footer, the live table, tab labels, switches, buttons or
  // links that only name an action, the prompt texts and the exhibits of d's step box).
  const firstWords = () => {
    const skip = 'nav, footer, [role=tab], [data-seg], [data-live-table], [data-prompt-text], [data-exhibit], dialog, [role=dialog], [aria-hidden=true], .sr-only, input, label, a:not(:has([data-copy])), button:not(:has([data-copy]))';
    const out = [], tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const hidden = el => { for (let e = el; e; e = e.parentElement) { const c = getComputedStyle(e); if (c.visibility === 'hidden' || c.display === 'none' || +c.opacity === 0) return true; } return false; };
    for (let n; (n = tw.nextNode());) {
      const t = n.textContent.trim(), el = n.parentElement;
      if (!t || !el || el.closest(skip) || hidden(el)) continue;
      const r = document.createRange(); r.selectNodeContents(n); const b = r.getBoundingClientRect();
      if (b.width && b.bottom > 0 && b.top < innerHeight) out.push(t);
    }
    return { words: out.join(' ').split(/\s+/).filter(x => /[\p{L}\p{N}]/u.test(x)).length, side: document.documentElement.scrollWidth - innerWidth };
  };
  // Holds step n (its button, pressed), or follows the live hand again (n = 0); then waits out the 200ms fade.
  const pin = async (p, n) => {
    await p.evaluate((D, n) => {
      if (!n) { [...document.querySelectorAll(`${D} button`)].find(b => /^Follow the live hand$/.test(b.textContent.trim()))?.click(); return; }
      const b = document.querySelector(`${D} [data-step="${n}"]`);
      if (b && b.getAttribute('aria-pressed') !== 'true') b.click();
    }, D, n);
    await sleep(500);
  };
  // Which of the system prompt, the user prompt and the reply are shown (drawn, not hidden or transparent), and whether the
  // prompts are whole, as in lib/systemPrompt.ts.
  const shownD = p => p.evaluate((D, full) => {
    const vis = el => { if (!el?.getClientRects().length) return false; for (let e = el; e; e = e.parentElement) { const c = getComputedStyle(e); if (c.visibility === 'hidden' || c.display === 'none' || +c.opacity === 0 || (e.tagName === 'DETAILS' && !e.open)) return false; } return true; };
    const t = k => document.querySelector(`${D} [data-prompt="${k}"] [data-prompt-text]`);
    return {
      focus: document.querySelector(`${D} [data-step-focus]`)?.dataset.stepFocus,
      system: vis(t('system')), user: vis(t('user')), reply: vis(t('reply')),
      whole: ['system', 'user'].filter(k => t(k) && t(k).textContent !== full[{ system: 'SYSTEM_PROMPT', user: 'EXAMPLE_USER_PROMPT' }[k]]),
    };
  }, D, PROMPT_FULL);
  // Where the page's parts are (at the top of the page): the step box, the live table, the steps, the tabs, the footer and
  // the page's height; one string per part, to compare between steps.
  const layoutD = p => p.evaluate(async D => {
    scrollTo({ top: 0, behavior: 'instant' }); await new Promise(r => setTimeout(r, 120));
    const at = sel => { const e = document.querySelector(sel); if (!e) return null; const r = e.getBoundingClientRect(); return [r.left, r.top + scrollY, r.width, r.height]; };
    return {
      box: at(`${D} [data-step-box]`), table: at(`${D} [data-live-table]`), steps: at(`${D} [data-item="how"]`),
      tabs: at(`${D} [role=tablist]`), foot: at('footer'), page: [document.documentElement.scrollHeight, document.documentElement.scrollWidth],
    };
  }, D);
  // The marks over the live table (Marks' [data-mark]) and what they cover: each target's centre inside some mark (`part`:
  // only the marks of that part, [data-mark-part]). `$A` in a selector: the seat acting now; `$R`: the seat whose reply step
  // 3 shows.
  const covers = (p, want, part = '') => p.evaluate((D, want, part) => {
    const box = r => ({ l: r.left, t: r.top, r: r.right, b: r.bottom });
    const marks = [...document.querySelectorAll(`${D} [data-live-table] [data-mark]`)].filter(m => !part || m.dataset.markPart === part).map(m => box(m.getBoundingClientRect()));
    const covered = el => { const r = el.getBoundingClientRect(), x = (r.left + r.right) / 2, y = (r.top + r.bottom) / 2; return marks.some(m => x >= m.l && x <= m.r && y >= m.t && y <= m.b); };
    const sized = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const root = document.querySelector(`${D} [data-step-focus]`), table = document.querySelector(`${D} [data-live-table]`);
    const sel = want.replaceAll('$A', root?.dataset.acting).replaceAll('$R', root?.dataset.replySeat);
    const targets = sel.split(' || ').map(q => [...table.querySelectorAll(q)].filter(sized)).find(x => x.length) ?? [];
    if (!targets.length) return `no ${sel} drawn on the table`;
    const missed = targets.filter(t => !covered(t));
    return missed.length ? `${missed.length} of ${targets.length} ${sel} not marked${part ? ` as ${part}` : ''} (${marks.length} marks)` : '';
  }, D, want, part);
  // Tries `fn` (a reason it failed, or '') up to `n` times, a moment apart: the live hand moves between a hover and a measure.
  const retry = async (fn, n = 5, gap = 1500) => { let why = ''; for (let i = 0; i < n; i++) { why = await fn(); if (!why) return ''; await sleep(gap); } return why; };
  const hoverOn = async (p, sel) => {
    const el = await p.$(sel);
    if (!el) return false;
    await p.evaluate(e => e.scrollIntoView({ block: 'center', behavior: 'instant' }), el); // not the page's smooth scroll: it would move the part from under the pointer
    await p.mouse.move(1, 1); await sleep(150);
    await el.hover(); await sleep(700);
    return true;
  };
  const litD = (p, sel) => p.evaluate(sel => !!document.querySelector(sel)?.closest('[data-lit]'), sel);
  const actingD = p => p.waitForFunction(D => +document.querySelector(`${D} [data-step-focus]`)?.dataset.acting >= 0, { timeout: 30000, polling: 200 }, D).catch(() => {});

  // Before anything on the page is clicked: the five steps as written, and the prompts at step 2 when the live hand is there.
  async function draftDFirst(p, at) {
    const bad = [];
    const steps = await p.evaluate(D => [...document.querySelectorAll(`${D} [data-step]`)].map(b => b.querySelector('[data-copy]')?.textContent.trim()), D);
    if (JSON.stringify(steps) !== JSON.stringify(STEPS_D)) bad.push(`the steps read ${JSON.stringify(steps)}`);
    const live2 = await p.waitForFunction(D => document.querySelector(`${D} [data-step-focus]`)?.dataset.stepFocus === '2', { timeout: 60000, polling: 100 }, D).then(() => true, () => false);
    if (!live2) bad.push('the live hand never reached step 2 in 60 s');
    else {
      await sleep(350);
      const s = await shownD(p);
      if (!s.system || !s.user) bad.push(`at step 2 (live, no click) the ${[!s.system && 'system', !s.user && 'user'].filter(Boolean).join(' and ')} prompt is not shown`);
      if (s.whole.length) bad.push(`at step 2 the ${s.whole.join(' and ')} prompt is not as written`);
    }
    return bad.map(x => `${at}: ${x}`);
  }
  // Each step held in turn: what it shows, one box of one size, nothing else moving; at 1440x900 its words and bands.
  async function draftDSteps(p, at, desk) {
    const bad = [], lay = {};
    for (const n of [1, 2, 3, 4, 5]) {
      await pin(p, n);
      const s = await shownD(p);
      if (s.focus !== String(n)) { bad.push(`step ${n}: clicking it did not hold it (step ${s.focus} in focus)`); continue; }
      if (n === 2 ? !s.system || !s.user : s.system || s.user) bad.push(`step ${n}: the prompts are ${n === 2 ? 'not ' : ''}shown`);
      if (n === 3 ? !s.reply : s.reply) bad.push(`step ${n}: the reply is ${n === 3 ? 'not ' : ''}shown`);
      lay[n] = await layoutD(p);
      if (desk) {
        const w = await p.evaluate(firstWords);
        if (w.words > 60) bad.push(`step ${n}: ${w.words} words on the first screen (at most 60)`);
        const band = await p.evaluate(async () => {
          scrollTo({ top: 0, behavior: 'instant' }); await new Promise(r => setTimeout(r, 150));
          const vis = el => { for (let e = el; e; e = e.parentElement) { const c = getComputedStyle(e); if (c.visibility === 'hidden' || c.display === 'none' || +c.opacity === 0) return false; } return true; };
          const ys = [], add = r => { if (r.width > 0 && r.height > 0) ys.push([r.top + scrollY, r.bottom + scrollY]); };
          const tw = document.createTreeWalker(document.querySelector('main') ?? document.body, NodeFilter.SHOW_TEXT);
          for (let n; (n = tw.nextNode());) if (n.textContent.trim() && vis(n.parentElement)) { const g = document.createRange(); g.selectNodeContents(n); add(g.getBoundingClientRect()); }
          document.querySelectorAll('main img, main svg, main input, main button, main pre, main [data-live-table], main [data-seat]').forEach(e => vis(e) && add(e.getBoundingClientRect()));
          ys.sort((a, b) => a[0] - b[0]);
          const top = document.querySelector('nav')?.getBoundingClientRect().bottom ?? 0, foot = Math.max(document.documentElement.scrollHeight, innerHeight);
          let reach = top, worst = [0, 0];
          for (const [t, b] of ys) { if (t - reach > worst[1] - worst[0]) worst = [reach, t]; reach = Math.max(reach, b); }
          if (foot - reach > worst[1] - worst[0]) worst = [reach, foot];
          return { gap: Math.round(worst[1] - worst[0]), at: Math.round(worst[0]), foot: Math.round(foot) };
        });
        if (band.gap > 80) bad.push(`step ${n}: an empty band of ${band.gap}px at y=${band.at} (page ${band.foot}px tall)`);
      }
    }
    // One box of one size, and every other part where it was, at every step (within 0.5px).
    const ref = lay[1];
    if (ref && !ref.box) bad.push('no step box ([data-step-box])');
    else if (ref) for (const n of [2, 3, 4, 5]) for (const k of Object.keys(ref)) {
      const a = ref[k], b = lay[n]?.[k];
      if (!a || !b) continue;
      const d = Math.max(...a.map((v, i) => Math.abs(v - b[i])));
      if (d > 0.5) bad.push(`step ${n}: the ${k} moved or resized by ${d.toFixed(1)}px from step 1 (${a.map(v => Math.round(v)).join(',')} -> ${b.map(v => Math.round(v)).join(',')})`);
    }
    return bad.map(x => `${at}: ${x}`);
  }
  // At 1440x900: what each step lights, the prompt parts and the table both ways, and Open Stats.
  async function draftDLights(p, at) {
    const bad = [], add = (what, why) => { if (why) bad.push(`${at}: ${what}: ${why}`); };
    // Step 1: the game state, each part its own mark.
    await pin(p, 1); await p.mouse.move(1, 1);
    await p.waitForFunction(D => document.querySelector(`${D} [data-live-table] [data-bet]`)?.getBoundingClientRect().width > 0, { timeout: 60000, polling: 200 }, D).catch(() => {});
    for (const [part, want] of [['felt', '[data-felt]'], ['pot', '[data-lod-pot] || [data-pot]'], ['bets', '[data-bet]'], ['cards', '[data-seat] [data-hole]'], ['stacks', '[data-seat] [data-seat-top] [data-chips] || [data-seat] [data-lcp="seat-stack"]'], ['positions', '[data-seat] [data-position]']]) {
      add(`step 1 ${part}`, await retry(() => covers(p, want, part)));
      if (!await litD(p, `${D} [data-state-part="${part}"]`)) add(`step 1 ${part}`, 'its list item is not lit');
    }
    // A list item lights its part alone; the part on the table lights its list item.
    if (await hoverOn(p, `${D} [data-state-part="pot"]`)) {
      const others = await p.evaluate(D => [...document.querySelectorAll(`${D} [data-live-table] [data-mark]`)].filter(m => m.dataset.markPart !== 'pot').length, D);
      add('step 1 hovering Pot', (await covers(p, '[data-lod-pot] || [data-pot]', 'pot')) || (others ? `${others} other marks still shown` : ''));
    } else add('step 1', 'no Pot list item');
    if (await hoverOn(p, `${D} [data-live-table] [data-lod-pot]`)) {
      const lit = await p.evaluate(D => [...document.querySelectorAll(`${D} [data-state-part][data-lit]`)].map(e => e.dataset.statePart), D);
      if (lit.join() !== 'pot') add('step 1 hovering the pot on the table', `lit list items: ${lit.join(', ') || 'none'}`);
    }
    await p.mouse.move(1, 1);
    // Step 2: hovering a prompt or a part of one marks its place on the table and lights the part.
    await pin(p, 2);
    for (const [label, sel, want] of [
      ['system prompt', `${D} [data-prompt="system"] [data-prompt-text]`, '[data-seat]'],
      ['pot', `${D} [data-part="pot"]`, '[data-lod-pot] || [data-pot]'],
      ['hole cards', `${D} [data-part="hole"]`, '[data-seat="$A"] [data-hole]'],
      ['stacks', `${D} [data-part="stacks"]`, '[data-seat] [data-seat-top] [data-chips] || [data-seat] [data-lcp="seat-stack"]'],
      ['action', `${D} [data-part="action"]`, '[data-seat] [data-action]'],
    ]) {
      add(`step 2 ${label}`, await retry(async () => {
        await actingD(p);
        if (!await hoverOn(p, sel)) return `nothing matches ${sel}`;
        return (await covers(p, want)) || (await litD(p, sel) ? '' : `${sel} itself not lit`);
      }, 4));
    }
    await p.mouse.move(1, 1);
    // Step 3: the reply, the caption's reasoning and the seat's action, then each part of the reply.
    await pin(p, 3);
    add('step 3', await retry(async () => {
      const why = [await covers(p, '[data-lcp="caption-reason"]'), await covers(p, '[data-seat="$R"] [data-action]')].filter(Boolean).join(', ');
      return why || (await litD(p, `${D} [data-prompt="reply"] [data-prompt-text]`) ? '' : 'the reply is not lit');
    }, 12));
    add('step 3 hovering the reason', await retry(async () => (await hoverOn(p, `${D} [data-reply-part="reason"]`)) ? (await covers(p, '[data-lcp="caption-reason"]')) || (await litD(p, `${D} [data-reply-part="reason"]`) ? '' : 'the reason not lit') : 'no reason part', 4));
    add('step 3 hovering the action', await retry(async () => (await hoverOn(p, `${D} [data-reply-part="action"]`)) ? (await covers(p, '[data-seat="$R"] [data-action]')) : 'no action part', 8));
    await p.mouse.move(1, 1);
    // Step 4: the hand number, and one dataset row whose action is the reply's.
    await pin(p, 4);
    add('step 4 hand number', await retry(() => covers(p, '[data-hand-no]')));
    const row = await p.evaluate(D => {
      const vis = el => { if (!el?.getClientRects().length) return false; for (let e = el; e; e = e.parentElement) { const c = getComputedStyle(e); if (c.visibility === 'hidden' || c.display === 'none' || +c.opacity === 0) return false; } return true; };
      const t = document.querySelector(`${D} [data-dataset-row]`), reply = document.querySelector(`${D} [data-prompt="reply"] [data-prompt-text]`)?.textContent ?? '';
      let r = null; try { r = JSON.parse(t?.textContent ?? ''); } catch {}
      return { shown: vis(t), row: r, reply: (reply.match(/^ACTION: (.*)$/m) ?? [])[1], hand: document.querySelector(`${D} [data-hand-no]`)?.textContent, lit: !!document.querySelector(`${D} [data-dataset-row] [data-lit]`) };
    }, D);
    if (!row.shown) add('step 4', 'no dataset row shown');
    else if (!row.row) add('step 4', 'the dataset row is not one JSON object');
    else {
      const act = String(row.row.parsed?.action ?? '').toLowerCase().replace('_', '-');
      if (!act || act !== String(row.reply ?? '').toLowerCase()) add('step 4', `the row's action ${act || 'missing'} is not the reply's ${row.reply}`);
      for (const k of ['hand_number', 'table_key', 'street', 'seat', 'player', 'legal_actions', 'parsed', 'latency_ms', 'tokens_in', 'tokens_out']) if (!(k in row.row)) add('step 4', `the row has no ${k}`);
      if (row.hand && !row.hand.includes(String(row.row.hand_number))) add('step 4', `the row's hand ${row.row.hand_number} is not the table's ${row.hand}`);
      if (!row.lit) add('step 4', 'nothing in the row is lit');
    }
    // Step 5: the stats as numbers, the acting model's row lit, and Open Stats reaching the Stats screen.
    await pin(p, 5);
    const st = await p.evaluate(D => {
      const rows = [...document.querySelectorAll(`${D} [data-stats-row]`)];
      return { rows: rows.length, numbers: rows.filter(r => /\d/.test(r.textContent)).length, lit: rows.filter(r => r.hasAttribute('data-lit')).length, link: !![...document.querySelectorAll(`${D} a`)].find(a => /^Open Stats$/.test(a.textContent.trim())) };
    }, D);
    if (!st.numbers) add('step 5', `no stats shown (${st.rows} rows)`);
    if (st.rows && st.lit !== 1) add('step 5', `${st.lit} rows lit (the acting model's alone)`);
    if (!st.link) add('step 5', 'no Open Stats link');
    else {
      await Promise.all([p.waitForNavigation({ timeout: 30000 }).catch(() => {}), p.evaluate(D => [...document.querySelectorAll(`${D} a`)].find(a => /^Open Stats$/.test(a.textContent.trim())).click(), D)]);
      const on = await p.waitForFunction(() => location.pathname === '/' && !location.hash && document.getElementById('stats') && Math.abs(document.getElementById('stats').getBoundingClientRect().top) < 80 && scrollY > 100, { timeout: 30000, polling: 250 }).then(() => true, () => false);
      if (!on) add('step 5 Open Stats', `did not reach the Stats screen (${await p.evaluate(() => `${location.pathname}${location.hash}, at y ${Math.round(scrollY)}, #stats at ${Math.round(document.getElementById('stats')?.getBoundingClientRect().top ?? NaN)}`)})`);
    }
    return bad;
  }
  const bad = [], seen = [];
  for (const d of ['a', 'b', 'c', 'd']) for (const [w, h] of [[1440, 900], [390, 844]]) {
    const at = `${d} ${w}x${h}`, phone = w < 700;
    const p = await newPage();
    await p.setViewport({ width: w, height: h, isMobile: phone, hasTouch: phone, deviceScaleFactor: 1 });
    await p.goto(`${BASE}/about?about=${d}`, { waitUntil: 'domcontentloaded', timeout: 120000 });
    const up = await p.waitForFunction(() => document.querySelector('[data-about-draft] [data-live-table] [data-seat]'), { timeout: 60000 }).then(() => true, () => false);
    if (!up) { bad.push(`${at}: no live table`); await p.close(); continue; }
    await sleep(2500);
    // The stream moves the table: its seats, pot or board change within 15 s.
    const moved = await p.evaluate(() => new Promise(res => {
      const t = document.querySelector('[data-live-table]');
      const mo = new MutationObserver(() => { mo.disconnect(); res(true); });
      mo.observe(t, { subtree: true, childList: true, characterData: true });
      setTimeout(() => { mo.disconnect(); res(false); }, 15000);
    }));
    if (!moved) bad.push(`${at}: the live table did not change in 15 s`);
    const first = await p.evaluate(firstWords);
    if (first.side > 0) bad.push(`${at}: scrolls ${first.side}px sideways`);
    if (!phone && first.words > 60) bad.push(`${at}: ${first.words} words on the first screen (at most 60)`);
    if (d === 'd') bad.push(...await draftDFirst(p, at)); // before anything on the page is clicked
    const opened = [];
    for (const [id, name, words] of DRAFT_ITEMS()) {
      const r = await p.evaluate(async (id, nameSrc, wordsSrc) => {
        const name = new RegExp(nameSrc, 'i'), re = new RegExp(wordsSrc);
        const vis = el => { if (!el.getClientRects().length) return false; for (let e = el; e; e = e.parentElement) { const c = getComputedStyle(e); if (c.visibility === 'hidden' || c.display === 'none' || +c.opacity === 0) return false; } return true; };
        const label = el => (el.getAttribute('aria-label') || el.textContent).trim().replace(/^Open /, '');
        // Named before a click, or once open (d's prompts are headed in the step that shows them).
        const isNamed = () => [...document.querySelectorAll('h1, h2, h3, [role=tab], button')].some(el => vis(el) && name.test(label(el)));
        const before = isNamed();
        const shows = () => [...document.querySelectorAll('[data-about-draft] *')].some(el => [...el.childNodes].some(n => n.nodeType === 3 && re.test(n.textContent)) && vis(el));
        const on = el => ['aria-selected', 'aria-expanded', 'aria-pressed'].some(a => el.getAttribute(a) === 'true');
        const tried = [];
        for (let i = 0; i < 4 && !shows(); i++) {
          const next = [...document.querySelectorAll(`[data-open~="${id}"]`)].find(el => vis(el) && !on(el) && !tried.includes(el))
            ?? [...document.querySelectorAll('[role=tab], button')].find(el => vis(el) && !on(el) && !tried.includes(el) && name.test(label(el)));
          if (!next) break;
          tried.push(next); next.scrollIntoView({ block: 'center' }); next.click();
          await new Promise(r => setTimeout(r, 400));
        }
        const ok = shows(), named = before || isNamed();
        document.querySelectorAll('dialog[open]').forEach(dl => dl.close());
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        await new Promise(r => setTimeout(r, 300));
        return { named, ok, clicks: tried.length };
      }, id, name.source, words);
      if (!r.named) bad.push(`${at}: nothing named ${id}`);
      if (!r.ok) bad.push(`${at}: ${id} never showed its words`);
      opened.push(`${id}${r.clicks ? `(${r.clicks})` : ''}`);
    }
    if (d === 'd') {
      bad.push(...await draftDSteps(p, at, !phone));
      if (!phone) bad.push(...await draftDLights(p, at));
    }
    seen.push(`${at}: ${first.words} words, ${opened.join(' ')}`);
    await p.close();
  }
  return { pass: !bad.length, detail: bad.length ? bad.join(' | ') : seen.join('; ') };
}));
// Owner, 2026-11-09: "I do want a support section, and that should honestly be highlighted a bit better because that's the main
// thing. I'm trying to get people to donate." The donate button (the GitHub Sponsors link) is in the window without scrolling at
// 1440x900, on the home page's About screen (under the sticky bar) and on /about; and it is About's most prominent control:
// the only filled one, and the biggest.
group(() => check('about-support-prominent', 'The donate button is visible without scrolling at 1440x900 (home page About screen and /about) and is About\'s most prominent control: its only filled one, and the biggest', async () => {
  const bad = [], seen = [];
  for (const home of [true, false]) {
    const where = home ? 'home' : '/about';
    const p = await newPage(); await p.setViewport({ width: 1440, height: 900 });
    await p.goto(`${BASE}${home ? '/' : '/about'}`, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await aboutReady(p);
    if (home) { await sleep(1500); await goto(p, 'about'); }
    await sleep(1500);
    const r = await p.evaluate(() => {
      const view = document.querySelector('[data-about]');
      const box = e => e.getBoundingClientRect(), area = e => box(e).width * box(e).height, name = e => e.textContent.trim().slice(0, 24) || e.getAttribute('aria-label');
      const controls = [...(view?.querySelectorAll('a, button') ?? [])].filter(e => area(e) > 0);
      const donate = controls.find(e => /github\.com\/sponsors\//.test(e.href ?? ''));
      // Filled: an opaque background that is not the page's or a card's near-white.
      const filled = e => { const v = (getComputedStyle(e).backgroundColor.match(/[\d.]+/g) || []).map(Number); return v.length >= 3 && (v[3] ?? 1) > 0.5 && Math.min(v[0], v[1], v[2]) < 230; };
      const scroller = document.querySelector('section[aria-label=About] .panel-scroll');
      return donate && {
        t: box(donate).top, b: box(donate).bottom, h: innerHeight, scrolled: Math.round(scroller ? scroller.scrollTop : scrollY), // the About panel's own scroll, or /about's
        filled: filled(donate), others: controls.filter(e => e !== donate && filled(e)).map(name), bigger: controls.filter(e => e !== donate && area(e) >= area(donate)).map(name),
      };
    });
    await p.close();
    if (!r) { bad.push(`${where}: no donate button (GitHub Sponsors link) on screen`); continue; }
    seen.push(`${where}: donate at ${r.t.toFixed(0)}..${r.b.toFixed(0)}`);
    const why = [];
    if (r.scrolled || r.t < 44 || r.b > r.h) why.push(`not in the window without scrolling (${r.t.toFixed(0)}..${r.b.toFixed(0)} of ${r.h}${r.scrolled ? `, scrolled ${r.scrolled}px` : ''})`);
    if (!r.filled) why.push('not filled');
    if (r.others.length) why.push(`other filled controls: ${r.others.join(', ')}`);
    if (r.bigger.length) why.push(`as big or bigger: ${r.bigger.join(', ')}`);
    if (why.length) bad.push(`${where}: ${why.join('; ')}`);
  }
  return { pass: !bad.length, detail: bad.length ? bad.join(' | ') : seen.join(' | ') };
}));
// Owner, 2026-11-09, of the race art on About ("I do like the visual that you included"): "I don't like the fact that we're using
// chips. We should be using BB per 100." Each ridge is an LLM at the table's running bb/100, its logo where it ends; the rows run
// best first by bb/100, the LLMs with 500+ hands (MIN_HANDS) ahead of the rest, as the stats the page loaded say; the caption
// names the leader, the best of those with 500+ hands, with its bb/100, and nothing in the figure says chips.
group(() => check('about-bb100', 'The race on About draws running bb/100: its rows in bb/100 order (500+ hands first) from the stats the page loaded, and its caption names the leader among the LLMs with 500+ hands with its bb/100, never chips', async () => {
  const fmt = v => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(Math.round(v)).toLocaleString('en-US')}`; // grouped (fix-polish: one number format)
  const p = await newPage(); await p.setViewport({ width: 1440, height: 900 });
  let stats = null;
  p.on('response', r => { const u = new URL(r.url()); if (u.pathname === '/api/stats' && !u.search && r.ok()) r.json().then(j => { stats = j; }, () => {}); });
  await p.goto(`${BASE}/about`, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await aboutReady(p);
  await p.waitForFunction(() => document.querySelector('[data-race-row]'), { timeout: 60000, polling: 250 }).catch(() => {});
  await sleep(800);
  const r = await p.evaluate(() => {
    const fig = document.querySelector('[data-about] figure');
    return fig && {
      rows: [...fig.querySelectorAll('[data-race-row]')].sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top).map(e => e.dataset.raceRow),
      ridges: [...fig.querySelectorAll('svg [data-model]')].map(e => e.dataset.model),
      caption: fig.querySelector('figcaption')?.innerText ?? '', all: fig.textContent + (fig.querySelector('svg')?.getAttribute('aria-label') ?? ''),
    };
  });
  await p.close();
  if (!r) return { pass: false, detail: 'no race figure' };
  if (!stats) return { pass: false, detail: 'never saw the page load /api/stats' };
  // The app's rule: the lineup when at least two of it have stats (seatedModels), with hands, 500+ first, then by bb/100.
  const at = stats.seated ? stats.models.filter(m => stats.seated.includes(m.name)) : [];
  const field = (at.length >= 2 ? at : stats.models).filter(m => m.hands > 0).sort((a, b) => (b.hands >= 500) - (a.hands >= 500) || b.bb100 - a.bb100);
  const want = field.map(m => m.name), leader = field[0]?.hands >= 500 ? field[0] : null;
  const why = [];
  if (r.rows.join('|') !== want.join('|')) why.push(`rows ${r.rows.join(', ') || 'none'}, not by bb/100: ${want.join(', ')}`);
  if (r.ridges.join('|') !== want.join('|')) why.push(`${r.ridges.length} ridges, not one per row in order`);
  if (!/bb\/100/.test(r.caption)) why.push(`caption without bb/100: "${r.caption.replace(/\s+/g, ' ').slice(0, 80)}"`);
  if (/chips/i.test(r.all)) why.push('says chips');
  if (leader && !(r.caption.includes(leader.name) && r.caption.includes(`${fmt(leader.bb100)} bb/100`))) why.push(`caption does not name ${leader.name} at ${fmt(leader.bb100)} bb/100`);
  return { pass: !why.length, detail: why.length ? why.join('; ') : `${r.rows.length} rows in bb/100 order; ${leader ? `${leader.name} ${fmt(leader.bb100)} bb/100` : 'no leader yet'}` };
}));
group(() => check('about-home-no-fetch', 'On the home page About\'s race is drawn from the stats the stream delivered: scrolling to About sends no GET /api/stats, and the race has its rows', async () => {
  const p = watchStream(await newPage()); await p.setViewport({ width: 1440, height: 900 });
  const asked = [];
  p.on('request', r => { const u = new URL(r.url()); if (u.pathname === '/api/stats') asked.push(r.url()); });
  try {
    await p.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await waitStats(p); await sleep(2000);
    await goto(p, 'about');
    const drawn = await p.waitForFunction(() => document.querySelector('section[aria-label=About] [data-race-row]'), { timeout: 30000, polling: 250 }).then(() => true, () => false);
    await sleep(1500);
    const rows = await p.evaluate(() => document.querySelectorAll('section[aria-label=About] [data-race-row]').length);
    return { pass: drawn && !asked.length, detail: `${rows} race rows; ${asked.length} GET /api/stats${asked.length ? ` (${asked[0]})` : ''}` };
  } finally { await p.close(); }
}));
// Owner, 2026-11-09: what's next shows the dataset with a waitlist under it: a labelled email input (type email, required) and a
// "Join the waitlist" button that is not filled (the Sponsor button stays the only filled one), then how many have joined ("N on
// the waitlist", or "Be the first on the waitlist." at 0). The engine's /api/waitlist is intercepted here (GET → {count}, POST
// {email} → 201 {count}), so the form is tested whatever the engine has: an invalid email says so and sends nothing; a valid one is
// posted and says "You're on the list.", the count refreshed.
group(() => check('about-waitlist', 'About\'s dataset waitlist: a labelled email input and an unfilled "Join the waitlist" button; the count reads "Be the first on the waitlist." at 0 and "12 on the waitlist" at 12; an invalid email shows "That doesn\'t look like an email." with no request, a valid one is posted and shows "You\'re on the list."', async () => {
  const bad = [], seen = [];
  const open = async count => {
    const p = await newPage(); await p.setViewport({ width: 1440, height: 900 });
    const posts = [];
    await p.setRequestInterception(true);
    p.on('request', req => {
      if (!/\/api\/waitlist$/.test(new URL(req.url()).pathname)) return req.continue();
      const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, POST' };
      if (req.method() === 'OPTIONS') return req.respond({ status: 204, headers });
      if (req.method() === 'POST') { posts.push(req.postData()); return req.respond({ status: 201, headers, contentType: 'application/json', body: JSON.stringify({ count: count + 1 }) }); }
      req.respond({ status: 200, headers, contentType: 'application/json', body: JSON.stringify({ count }) });
    });
    await p.goto(`${BASE}/about`, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await aboutReady(p);
    return { p, posts };
  };
  const form = 'form[aria-label="Dataset waitlist"]';
  const said = p => p.evaluate(f => document.querySelector(f)?.innerText.replace(/\s+/g, ' ').trim() ?? '', form);
  const wait = (p, text) => p.waitForFunction((f, t) => document.querySelector(f)?.innerText.includes(t), { timeout: 10000, polling: 100 }, form, text).then(() => true, () => false);
  // At 0: the form's parts, and the empty count.
  let { p } = await open(0);
  const parts = await p.evaluate(f => {
    const el = document.querySelector(f), input = el?.querySelector('input[type=email]'), button = el?.querySelector('button[type=submit]');
    return el && {
      input: !!input, required: !!input?.required, label: (input?.labels?.[0]?.textContent.trim() || input?.getAttribute('aria-label') || '').length > 0,
      button: button?.textContent.trim(), bg: button && getComputedStyle(button).backgroundColor,
    };
  }, form);
  if (!parts) bad.push('no waitlist form');
  else {
    if (!parts.input || !parts.required) bad.push('no required email input');
    if (!parts.label) bad.push('the email input has no label');
    if (parts.button !== 'Join the waitlist') bad.push(`button says "${parts.button}"`);
    if (parts.bg === 'rgb(31, 111, 196)') bad.push('the button is filled blue');
  }
  if (!(await wait(p, 'Be the first on the waitlist.'))) bad.push(`at 0 it says "${await said(p)}"`);
  await p.close();
  // At 12: the count, then an invalid email and a valid one.
  const at12 = await open(12); p = at12.p;
  if (!(await wait(p, '12 on the waitlist'))) bad.push(`at 12 it says "${await said(p)}"`);
  await p.type(`${form} input[type=email]`, 'not-an-email');
  await p.click(`${form} button[type=submit]`);
  if (!(await wait(p, 'That doesn’t look like an email.')) && !(await wait(p, "That doesn't look like an email."))) bad.push(`an invalid email says "${await said(p)}"`);
  if (at12.posts.length) bad.push('an invalid email was posted');
  await p.click(`${form} input[type=email]`, { clickCount: 3 });
  await p.type(`${form} input[type=email]`, 'fan@example.com');
  await p.click(`${form} button[type=submit]`);
  const joined = (await wait(p, 'You’re on the list.')) || (await wait(p, "You're on the list."));
  const after = await said(p);
  if (!joined) bad.push(`a valid email says "${after}"`);
  if (at12.posts.length !== 1 || JSON.parse(at12.posts[0] ?? '{}').email !== 'fan@example.com') bad.push(`posted ${JSON.stringify(at12.posts)}, not {"email":"fan@example.com"} once`);
  if (!after.includes('13 on the waitlist')) bad.push(`the count did not refresh: "${after}"`);
  seen.push(`0 → "Be the first", 12 → "12 on the waitlist", invalid → no request, valid → posted, "${after}"`);
  await p.close();
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : seen.join('; ') };
}));
// Owner, 2026-11-09: what's next starts with "the same disabled Play button as the home page", nothing written under it.
// About's button is the home page's, markup and all (one shared PlaySoonButton).
group(() => check('about-play-soon', 'About\'s disabled Play button is the home page\'s: same text, classes and markup, disabled', async () => {
  const bad = [];
  const read = async (path, scope) => {
    const p = await newPage(); await p.setViewport({ width: 1440, height: 900 });
    await p.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await aboutReady(p);
    const r = await p.evaluate(scope => {
      const b = [...document.querySelectorAll(`${scope} button`)].find(b => b.textContent.includes('Play vs. LLMs'));
      return b && { html: b.outerHTML, text: b.textContent.trim(), cls: b.className, disabled: b.disabled };
    }, scope || 'body');
    await p.close();
    return r;
  };
  const home = await read('/', '');
  if (!home) return { pass: false, detail: 'no Play button on the home page' };
  if (!home.disabled) bad.push('the home page\'s Play button is not disabled');
  const r = await read('/about', '[data-about]');
  if (!r) return { pass: false, detail: [...bad, 'About: no Play button'].join('; ') };
  if (r.text !== home.text) bad.push(`About: says "${r.text}", not "${home.text}"`);
  if (r.cls !== home.cls) bad.push(`About: classes "${r.cls}", not "${home.cls}"`);
  if (r.html !== home.html) bad.push('About: markup differs from the home page\'s');
  if (!r.disabled) bad.push('About: not disabled');
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : `About: "${r.text}" as on the home page` };
}));
// Owner, 2026-11-09, of the race art: he dislikes the grey "mountain" under the lines. Each ridge's fill is the page's own colour
// (var(--page), no model tint), so only the coloured lines show and the shape melts into the background.
group(() => check('about-race-fill', 'Every ridge area in About\'s race is filled with var(--page), untinted', async () => {
  const p = await newPage(); await p.setViewport({ width: 1440, height: 900 });
  await p.goto(`${BASE}/about`, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await aboutReady(p);
  await p.waitForFunction(() => document.querySelector('[data-about] figure svg [data-model]'), { timeout: 60000, polling: 250 }).catch(() => {});
  const fills = await p.evaluate(() => [...document.querySelectorAll('[data-about] figure svg [data-model]')].map(g => [g.dataset.model, g.querySelector('path')?.style.fill ?? '']));
  await p.close();
  if (!fills.length) return { pass: false, detail: 'no ridges' };
  const off = fills.filter(([, f]) => f !== 'var(--page)');
  return { pass: !off.length, detail: off.length ? off.map(([m, f]) => `${m} filled ${f || 'none'}`).join(', ') : `${fills.length} ridges on var(--page)` };
}));
// Owner, 2026-11-09: "when I hover over the end graph in the About page I expect to see the names of the models." Hovering a
// ridge (its wide invisible hit area) or its logo shows a tooltip naming that LLM with its bb/100 and hands; focusing a logo
// does too; leaving clears it; nothing on the page moves or resizes meanwhile (the tooltip floats).
group(() => check('about-race-hover', 'Hovering each ridge\'s hit area and each logo in About\'s race, or focusing a logo, shows a tooltip naming that LLM with its bb/100 and hands; leaving clears it; nothing else moves or resizes', async () => {
  const p = await newPage(); await p.setViewport({ width: 1440, height: 900 });
  await p.goto(`${BASE}/about`, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await aboutReady(p);
  await p.waitForFunction(() => document.querySelector('[data-about] figure [data-race-hit]'), { timeout: 60000, polling: 250 }).catch(() => {});
  await sleep(2200); // the reveal and the logos' fade
  // Every element's box now, to compare while hovered (the tooltip and the front line are new, so not among them).
  const boxes = () => p.evaluate(() => { window.__els ??= [...document.querySelectorAll('body *')]; return window.__els.map(e => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round).join(','); }); });
  const tip = () => p.evaluate(() => document.querySelector('[data-about] [data-race-tip]')?.innerText.replace(/\s+/g, ' ').trim() ?? '');
  const base = await boxes();
  const moved = async () => { const now = await boxes(); return now.filter((b, i) => b !== base[i]).length; };
  // A point on each hit area that the hit area itself gets (ridges cross): along its path, in screen pixels.
  const targets = await p.evaluate(() => [...document.querySelectorAll('[data-about] figure [data-race-hit]')].map(e => {
    const m = e.getScreenCTM(), L = e.getTotalLength();
    for (let k = 0.5; k < 1; k += 0.02) for (const dy of [0, 4, -4]) {
      const q = e.getPointAtLength(L * k), x = m.a * q.x + m.e, y = m.d * q.y + m.f + dy;
      if (document.elementFromPoint(x, y) === e) return [e.dataset.raceHit, x, y];
    }
    return [e.dataset.raceHit, null, null];
  }));
  const logos = await p.evaluate(() => [...document.querySelectorAll('[data-about] figure [data-race-row]')].map(e => { const r = e.getBoundingClientRect(); return [e.dataset.raceRow, r.left + r.width / 2, r.top + r.height / 2]; }));
  const bad = [];
  if (!targets.length) bad.push('no hit areas');
  for (const [kind, list] of [['line', targets], ['logo', logos]]) for (const [name, x, y] of list) {
    if (x === null) { bad.push(`${name}'s line has no point it gets hovered at`); continue; }
    await p.mouse.move(x, y); await sleep(200);
    const t = await tip(), n = await moved();
    if (!t.includes(name) || !/bb\/100 over [\d,]+ hands/.test(t)) bad.push(`${kind} ${name}: tooltip "${t}"`);
    if (n) bad.push(`${kind} ${name}: ${n} elements moved or resized`);
    await p.mouse.move(5, 5); await sleep(150);
    if (await tip()) bad.push(`${kind} ${name}: the tooltip stays after leaving`);
  }
  for (const [name] of logos) {
    await p.evaluate(n => document.querySelector(`[data-about] [data-race-row="${CSS.escape(n)}"]`).focus(), name); await sleep(100);
    if (!(await tip()).includes(name)) bad.push(`focused logo ${name}: tooltip "${await tip()}"`);
  }
  await p.close();
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : `${targets.length} lines and ${logos.length} logos each name their LLM; nothing moved` };
}));
// Opens a card from the overview the way a visitor does (a click on its tile), and waits for the glide.
const median = a => { if (!a.length) return 0; const b = [...a].sort((x, y) => x - y); return Math.round(b[b.length >> 1]); };
const openTile = async (p, tile) => { await goto(p, 'stats'); await sleep(900); await clickCenter(p, tile); await sleep(1300); await p.mouse.move(p.viewport().width / 2, p.viewport().height / 2); };
// Owner, 2026-11-12: "make the how it works, caveats, hours and what's next a scroll carousel. Or like the Apple Watch dial
// ... how it works is first and the rows below it can still be seen but it's blurry ... then you scroll down like a wheel";
// "if I put my cursor closer to the dial then scrolling up or down or just clicking should bring it up and down. Then if
// cursor elsewhere then scroll normally". The four topics on a dial: one row sharp in front, the others blurred behind.
// Each dial row as painted: its index, whether it is the focused one, its words' opacity and blur (the row's and its body's
// together), its label's (the row's alone), scale, and its box against the dial's.
const dialRows = p => p.evaluate(() => {
  const dial = document.querySelector('[data-dial]');
  if (!dial) return null;
  const b = dial.getBoundingClientRect();
  const blurOf = s => +(s.filter.match(/blur\(([\d.]+)px\)/)?.[1] ?? 0);
  return [...dial.querySelectorAll('[data-dial-row]')].map((e, i) => {
    const s = getComputedStyle(e), r = e.getBoundingClientRect(), m = new DOMMatrix(s.transform === 'none' ? undefined : s.transform);
    const body = e.querySelector('[data-dial-body]'), own = body ? getComputedStyle(body) : { filter: 'none', opacity: 1 };
    return {
      i, title: e.dataset.dialRow, current: e.getAttribute('aria-current') === 'true', opacity: Math.round(+s.opacity * +own.opacity * 1000) / 1000,
      blur: blurOf(s) + blurOf(own), labelOpacity: +s.opacity, labelBlur: blurOf(s), scale: Math.round(Math.hypot(m.a, m.b) * 1000) / 1000,
      inside: r.top >= b.top - 1 && r.bottom <= b.bottom + 1 && r.left >= b.left - 1 && r.right <= b.right + 1,
    };
  });
});
const dialAt = async p => (await dialRows(p))?.findIndex(r => r.current) ?? -1;
// The dial's own box and a point on its focused row (the pointer "on the dial").
const dialPoint = p => p.evaluate(() => { const e = document.querySelector('[data-dial] [aria-current="true"]') ?? document.querySelector('[data-dial]'); const r = e.getBoundingClientRect(); return [r.left + r.width / 2, Math.max(r.top, 0) + Math.min(r.height, innerHeight - r.top) / 2]; });
// The blue pixels painted in boxes of the window (a focus ring), counted on one screenshot of the window drawn on a canvas.
const bluePixels = async (p, boxes) => {
  const png = await p.screenshot({ encoding: 'base64' });
  return p.evaluate(async (src, boxes) => {
    const img = new Image(); img.src = `data:image/png;base64,${src}`; await img.decode();
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
    const g = c.getContext('2d'); g.drawImage(img, 0, 0);
    const k0 = img.width / innerWidth;
    return boxes.map(b => {
      const d = g.getImageData(Math.round(b.x * k0), Math.round(b.y * k0), Math.max(1, Math.round(b.width * k0)), Math.max(1, Math.round(b.height * k0))).data; let n = 0;
      for (let k = 0; k < d.length; k += 4) if (d[k + 2] > 180 && d[k] < 120 && d[k + 2] - d[k] > 80) n++;
      return n;
    });
  }, png, boxes);
};
// The page's /about, or the home page paged to About.
const dialPage = async (w, h, path, opts = {}) => {
  if (path === '/') return pageAt(w, h, 'about');
  const p = await newPage();
  if (opts.touch) await p.emulate({ viewport: { width: w, height: h, isMobile: true, hasTouch: true, deviceScaleFactor: 1 }, userAgent: (await browser.userAgent()) });
  else await p.setViewport({ width: w, height: h });
  if (opts.reduce) await p.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await p.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await aboutReady(p); await sleep(1500);
  return p;
};
group(() => check('about-dial', 'About\'s four topics are a dial at 1440x900, 1728x1117 and 390x844 (home page About screen and /about): it opens on How it works; exactly one row is sharp (no blur, opacity 1, unscaled) and fully inside the dial\'s box; the others are scaled down, their words faded (opacity 0.5 or less) and softly blurred (more than 0, at most 1.5px, still readable), their label unblurred at opacity 0.45 or more; a focus ring is painted round it when it has keyboard focus', async () => {
  const bad = [], seen = [];
  for (const [w, h] of [[1440, 900], [1728, 1117], [390, 844]]) for (const path of ['/', '/about']) {
    const at = `${w}x${h} ${path}`;
    const p = await dialPage(w, h, path);
    await p.evaluate(() => document.querySelector('[data-dial]')?.scrollIntoView({ block: 'nearest', behavior: 'instant' })); await sleep(600);
    const rows = await dialRows(p);
    if (!rows) { bad.push(`${at}: no dial`); await p.close(); continue; }
    const sharp = rows.filter(r => r.blur === 0 && r.opacity === 1 && r.scale === 1);
    if (sharp.length !== 1 || !sharp[0].current) bad.push(`${at}: sharp rows ${sharp.map(r => r.title).join(', ') || 'none'}`);
    if (rows[0].current !== true) bad.push(`${at}: opens on ${rows.find(r => r.current)?.title ?? 'nothing'}`);
    if (sharp[0] && !sharp[0].inside) bad.push(`${at}: the focused row is cut by the dial's box`);
    // Owner, 2026-11-13: "the text is a bit too blurry. at least make the left column words a bit less blurry": the words
    // behind softly blurred (1.5px at most), the labels never, faded only.
    const soft = rows.filter(r => !r.current && !(r.blur > 0 && r.blur <= 1.5 && r.opacity <= 0.5 && r.scale < 1 && r.labelBlur === 0 && r.labelOpacity >= 0.45));
    if (soft.length) bad.push(`${at}: not softly behind: ${soft.map(r => `${r.title} blur ${r.blur} opacity ${r.opacity} label blur ${r.labelBlur} opacity ${r.labelOpacity} scale ${r.scale}`).join(', ')}`);
    // Keyboard focus (no pointer has touched this page, so a scripted focus shows as keyboard focus), then the ring's blue round its box.
    await p.focus('[data-dial]');
    const focused = await p.evaluate(() => document.activeElement?.matches('[data-dial]:focus-visible'));
    if (!focused) bad.push(`${at}: the dial takes no keyboard focus`);
    else {
      await sleep(700);
      const b = await p.evaluate(() => { const r = document.querySelector('[data-dial]').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
      // The ring's four sides: strips 10px either side of each edge (the ring sits 6px outside it, clear of the rows' text:
      // fix-polish), in the window.
      const strip = (x, y, cw, ch) => ({ x: Math.max(0, x), y: Math.max(0, y), width: Math.max(1, Math.min(cw, w - Math.max(0, x))), height: Math.max(1, Math.min(ch, h - Math.max(0, y))) });
      const sides = [strip(b.x + 8, b.y - 10, b.w - 16, 20), strip(b.x + 8, b.y + b.h - 10, b.w - 16, 20), strip(b.x - 10, b.y + 8, 20, b.h - 16), strip(b.x + b.w - 10, b.y + 8, 20, b.h - 16)];
      const inWindow = s => s.y + s.height <= h && s.x + s.width <= w && s.y < h - 1;
      const counts = await bluePixels(p, sides.filter(inWindow));
      const n = sides.map(s => (inWindow(s) ? counts.shift() : -1));
      if (n.filter(v => v >= 0).some(v => v < 10)) bad.push(`${at}: focus ring blue pixels by side (top, bottom, left, right) ${n.join('/')}`);
      seen.push(`${at}: ring ${n.join('/')}`);
    }
    seen.push(`${at}: ${rows.map(r => `${r.title}${r.current ? '*' : ''} ${r.blur}px ${r.opacity}`).join(', ')}`);
    await p.close();
  }
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : seen.join(' | ') };
}));
// One gesture at the pointer, then the page at rest (still for 450 ms on a screen edge, 5 s at most): its screen and scrollY.
const DIAL_GESTURES = Object.fromEntries(['wheel notch', 'trackpad swipe', 'phased gesture'].map(k => [k, GESTURES[k]]));
const dialStep = async (p, kind, dir, x, y) => {
  await p.evaluate(() => { const m = (window.__dm = { y: scrollY, last: performance.now(), done: false }); const f = () => { if (scrollY !== m.y) { m.y = scrollY; m.last = performance.now(); } if (!m.done) requestAnimationFrame(f); }; requestAnimationFrame(f); });
  await DIAL_GESTURES[kind](p, dir, Math.round(x), Math.round(y));
  await sleep(600);
  await atRest(p, '__dm');
  return p.evaluate(() => { __dm.done = true; const hit = [...document.querySelectorAll('[data-screen]')].find(e => Math.abs(e.getBoundingClientRect().top) < 2); return { id: hit ? (hit.id || 'table') : null, y: Math.round(scrollY) }; });
};
late(() => check('about-dial-wheel', 'With the pointer on About\'s dial (1440x900), one wheel gesture (notch, trackpad swipe, phased) turns it exactly one row and the page stays (scrollY unchanged): down to What’s next, where down stays on About; up back to How it works, where up pages to the overview. With the pointer in the side margin the page pages and the dial does not turn', async () => {
  const bad = [], seen = [];
  const p = await pageAt(1440, 900, 'about');
  for (const kind of Object.keys(DIAL_GESTURES)) {
    await goto(p, 'about'); await sleep(900);
    const [x, y] = await dialPoint(p);
    await p.mouse.move(x, y);
    const got = [];
    let at = await dialAt(p);
    if (at !== 0) { bad.push(`${kind}: starts on row ${at}`); continue; }
    for (const [dir, want] of [[1, 1], [1, 2], [1, 3], [1, 'about'], [-1, 2], [-1, 1], [-1, 0], [-1, 'stats']]) {
      const y0 = Math.round(await p.evaluate(() => scrollY));
      const res = await dialStep(p, kind, dir, x, y);
      at = await dialAt(p);
      got.push(`${dir > 0 ? '↓' : '↑'}${typeof want === 'number' ? at : res.id}`);
      if (typeof want === 'number') {
        if (at !== want || res.y !== y0) { bad.push(`${kind}: ${dir > 0 ? '↓' : '↑'} turned to row ${at} (want ${want}), scrollY ${y0} → ${res.y}`); break; }
      } else if (res.id !== want || at !== (dir > 0 ? 3 : 0)) { bad.push(`${kind}: ${dir > 0 ? '↓' : '↑'} past the end → ${res.id ?? `mid-way (y ${res.y})`}, dial on row ${at}`); break; }
      await sleep(900);
    }
    seen.push(`${kind}: ${got.join(' ')}`);
  }
  // Pointer in the side margin of About: the page has the wheel (up pages to the overview), the dial stays.
  for (const kind of Object.keys(DIAL_GESTURES)) {
    await goto(p, 'about'); await sleep(900);
    await p.mouse.move(20, 450);
    const r = await dialStep(p, kind, -1, 20, 450), at = await dialAt(p);
    seen.push(`margin ${kind} ↑: ${r.id}, row ${at}`);
    if (r.id !== 'stats' || at !== 0) bad.push(`margin ${kind} ↑ → ${r.id ?? `mid-way (y ${r.y})`}, dial on row ${at}`);
    await sleep(900);
  }
  await p.close();
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : seen.join(' | ') };
}));
group(() => check('about-dial-click-keys', 'On About\'s dial (/about, 1440x900): a click on a blurred row brings it forward and does nothing else (no dialog, no navigation); a click on "Read the system prompt" in the focused row opens it; ArrowDown and ArrowUp on the focused dial turn it; Tab into a blurred row\'s control brings that row forward', async () => {
  const bad = [], seen = [];
  const p = await dialPage(1440, 900, '/about');
  const url = p.url();
  const opened = () => p.evaluate(() => !!document.querySelector('dialog[open]'));
  const read = () => p.evaluate(() => { const b = [...document.querySelectorAll('[data-dial] button')].find(e => /^Read the system prompt/.test(e.textContent.trim())); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, row: [...document.querySelectorAll('[data-dial-row]')].indexOf(b.closest('[data-dial-row]')) }; });
  // ArrowDown then ArrowUp with focus on the dial.
  await p.focus('[data-dial]');
  await p.keyboard.press('ArrowDown'); await sleep(600);
  const down = await dialAt(p);
  await p.keyboard.press('ArrowUp'); await sleep(600);
  const up = await dialAt(p);
  seen.push(`↓ row ${down}, ↑ row ${up}`);
  if (down !== 1 || up !== 0) bad.push(`ArrowDown → row ${down}, ArrowUp → row ${up}`);
  // A click on the next row (blurred): it comes forward, nothing else.
  const pt = await p.evaluate(() => { const e = document.querySelectorAll('[data-dial-row]')[1], d = document.querySelector('[data-dial]').getBoundingClientRect(), r = e.getBoundingClientRect(); return [r.left + 160, Math.min(r.top + 30, d.bottom - 10)]; });
  await p.mouse.click(pt[0], pt[1]); await sleep(600);
  const clicked = await dialAt(p);
  seen.push(`click on row 1 → row ${clicked}`);
  if (clicked !== 1) bad.push(`a click on the blurred row 1 → row ${clicked}`);
  // The prompt button now sits in a blurred row: a click on it only brings its row back, opening nothing.
  const btn = await read();
  if (!btn) bad.push('no "Read the system prompt" button in the dial');
  else {
    await p.mouse.click(btn.x, btn.y); await sleep(600);
    const a = await dialAt(p), o = await opened();
    seen.push(`click on the blurred prompt button → row ${a}, dialog ${o}`);
    if (a !== btn.row || o) bad.push(`a click on the blurred row's prompt button → row ${a}, dialog ${o ? 'opened' : 'closed'}`);
    if (o) { await p.keyboard.press('Escape'); await sleep(300); }
    const b2 = await read();
    await p.mouse.click(b2.x, b2.y); await sleep(600);
    const o2 = await opened();
    seen.push(`click on it in the focused row → dialog ${o2}`);
    if (!o2) bad.push('a click on "Read the system prompt" in the focused row opens nothing');
    await p.keyboard.press('Escape'); await sleep(400);
  }
  if (p.url() !== url) bad.push(`the page navigated to ${p.url()}`);
  // Tab from the dial into the rows: the first stop in a row behind brings that row forward.
  await p.focus('[data-dial]');
  let moved = null;
  for (let k = 0; k < 20 && !moved; k++) {
    await p.keyboard.press('Tab'); await sleep(50);
    const r = await p.evaluate(() => { const e = document.activeElement?.closest('[data-dial-row]'); return e ? [...document.querySelectorAll('[data-dial-row]')].indexOf(e) : -1; });
    if (r < 0) break;
    if (r !== 0) moved = r;
  }
  await sleep(600);
  const tabbed = await dialAt(p);
  seen.push(`Tab into row ${moved} → row ${tabbed}`);
  if (moved === null || tabbed !== moved) bad.push(`Tab into row ${moved} left the dial on row ${tabbed}`);
  await p.close();
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : seen.join('; ') };
}));
// Owner, 2026-11-13: "when i click read system prompt read user prompt nothing should be moving in the background." With a
// prompt open (home page About screen and /about, 1440x900): wheel on the backdrop, on the dialog's header and past both
// ends of its text, and the page's keys, move nothing behind it (the page's scroll, About's own, the dial, every box in the
// window outside the dialog), every CSS animation behind it is paused, and on close all is where it was.
group(() => check('about-prompt-holds', 'With a prompt dialog open on About (home page About screen and /about, 1440x900), wheel on the backdrop, the dialog\'s header and past both ends of its text, and PageDown, ArrowDown, End and PageUp, move nothing behind it (page scroll, About\'s scroll, the dial, every box in the window outside the dialog) and its CSS animations are paused; closing it leaves all where it was', async () => {
  const bad = [], seen = [];
  for (const path of ['/', '/about']) {
    const p = await dialPage(1440, 900, path);
    await p.waitForFunction(() => document.querySelector('[data-about] figure [data-race-hit]'), { timeout: 60000, polling: 250 }).catch(() => {});
    await sleep(2200); // the race's reveal and the logos' fade
    // The page's scroll, About's own, the dial's row, and every visible box outside an open dialog.
    const state = () => p.evaluate(() => {
      const panel = document.querySelector('section[aria-label=About] .panel-scroll');
      const boxes = [...document.querySelectorAll('body *')].filter(e => !e.closest('dialog[open]')).map(e => e.getBoundingClientRect()).filter(r => r.width > 0 && r.bottom > 0 && r.top < innerHeight).map(r => [r.x, r.y, r.width, r.height].map(Math.round).join(','));
      return { y: Math.round(scrollY), panel: Math.round(panel?.scrollTop ?? 0), at: [...document.querySelectorAll('[data-dial-row]')].findIndex(e => e.getAttribute('aria-current') === 'true'), boxes };
    });
    const before = await state();
    const btn = await p.evaluate(() => { const b = [...document.querySelectorAll('[data-dial] button')].find(e => /^Read the system prompt/.test(e.textContent.trim())); const r = b?.getBoundingClientRect(); return r && [r.left + r.width / 2, r.top + r.height / 2]; });
    if (!btn) { bad.push(`${path}: no "Read the system prompt" button`); await p.close(); continue; }
    await p.mouse.click(btn[0], btn[1]); await sleep(600);
    const open = await p.evaluate(() => !!document.querySelector('dialog[open]') && document.documentElement.hasAttribute('data-hold'));
    if (!open) { bad.push(`${path}: the dialog did not open with <html data-hold>`); await p.close(); continue; }
    const held = await state();
    // Where to wheel: the backdrop (the side margin), the dialog's header, and its text (to its bottom and past, then back).
    const spots = await p.evaluate(() => { const d = document.querySelector('dialog[open]').getBoundingClientRect(), t = document.querySelector('dialog[open] .overflow-y-auto').getBoundingClientRect(); return { head: [d.left + 40, d.top + 20], text: [t.left + t.width / 2, t.top + t.height / 2] }; });
    for (const [x, y, dir, n] of [[20, 450, 1, 3], [20, 450, -1, 3], [...spots.head, 1, 3], [...spots.text, 1, 12], [...spots.text, -1, 12], [...spots.head, -1, 3]]) {
      await p.mouse.move(x, y);
      for (let k = 0; k < n; k++) { await p.mouse.wheel({ deltaY: 400 * dir }); await sleep(40); }
      await sleep(300);
    }
    for (const key of ['PageDown', 'ArrowDown', 'End', 'PageUp']) { await p.keyboard.press(key); await sleep(200); }
    await sleep(500);
    const after = await state();
    const moved = after.boxes.filter(b => !held.boxes.includes(b)).length + held.boxes.filter(b => !after.boxes.includes(b)).length;
    const running = await p.evaluate(() => document.getAnimations().filter(a => a instanceof CSSAnimation && a.playState === 'running' && !a.effect?.target?.closest?.('dialog')).map(a => `${a.animationName} on ${a.effect.target.className || a.effect.target.tagName}`.slice(0, 60)));
    if (after.y !== held.y || after.panel !== held.panel || after.at !== held.at || moved) bad.push(`${path}: open, the page moved (scrollY ${held.y} → ${after.y}, About ${held.panel} → ${after.panel}, dial row ${held.at} → ${after.at}, ${moved} boxes changed)`);
    if (running.length) bad.push(`${path}: CSS animations still running behind the dialog: ${running.slice(0, 4).join(', ')}`);
    await p.keyboard.press('Escape'); await sleep(500);
    const closed = await state(), hold = await p.evaluate(() => document.documentElement.hasAttribute('data-hold') || !!document.querySelector('dialog[open]'));
    if (hold || closed.y !== before.y || closed.panel !== before.panel || closed.at !== before.at) bad.push(`${path}: closed, ${hold ? 'still held or open; ' : ''}scrollY ${before.y} → ${closed.y}, About ${before.panel} → ${closed.panel}, dial row ${before.at} → ${closed.at}`);
    seen.push(`${path}: scrollY ${held.y}, dial row ${held.at}, ${held.boxes.length} boxes held, ${running.length} animations running`);
    await p.close();
  }
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : seen.join(' | ') };
}));
// Owner, 2026-11-14, on "Read the user prompt": "ideally we don't have to scroll down to see the reply, right? Or the callout
// message in the reply." The reply's code block (its callout) shows whole in the dialog as it opens, with no scroll.
group(() => check('about-prompt-reply-shows', 'On /about at 1440x900, 1512x982 and 1728x1117, "Read the user prompt" opens a dialog that shows the user prompt and the reply\'s code block whole without a scroll: with its text scrolled to the top, both blocks\' bottoms are inside the dialog\'s visible area and the window', async () => {
  const bad = [], seen = [];
  for (const [w, h] of [[1440, 900], [1512, 982], [1728, 1117]]) {
    const p = await dialPage(w, h, '/about'), at = `${w}x${h}`;
    const clicked = await p.evaluate(() => { const b = [...document.querySelectorAll('[data-about] button')].find(b => b.textContent.trim().startsWith('Read the user prompt') && b.getBoundingClientRect().width > 0); b?.click(); return !!b; });
    await sleep(600);
    const r = clicked && await p.evaluate(() => {
      const d = document.querySelector('dialog[open]'), body = d?.querySelector('.overflow-y-auto');
      if (!body) return null;
      body.scrollTop = 0;
      const pres = [...body.querySelectorAll('pre')], v = body.getBoundingClientRect();
      return { n: pres.length, bottoms: pres.map(e => Math.round(e.getBoundingClientRect().bottom)), view: Math.round(Math.min(v.bottom, d.getBoundingClientRect().bottom, innerHeight)), scrolls: body.scrollHeight > body.clientHeight + 1 };
    });
    if (!r) { bad.push(`${at}: the user prompt dialog did not open`); await p.close(); continue; }
    seen.push(`${at}: prompt and reply end at ${r.bottoms.join(' and ')}, view ends at ${r.view}${r.scrolls ? ', scrolls' : ''}`);
    if (r.n !== 2) bad.push(`${at}: ${r.n} code blocks in the dialog, not the prompt and the reply`);
    else if (r.bottoms.some(b => b > r.view + 1)) bad.push(`${at}: prompt ends at ${r.bottoms[0]}, reply at ${r.bottoms[1]}, past the dialog's visible area (${r.view})`);
    await p.close();
  }
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : seen.join(' | ') };
}));
group(() => check('about-dial-touch-motion', 'At 390x844 with touch, one vertical swipe on About\'s dial turns it exactly one row (swipe up: the next) and the page stays; past How it works the page scrolls instead. Under reduced motion a turn shows the new row in focus at once, with no transition', async () => {
  const bad = [], seen = [];
  const p = await dialPage(390, 844, '/about', { touch: true });
  const cdp = await p.target().createCDPSession();
  await p.evaluate(() => document.querySelector('[data-dial]').scrollIntoView({ block: 'center', behavior: 'instant' })); await sleep(500);
  // A finger's swipe on the dial (up: dir 1): touch start, 160px of moves 16 ms apart, release.
  const swipe = async dir => {
    const [x, y] = await dialPoint(p), at = dy => [{ x: Math.round(x), y: Math.round(y + dy) }];
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(0) });
    for (let k = 1; k <= 10; k++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(-16 * k * dir) }); await sleep(16); }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await sleep(800);
  };
  const got = [];
  // Past How it works (a swipe down there): not the dial's, the page scrolls up.
  {
    const y0 = await p.evaluate(() => scrollY);
    await swipe(-1);
    const at = await dialAt(p), y1 = await p.evaluate(() => scrollY);
    got.push(`down at the top: row ${at}, scrolled ${Math.round(y1 - y0)}`);
    if (at !== 0 || y0 - y1 < 8) bad.push(`a swipe down on How it works: row ${at}, the page scrolled ${Math.round(y1 - y0)}px`);
    await p.evaluate(() => document.querySelector('[data-dial]').scrollIntoView({ block: 'center', behavior: 'instant' })); await sleep(500);
  }
  for (const want of [1, 2, 3]) {
    const y0 = await p.evaluate(() => scrollY);
    await swipe(1);
    const at = await dialAt(p), y1 = await p.evaluate(() => scrollY);
    got.push(`row ${at}${y1 !== y0 ? ` (scrolled ${Math.round(y1 - y0)})` : ''}`);
    if (at !== want || Math.abs(y1 - y0) > 1) { bad.push(`swipe ${want}: row ${at} (want ${want}), scrollY ${Math.round(y0)} → ${Math.round(y1)}`); break; }
  }
  seen.push(`swipes: ${got.join(', ')}`);
  await p.close();
  // Reduced motion: the frame after ArrowDown already shows Caveats sharp and How it works behind, nothing animating.
  const q = await dialPage(1440, 900, '/about', { reduce: true });
  await q.focus('[data-dial]');
  const frame = await q.evaluate(() => new Promise(res => {
    document.querySelector('[data-dial]').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const rows = [...document.querySelectorAll('[data-dial-row]')];
      // A row's words: the row's opacity times its body's, and the body's blur (the row itself is never blurred).
      const words = e => { const b = e.querySelector('[data-dial-body]') ?? e; return { o: +getComputedStyle(e).opacity * (b === e ? 1 : +getComputedStyle(b).opacity), f: getComputedStyle(b).filter }; };
      res({ at: rows.findIndex(e => e.getAttribute('aria-current') === 'true'), o: words(rows[1]).o, f: words(rows[1]).f, back: words(rows[0]).o, anims: document.querySelector('[data-dial]').getAnimations({ subtree: true }).length });
    }));
  }));
  seen.push(`reduced motion, next frame: row ${frame.at}, opacity ${frame.o}, filter ${frame.f}, behind ${frame.back}, ${frame.anims} animations`);
  if (frame.at !== 1 || frame.o !== 1 || frame.f !== 'none' || frame.back > 0.5 || frame.anims) bad.push(`reduced motion: the frame after ArrowDown shows row ${frame.at} at opacity ${frame.o} (${frame.f}), the row behind at ${frame.back}, ${frame.anims} animations running`);
  await q.close();
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : seen.join('; ') };
}));
// Every line of the API usage card fits on one line (owner's rule: UI text fits one line); the mock provider's test-mode
// line wrapped "called" onto a second line at 1440x900.
// Owner, 2026-11-15: "For the mobile view, we don't actually need to show the API usage, just the profits and losses."
group(() => check('usage-card-one-line', 'At 1440x900 and 1728x1117 every text line in the API usage card sits on one line; at 390x844 there is no API usage card and Profits & Losses shows every seat\'s row (2 at least) unclipped and unscrolled', async () => {
  const bad = [], seen = [];
  {
    const p = await newPage(); await p.setViewport({ width: 390, height: 844 });
    await p.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await p.waitForFunction(() => document.querySelectorAll('#table ol li').length >= 2, { timeout: 60000, polling: 250 }).catch(() => {});
    await sleep(2500);
    const r = await p.evaluate(() => {
      const vis = e => { const b = e.getBoundingClientRect(); return b.width > 0 && b.height > 0; };
      const usage = [...document.querySelectorAll('#table a[href*="github.com/sponsors"]')].some(vis) || [...document.querySelectorAll('#table h2, #table h3, #table span')].some(e => /^API usage/i.test(e.textContent.trim()) && vis(e));
      const head = [...document.querySelectorAll('#table h2')].find(e => /Profits/.test(e.textContent) && vis(e));
      // Profits & Losses shows every seat's row unclipped and unscrolled (as donate-apparent checked here with the usage card).
      const list = head?.closest('.rounded')?.querySelector('ol'), scroller = list?.parentElement, pb = scroller?.getBoundingClientRect();
      const rows = list ? [...list.children] : [];
      const cut = rows.filter(li => { const q = li.getBoundingClientRect(); return q.top < pb.top - 1 || q.bottom > pb.bottom + 1; }).length;
      return { usage, pnl: !!head, rows: rows.length, cut, scrolls: scroller ? scroller.scrollHeight > scroller.clientHeight + 1 : true };
    });
    if (r.usage) bad.push('390x844: the API usage card is shown');
    if (!r.pnl) bad.push('390x844: no Profits & Losses');
    if (r.rows < 2 || r.cut || r.scrolls) bad.push(`390x844: Profits & Losses ${r.rows} rows, ${r.cut} cut${r.scrolls ? ', scrolls' : ''}`);
    seen.push(`390x844: ${r.usage ? 'usage card' : 'no usage card'}, ${r.pnl ? 'P&L shown' : 'no P&L'}, ${r.rows} rows, ${r.cut} cut${r.scrolls ? ', scrolls' : ''}`);
    await p.close();
  }
  for (const [w, h] of [[1440, 900], [1728, 1117]]) {
    const p = await newPage(); await p.setViewport({ width: w, height: h });
    await p.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await p.waitForFunction(() => [...document.querySelectorAll('#table a[href*="github.com/sponsors"]')].some(e => e.getBoundingClientRect().width > 0 && e.closest('.rounded')?.textContent.includes('/')), { timeout: 60000, polling: 250 }).catch(() => {});
    await sleep(1500);
    const r = await p.evaluate(() => {
      const a = [...document.querySelectorAll('#table a[href*="github.com/sponsors"]')].find(e => e.getBoundingClientRect().width > 0);
      if (!a) return null;
      const lines = [...a.closest('.rounded').querySelectorAll('*')].filter(e => [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()));
      // Lines are counted from the element's own text, not its child elements: an icon beside the words (the
      // Sponsor pill's 11px heart) has a box of its own whose top is not the text's, and is not a second line.
      return lines.map(e => {
        const rects = [...e.childNodes].filter(n => n.nodeType === 3 && n.textContent.trim()).flatMap(n => { const rg = document.createRange(); rg.selectNodeContents(n); return [...rg.getClientRects()]; });
        return { text: e.textContent.trim(), n: new Set(rects.filter(q => q.width > 0).map(q => Math.round(q.top))).size };
      });
    });
    const at = `${w}x${h}`;
    if (!r) { bad.push(`${at}: no usage card`); await p.close(); continue; }
    const wrapped = r.filter(l => l.n > 1);
    seen.push(`${at}: ${r.length} lines`);
    for (const l of wrapped) bad.push(`${at}: "${l.text}" on ${l.n} lines`);
    await p.close();
  }
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : seen.join(' | ') };
}));
// The watching count's first answer already counts the page asking: the usage poll starts once the page's own stream
// is open, as the hub counts a stream only when its request arrives (a fetch at mount read "0 watching" for 30 s).
group(() => check('watching-counts-me', 'A fresh table page\'s status label, when it first reads "· N watching", has N of at least 1, since the page itself is watching', async () => {
  const p = await newPage(); await p.setViewport({ width: 1440, height: 900 });
  await p.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 });
  const first = await p.waitForFunction(() => {
    const m = [...document.querySelectorAll('span')].map(e => e.textContent.match(/· ([\d,]+) watching/)).find(Boolean);
    return m ? m[1] : false;
  }, { timeout: 20000, polling: 50 }).then(h => h.jsonValue()).catch(() => null);
  await p.close();
  const n = first === null ? null : +first.replace(/,/g, '');
  return { pass: n !== null && n >= 1, detail: n === null ? 'no "· N watching" within 20 s' : `first read "· ${first} watching"` };
}));
// Owner, 2026-11-12: "the donation part is not like... apparent". The ask sits on the table screen, in the API usage card
// beside the calls it pays for: a filled "Sponsor on GitHub" link, its sentence on one line, and Profits & Losses above
// still shows every seat.
// Phones show no API usage card (owner, 2026-11-15; usage-card-one-line checks that): the ask is checked on the desktop sizes, About's donate button carries it on a phone.
group(() => check('donate-apparent', 'On the table screen at 1440x900 and 1728x1117, the API usage card has, at its bottom below everything else in it and inside it, a filled "Sponsor on GitHub" link to GitHub Sponsors (new tab), the card\'s only filled control, inside the window; Profits & Losses shows every seat\'s row unclipped and unscrolled', async () => {
  const bad = [], seen = [];
  for (const [w, h] of [[1440, 900], [1728, 1117]]) {
    const p = await newPage(); await p.setViewport({ width: w, height: h });
    await p.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await p.waitForFunction(() => document.querySelectorAll('#table ol li').length >= 2 && document.querySelector('#table a[href*="sponsors"]'), { timeout: 60000, polling: 250 }).catch(() => {});
    await sleep(2500);
    const r = await p.evaluate(() => {
      const a = [...document.querySelectorAll('#table a[href*="github.com/sponsors"]')].find(e => e.getBoundingClientRect().width > 0);
      if (!a) return null;
      const card = a.closest('.rounded'), cb = card.getBoundingClientRect(), ab = a.getBoundingClientRect();
      // Owner, 2026-11-14: the paid-call sentence is gone; the link sits at the card's bottom, below every other line in
      // it, still inside the card (on a line of its own, whole).
      const others = [...card.querySelectorAll('span, p, div')].filter(e => !a.contains(e) && !e.contains(a) && e.children.length === 0 && e.textContent.trim());
      const lowest = Math.max(...others.map(e => e.getBoundingClientRect().bottom));
      const below = ab.top >= lowest - 1 && ab.bottom <= cb.bottom - 1 && ab.right <= cb.right - 1 && a.scrollWidth <= a.clientWidth + 1;
      const sentence = /paid model call/.test(card.textContent);
      const filled = [...card.querySelectorAll('a, button')].filter(e => { const c = getComputedStyle(e).backgroundColor; return c !== 'rgba(0, 0, 0, 0)' && c !== 'transparent'; });
      const pnl = [...document.querySelectorAll('#table h2')].find(e => /Profits/.test(e.textContent))?.closest('.rounded');
      const list = pnl?.querySelector('ol'), scroller = list?.parentElement, pb = scroller?.getBoundingClientRect();
      const rows = list ? [...list.children] : [];
      const cut = rows.filter(li => { const q = li.getBoundingClientRect(); return q.top < pb.top - 1 || q.bottom > pb.bottom + 1; }).length;
      return {
        text: a.textContent.trim(), bg: getComputedStyle(a).backgroundColor, target: a.target, sentence, below, filled: filled.length,
        inWindow: ab.top >= 0 && ab.bottom <= innerHeight + 1 && ab.left >= 0 && ab.right <= innerWidth, rows: rows.length, cut,
        scrolls: scroller ? scroller.scrollHeight > scroller.clientHeight + 1 : true, cardH: Math.round(cb.height),
      };
    });
    const at = `${w}x${h}`;
    if (!r) { bad.push(`${at}: no GitHub Sponsors link on the table screen`); await p.close(); continue; }
    seen.push(`${at}: "${r.text}" ${r.bg}, card ${r.cardH}px, P&L ${r.rows} rows, ${r.cut} cut${r.scrolls ? ', scrolls' : ''}`);
    if (r.text !== 'Sponsor on GitHub' || r.bg !== 'rgb(31, 111, 196)' || r.target !== '_blank') bad.push(`${at}: the link is "${r.text}" on ${r.bg}, target ${r.target || 'self'}`);
    if (r.sentence) bad.push(`${at}: the card still says it is a paid model call`);
    if (!r.below) bad.push(`${at}: the Sponsor link is not at the card's bottom, below its other lines, inside it`);
    if (r.filled !== 1) bad.push(`${at}: ${r.filled} filled controls in the card`);
    if (w > 390 && !r.inWindow) bad.push(`${at}: the Sponsor link is outside the window`);
    if (r.rows < 2 || r.cut || r.scrolls) bad.push(`${at}: Profits & Losses ${r.rows} rows, ${r.cut} cut${r.scrolls ? ', scrolls' : ''}`);
    await p.close();
  }
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : seen.join(' | ') };
}));
lateAlone(() => check('scroll-consistency', 'Every wheel gesture (trackpad, gentle, notch, phased) and key (PageDown/Up, arrows, Space) moves exactly one screen, both ways, landing on a screen edge, at 1440x900 and 1728x1117: overview ↔ About, and Trends ↔ Profiles ↔ Matchups once a tile opened them; down and up move at the same speed and fade the card underneath alike; a gesture\'s ambiguous first wheel event is claimed', async () => {
  const bad = [], seen = [];
  const KEYS = new Set(['PageDown', 'ArrowDown', 'Space']);
  // [from, direction, to]: the main scroll's stats leg, then the cards' loop (entered by a click on Trends's tile).
  const MAIN = [['stats', 1, 'about'], ['about', -1, 'stats']];
  const LOOP = [['race', 1, 'stats-table'], ['stats-table', 1, 'pairwise'], ['pairwise', -1, 'stats-table'], ['stats-table', -1, 'race']];
  // The two sizes run one after the other: side by side, two windows animating scrolls at once slowed one direction's frames.
  const runs = [];
  for (const [w, h] of [[1440, 900], [1728, 1117]]) runs.push(await (async () => {
    const bad = [], seen = [];
    const p = await pageAt(w, h);
    // Chrome lets a page cancel a wheel gesture only from its first event: the page must claim a start that is not
    // clearly sideways (no delta, diagonal jitter), and leave a clear sideways swipe (back/forward) to the browser.
    const claim = await p.evaluate(() => [[0, 0], [1, 0], [2, 1], [20, 3]].map(([dx, dy]) => {
      const e = new WheelEvent('wheel', { deltaX: dx, deltaY: dy, cancelable: true, bubbles: true });
      document.querySelector('#race-panel').dispatchEvent(e); return e.defaultPrevented;
    }));
    if (claim.slice(0, 3).some(c => !c) || claim[3]) bad.push(`${w}x${h}: gesture starts (0,0) (1,0) (2,1) claimed ${claim.slice(0, 3).join('/')}, sideways (20,3) claimed ${claim[3]}`);
    await p.mouse.move(w / 2, h / 2);
    const fades = { 1: [], [-1]: [] };
    for (const kind of Object.keys(GESTURES)) {
      const t = { 1: [], [-1]: [] }, wrong = [];
      for (const [legs, enter] of [[MAIN, () => goto(p, 'stats').then(() => sleep(900))], [LOOP, () => openTile(p, '#race-panel')]]) {
        await enter();
        for (const [from, dir, want] of legs) {
          const pair = dir > 0 ? `${from}>${want}` : `${want}>${from}`;
          const r = await step(p, kind, dir, KEYS.has(kind) ? UNDER[pair] : null);
          if (r.id !== want) { wrong.push(`${dir > 0 ? '↓' : '↑'} ${from} → ${r.id ?? `mid-way (y ${r.y})`}`); break; }
          t[dir].push(r.ms);
          if (UNDER[pair] && KEYS.has(kind) && r.fade !== null) fades[dir].push(r.fade);
          await sleep(350);
        }
      }
      // Medians: one stalled frame on a loaded machine must not read as a direction being slower.
      const down = median(t[1]), up = median(t[-1]);
      seen.push(`${w}x${h} ${kind}: ${wrong.length ? 'WRONG' : '6/6'} ↓${down}ms ↑${up}ms`);
      if (wrong.length) bad.push(`${w}x${h} ${kind}: ${wrong.join(', ')}`);
      // The same speed both ways: the scroll's own time, from its first frame to rest (input latency aside).
      else if (Math.abs(down - up) > Math.max(200, 0.4 * Math.max(down, up))) bad.push(`${w}x${h} ${kind}: down ${down}ms vs up ${up}ms`);
    }
    // The card underneath fades out going down and back in going up over the same time (keys: a fixed input).
    const fd = median(fades[1]), fu = median(fades[-1]);
    seen.push(`${w}x${h} fade under the incoming card ↓${fd}ms ↑${fu}ms`);
    if (!fades[1].length || !fades[-1].length || Math.abs(fd - fu) > Math.max(80, 0.4 * Math.max(fd, fu))) bad.push(`${w}x${h}: the card underneath fades ${fd}ms going down vs ${fu}ms going up`);
    await p.close();
    return { bad, seen };
  })());
  for (const r of runs) { bad.push(...r.bad); seen.push(...r.seen); }
  return { pass: !bad.length, detail: bad.length ? `${bad.slice(0, 8).join('; ')} || measured: ${seen.join(' | ')}` : seen.join(' | ') };
}));
late(() => check('main-scroll', 'The main scroll is table ↔ overview ↔ About, one gesture each (wheel or key); down on About stays on About', async () => {
  const bad = [], seen = [];
  const p = await pageAt(1440, 900);
  await p.mouse.move(30, 450); // the page's side margin: the table screen's own panels scroll inside themselves
  const PLAN = [['table', 1, 'stats'], ['stats', 1, 'about'], ['about', 1, 'about'], ['about', -1, 'stats'], ['stats', -1, 'table']];
  for (const kind of ['trackpad swipe', 'wheel notch', 'phased gesture', 'PageDown', 'Space']) {
    await p.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' })); await sleep(900);
    const got = [];
    for (const [from, dir, want] of PLAN) {
      const r = await step(p, kind, dir);
      got.push(r.id ?? `y${r.y}`);
      if (r.id !== want) { bad.push(`${kind}: ${dir > 0 ? '↓' : '↑'} ${from} → ${r.id ?? `mid-way (y ${r.y})`}`); break; }
      await sleep(350);
    }
    seen.push(`${kind}: ${got.join(' → ')}`);
  }
  await p.close();
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : seen.join(' | ') };
}));
late(() => check('matchups-wraps', 'The cards loop back to the overview: down on Matchups and up on Trends (wheel or key) go back to it with the Back to overview glide, and stay there', async () => {
  const bad = [], seen = [];
  const p = await pageAt(1440, 900);
  await p.mouse.move(720, 450);
  for (const [kind, dir] of [['trackpad swipe', 1], ['wheel notch', 1], ['phased gesture', 1], ['PageDown', 1], ['ArrowDown', 1], ['Space', 1], ['trackpad swipe', -1], ['wheel notch', -1], ['PageDown', -1], ['Space', -1]]) {
    // Down on Matchups, up on Trends: each card reached from its tile, as a visitor does.
    const [tile, sel] = dir > 0 ? ['#pairwise-panel', '#pairwise-panel'] : ['#race-panel', '#race-panel'];
    await openTile(p, tile);
    // The tile's box per frame (4 s: a loaded machine draws few frames): the glide back shows it between its card place and its tile place.
    await p.evaluate(sel => { const out = (window.__gl = []); const t0 = performance.now(); const f = () => { const b = document.querySelector(sel).getBoundingClientRect(); out.push([Math.round(b.left), Math.round(b.width), Math.round(b.height)]); if (performance.now() - t0 < 4000) requestAnimationFrame(f); }; requestAnimationFrame(f); }, sel);
    const r = await step(p, kind, dir);
    await sleep(900); // the gesture's tail must not page on from the overview
    const still = await p.evaluate(() => Math.abs(document.getElementById('stats').getBoundingClientRect().top) < 2);
    const frames = await p.evaluate(() => window.__gl);
    // A glide passes through in-between sizes (card to tile); a jump shows two.
    const sizes = new Set(frames.map(f => `${f[1]}x${f[2]}`)).size;
    const name = `${dir > 0 ? '↓ Matchups' : '↑ Trends'} ${kind}`;
    seen.push(`${name}: ${r.id ?? 'mid-way'}, ${sizes} tile sizes`);
    if (r.id !== 'stats' || !still) bad.push(`${name}: landed on ${r.id ?? `y ${r.y}`}${r.id === 'stats' && !still ? ', then moved on' : ''}`);
    else if (sizes < 4) bad.push(`${name}: no glide back (${sizes} tile sizes)`);
  }
  await p.close();
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : seen.join(', ') };
}));
group(() => check('no-stats-hash', 'The URL never names a screen (open/close every card, Escape, paging, the About link, an old #race link), while #model= still opens the drawer and Back closes it; tiles open from the keyboard; /about still works', async () => {
  const bad = [];
  const p = await pageAt(1440, 900);
  const hash = () => p.evaluate(() => location.hash);
  const note = async what => { const h = await hash(); if (h) bad.push(`${what}: ${h}`); };
  const links = await p.evaluate(() => [...document.querySelectorAll('a[href^="#"]:not([href^="#model="])')].map(a => a.getAttribute('href')));
  if (links.length) bad.push(`hash links ${[...new Set(links)].join(' ')}`);
  for (const [tile, card] of [['#race-panel', 'race'], ['#stats-panel', 'stats-table'], ['#pairwise-panel', 'pairwise']]) {
    await goto(p, 'stats'); await sleep(900);
    await clickCenter(p, tile); await sleep(1300); await note(`open ${card}`);
    await clickPrefix(p, 'Back to overview'); await sleep(1300); await note(`back from ${card}`);
    // Keyboard: the tile is a tab stop and Enter opens it.
    await p.focus(tile); await p.keyboard.press('Enter'); await sleep(1300);
    const on = await p.evaluate(id => Math.abs(document.getElementById(id).getBoundingClientRect().top) < 2, card);
    if (!on) bad.push(`Enter on ${tile} did not open ${card}`);
    await note(`Enter on ${card}`);
    await p.keyboard.press('Escape'); await sleep(1300); await note(`Escape from ${card}`);
  }
  for (const k of ['PageDown', 'PageDown', 'PageUp', 'PageUp']) { await p.keyboard.press(k); await sleep(900); }
  await note('paging');
  // The header's About link scrolls to the About screen, hash-free.
  await p.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' })); await sleep(600);
  await p.evaluate(() => [...document.querySelectorAll('a[href="/about"]')].find(a => a.getBoundingClientRect().width > 0)?.click()); await sleep(1500);
  const onAbout = await p.evaluate(() => ({ at: Math.abs(document.getElementById('about').getBoundingClientRect().top) < 2, path: location.pathname }));
  if (!onAbout.at || onAbout.path !== '/') bad.push(`About link: ${onAbout.path}, ${onAbout.at ? 'on' : 'not on'} the About screen`);
  await note('About link');
  // The model drawer keeps its hash: a model link opens it, Back closes it.
  await goto(p, 'stats'); await sleep(900);
  const opened = await p.evaluate(() => { const a = [...document.querySelectorAll('a[href^="#model="]')].find(e => e.getBoundingClientRect().width > 0); a?.click(); return !!a; });
  await sleep(1000);
  const d1 = await p.evaluate(() => ({ h: location.hash, open: !!document.querySelector('dialog[open]') }));
  await p.goBack(); await sleep(1000);
  const d2 = await p.evaluate(() => ({ h: location.hash, open: !!document.querySelector('dialog[open]') }));
  if (!opened || !d1.h.startsWith('#model=') || !d1.open) bad.push(`model link: ${opened ? `hash ${d1.h || 'empty'}, drawer ${d1.open ? 'open' : 'closed'}` : 'none found'}`);
  if (d2.h || d2.open) bad.push(`Back from the drawer: hash ${d2.h || 'empty'}, drawer ${d2.open ? 'still open' : 'closed'}`);
  await p.close();
  // An old link to a stats screen opens the page at its top, with the hash gone.
  const q = await newPage(); await q.setViewport({ width: 1440, height: 900 });
  await q.goto(`${BASE}/#race`, { waitUntil: 'domcontentloaded', timeout: 120000 }); await waitStats(q); await sleep(3000);
  const old = await q.evaluate(() => ({ y: Math.round(scrollY), h: location.hash }));
  await q.close();
  if (old.y > 2 || old.h) bad.push(`/#race: page at y ${old.y}, hash ${old.h || 'empty'}`);
  // /about stays its own page.
  const a = await newPage(); await a.setViewport({ width: 1440, height: 900 });
  const res = await a.goto(`${BASE}/about`, { waitUntil: 'domcontentloaded', timeout: 120000 }); await sleep(1500);
  const txt = await a.evaluate(() => document.body.innerText); await a.close();
  if (res.status() !== 200 || !/Open source on GitHub/.test(txt)) bad.push(`/about: ${res.status()}${/Open source on GitHub/.test(txt) ? '' : ', no About content'}`);
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : 'hash empty throughout; #model= opens and Back closes the drawer; the About link scrolls to About; /#race opens at the top; /about works' };
}));
main(() => check('matchups-no-definition', 'The opened Matchups card has no definition line (no "Each cell" / "took the most from")', async () => {
  const p = await sharedAt(1440, 900, 'pairwise');
  const r = await p.evaluate(() => { const c = document.querySelector('#pairwise-card'); return { t: c.innerText, p: c.querySelectorAll('p').length }; });
  const found = ['Each cell', 'took the most from'].filter(x => r.t.includes(x));
  return { pass: !found.length && !r.p, detail: found.length || r.p ? `found ${found.join(', ')} (${r.p} p)` : 'no definition line' };
}));

// --- Batch 2 (owner, 2026-11-08) ---
// "History" is "Trends" everywhere a visitor sees it: tile, card, sticky bar, Back links and labels.
group(() => check('trends-name', 'No visible "History" on the stats screens or the sticky bar (text or labels); the tile and the opened card are titled Trends', async () => {
  const bad = [];
  const p = await pageAt(1440, 900);
  const look = () => p.evaluate(() => {
    const vis = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight; };
    const text = [...document.querySelectorAll('body *')].filter(e => vis(e) && [...e.childNodes].some(n => n.nodeType === 3 && /History/.test(n.textContent))).map(e => e.textContent.trim().slice(0, 40));
    const labels = [...document.querySelectorAll('[aria-label], [title]')].filter(e => /History/.test(`${e.getAttribute('aria-label') ?? ''} ${e.getAttribute('title') ?? ''}`)).map(e => e.getAttribute('aria-label') ?? e.getAttribute('title'));
    return { text, labels, title: document.querySelector('#race-panel h2')?.textContent.trim() };
  });
  const a = await look();
  await clickCenter(p, '#race-panel'); await sleep(1500);
  const b = await look();
  for (const id of ['stats-table', 'pairwise']) { await goto(p, id); await sleep(1200); const c = await look(); bad.push(...c.text.map(t => `${id}: "${t}"`)); }
  await p.close();
  bad.push(...a.text.map(t => `overview: "${t}"`), ...b.text.map(t => `Trends card: "${t}"`), ...[...new Set([...a.labels, ...b.labels])].map(l => `label "${l}"`));
  if (a.title !== 'Trends' || b.title !== 'Trends') bad.push(`titles: tile "${a.title}", card "${b.title}"`);
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : 'Trends on the tile and the card; no History anywhere' };
}));
// The Leader line names its scope from the shared replay clock: "at hand N" while Trends replays, "all time"
// once it has finished or been skipped; every card says the same in the same frame.
group(() => check('leader-scope', 'The Leader says "at hand N" while the replay plays and "all time" after Skip, the same words on every card', async () => {
  const bad = [], seen = [];
  const p = await pageAt(1440, 900, 'race');
  const read = () => p.evaluate(() => [...document.querySelectorAll('span[data-scope]')].filter(e => /^Leader/.test(e.textContent) && e.getBoundingClientRect().width > 0).map(e => e.dataset.scope));
  const playing = () => p.evaluate(() => [...document.querySelectorAll('button')].some(e => e.textContent.trim() === 'Skip' && e.getBoundingClientRect().width > 0));
  if (!(await playing())) await clickText(p, 'Replay');
  await sleep(1500);
  for (const id of ['race', 'stats-table', 'pairwise']) {
    await goto(p, id); await sleep(700);
    const ls = await read();
    seen.push(`${id} playing: ${[...new Set(ls)].join(' / ')}`);
    if (!ls.length) bad.push(`${id}: no Leader`);
    else if (new Set(ls).size !== 1 || !/^at hand \d[\d,]*$/.test(ls[0])) bad.push(`${id} while playing: ${[...new Set(ls)].join(' / ')}`);
  }
  await goto(p, 'race'); await sleep(700);
  if (!(await clickText(p, 'Skip'))) bad.push('no Skip button');
  await sleep(800);
  for (const id of ['race', 'stats-table', 'pairwise']) {
    await goto(p, id); await sleep(700);
    const ls = await read();
    seen.push(`${id} after Skip: ${[...new Set(ls)].join(' / ')}`);
    if (!ls.length || ls.some(l => l !== 'all time')) bad.push(`${id} after Skip: ${[...new Set(ls)].join(' / ') || 'no Leader'}`);
  }
  await p.close();
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : seen.join('; ') };
}));
// Owner, 2026-11-08: "no need for a [Total] column for preview of matchups". The opened card keeps it.
main(() => check('matchups-tile-no-total', 'The Matchups tile has no Total column; the opened card does', async () => {
  await goto(pg, 'stats'); await sleep(1200);
  const tile = await pg.evaluate(() => ({ head: [...document.querySelectorAll('#pairwise-panel *')].some(e => e.childElementCount === 0 && e.textContent.trim() === 'Total'), cells: document.querySelectorAll('#pairwise-panel div[data-cell]').length }));
  await goto(pg, 'pairwise'); await sleep(1200);
  const card = await pg.evaluate(() => ({ head: [...document.querySelectorAll('#pairwise-card *')].some(e => e.childElementCount === 0 && e.textContent.trim() === 'Total' && e.getBoundingClientRect().width > 0), cells: document.querySelectorAll('#pairwise-card div[data-cell]').length, rows: document.querySelectorAll('#pairwise-card tbody tr').length }));
  const ok = !tile.head && !tile.cells && card.head && card.cells === card.rows && card.rows > 0;
  return { pass: ok, detail: `tile: ${tile.head ? 'Total header' : 'no Total header'}, ${tile.cells} totals; card: ${card.head ? 'Total header' : 'no Total header'}, ${card.cells} totals for ${card.rows} rows` };
}));

// Owner, 2026-11-08: "We should be using BB per 100 because, as we add more models, what's going to be the fair
// metric: chips all time or BB per 100?" Matchups cells are each pair's bb/100 (net chips / big blind / hands
// together x 100, as the engine counts them); the card's "All models" lineup shows everyone with hands at the
// seated lineup's cell size, scrolling inside the card with the names and logos pinned; a pair that never sat
// together is an empty cell whose readout says so; the Leader line is bb/100 among models with 500 hands.
// The engine's /api/stats, at the address of the page's own stream (the build's NEXT_PUBLIC_API_URL); null if it never opened one.
const engineStats = async p => {
  const url = p.__stream?.replace(/\/stream$/, '/api/stats');
  return url ? { url, stats: await (await fetch(url)).json() } : null;
};
// bb/100 as the cards print it (lib/stats signedBrief): +12.3 below a thousand, +1.2k above.
// The site's one number format (fix-polish: thousands separators everywhere, owner): one decimal under 100, whole from 100 up.
const grp = (n, d) => Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const bbText = n => `${n > 0 ? '+' : n < 0 ? '−' : ''}${grp(n, Math.abs(n) < 99.95 ? 1 : 0)}`;
// A Matchups cell too narrow for the grouped figure: the last resort, shortened (+1.3k), so it never goes blank.
// Then to whole thousands (+19k: lib/format fitFigure, a 34px phone cell where +18.5k is clipped to "+18.5").
const bbCompact = (n, d = 1) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: d }).format(Math.abs(n)).toLowerCase()}`;
const bb100 = (v, bb) => (v.net_chips / bb / v.hands) * 100;
// The models the Seated now lineup shows (lib/stats seatedModels): the seated with stats when two or more have them, else all.
const seatedOf = stats => { const at = stats.models.filter(m => stats.seated?.includes(m.name)); return at.length >= 2 ? at : stats.models; };
// A button in the Matchups card's header (the Trends card has an "All models" of its own in the page's order).
const clickLineup = (p, t) => p.evaluate(t => { const b = [...document.querySelectorAll('#pairwise-card button')].find(e => e.textContent.trim() === t && e.getBoundingClientRect().width > 0); if (b) b.click(); return !!b; }, t);
const cardCells = p => p.evaluate(() => [...document.querySelectorAll('#pairwise-card [data-cell]')].map(el => ({ key: el.dataset.cell, hands: el.dataset.hands ?? null, text: el.querySelector('[aria-hidden]')?.textContent ?? '' }))); // the visible figure (the sr-only copy aside)
group(() => check('matchups-bb100', 'Every Matchups card cell is the pair\'s bb/100 (net_chips / big_blind / hands together x 100 from the engine, with those hands on it), and each Total is the row\'s bb/100 against the models shown', async () => {
  const p = await pageAt(1440, 900, 'race');
  await clickText(p, 'Skip'); await sleep(800); await goto(p, 'pairwise'); await sleep(1500);
  const e = await engineStats(p);
  if (!e) { await p.close(); return { pass: false, detail: 'the page never opened the engine stream' }; }
  const bb = e.stats.scope.big_blind, by = Object.fromEntries(e.stats.models.map(m => [m.name, m]));
  const cells = await cardCells(p);
  await p.close();
  const bad = []; let n = 0;
  const names = new Set(cells.map(c => c.key.split('|')[0]));
  for (const c of cells) {
    const [row, col] = c.key.split('|');
    if (row === col) continue;
    let v = by[row]?.vs?.[col];
    if (!col) { // the Total: the row's bb/100 against the models shown
      v = { net_chips: 0, hands: 0 };
      for (const o of names) if (o !== row) { const w = by[row]?.vs?.[o]; v.net_chips += w?.net_chips ?? 0; v.hands += w?.hands ?? 0; }
    }
    if (!v?.hands) { if (c.text) bad.push(`${c.key}: "${c.text}" for a pair without hands together`); continue; }
    if (col) n++;
    // The figure in full where it fits (owner, 2026-11-09: not "+1k", "+2.4k"; HeadToHead's fitFigure), else a whole, else short.
    const x = bb100(v, bb), want = bbCompact(x), sign = x > 0 ? '+' : x < 0 ? '−' : '', full = `${sign}${grp(x, 1)}`, whole = `${sign}${grp(Math.round(x), 0)}`; // grouped (fix-polish)
    if (![full, whole, want, bbCompact(x, 0)].includes(c.text)) bad.push(`${c.key}: shows "${c.text}", engine ${v.net_chips} chips over ${v.hands} hands = ${full}`);
    if (+c.hands !== v.hands) bad.push(`${c.key}: data-hands ${c.hands}, engine ${v.hands}`);
  }
  if (n < 20) bad.push(`only ${n} pairs with hands together`);
  return { pass: !bad.length, detail: bad.length ? bad.slice(0, 5).join('; ') : `${n} cells match the engine's bb/100 (big blind ${bb})` };
}));
group(() => check('matchups-total-faint', 'A Matchups Total is drawn faint exactly when its row has fewer than 500 hands of its own (not the hands summed over its opponents)', async () => {
  const p = await pageAt(1440, 900, 'race');
  await clickText(p, 'Skip'); await sleep(800); await goto(p, 'pairwise'); await sleep(1500);
  const e = await engineStats(p);
  if (!e) { await p.close(); return { pass: false, detail: 'the page never opened the engine stream' }; }
  const by = Object.fromEntries(e.stats.models.map(m => [m.name, m]));
  const totals = await p.evaluate(() => [...document.querySelectorAll('#pairwise-card [data-cell$="|"]')]
    .filter(el => el.querySelector('[aria-hidden]')).map(el => ({ row: el.dataset.cell.slice(0, -1), faint: +getComputedStyle(el).opacity < 1 })));
  await p.close();
  const bad = totals.filter(t => by[t.row] && t.faint !== by[t.row].hands < 500).map(t => `${t.row}: ${by[t.row].hands} hands, drawn ${t.faint ? 'faint' : 'full'}`);
  if (!totals.length) bad.push('no Total with a figure');
  return { pass: !bad.length, detail: bad.length ? bad.slice(0, 5).join('; ') : `${totals.length} Totals, ${totals.filter(t => t.faint).length} faint, each by its row's own hands` };
}));
group(() => check('matchups-all-models', 'The Matchups card\'s "All models" shows every model with hands at the seated cell size; the grid scrolls inside the card with the row names, column logos and totals pinned', async () => {
  const p = await pageAt(1440, 900, 'race');
  await clickText(p, 'Skip'); await sleep(800); await goto(p, 'pairwise'); await sleep(1500);
  const e = await engineStats(p);
  if (!e) { await p.close(); return { pass: false, detail: 'the page never opened the engine stream' }; }
  const seated = seatedOf(e.stats).length, all = e.stats.models.length;
  const state = () => p.evaluate(() => {
    const card = document.querySelector('#pairwise-card'), sc = card.querySelector('.panel-scroll'), box = sc.getBoundingClientRect();
    const rows = [...card.querySelectorAll('tbody tr')], cell = rows[0]?.querySelectorAll('td')[1]?.getBoundingClientRect();
    const names = [...card.querySelectorAll('a [translate=no]')].map(e => e.textContent);
    const inBox = r => r.width > 0 && r.left >= box.left - 1 && r.right <= box.right + 1 && r.top >= box.top - 1 && r.bottom <= box.bottom + 1;
    // Pinned like a spreadsheet's headers: the names stay in the box as the grid scrolls sideways (their rows scroll
    // up and down with their cells, so the names of the rows in view are in the box); the logos' row stays at the
    // top as it scrolls down (its columns scroll sideways, so the logos over the columns in view are in the box).
    const inRows = [...card.querySelectorAll('a [translate=no]')].map(e => e.getBoundingClientRect()).filter(r => r.top >= box.top - 1 && r.bottom <= box.bottom + 1);
    const logos = [...card.querySelectorAll('thead th[scope=col]')].map(e => e.getBoundingClientRect()).filter(r => r.left >= box.left - 1 && r.right <= box.right + 1);
    const total = card.querySelector('[title^="Big blinds won"]')?.getBoundingClientRect();
    return { rows: rows.length, names, cell: cell && [cell.width, cell.height], scrolls: [sc.scrollWidth - sc.clientWidth, sc.scrollHeight - sc.clientHeight], pinned: { names: inRows.length > 0 && inRows.every(inBox), logos: logos.length > 0 && logos.every(inBox), total: total && inBox(total) }, scrolled: [sc.scrollLeft, sc.scrollTop] };
  });
  const before = await state();
  if (!(await clickLineup(p, 'All models'))) { await p.close(); return { pass: false, detail: 'no "All models" button on the Matchups card' }; }
  await sleep(900);
  const after = await state();
  // Scroll the card's box half way across and down, then look for the first name, the first logo and the Total header.
  await p.evaluate(() => { const sc = document.querySelector('#pairwise-card .panel-scroll'); sc.scrollLeft = (sc.scrollWidth - sc.clientWidth) / 2; sc.scrollTop = (sc.scrollHeight - sc.clientHeight) / 2; });
  await sleep(500);
  const scrolled = await state();
  await clickLineup(p, 'Seated now'); await sleep(900);
  const back = await state();
  await p.close();
  const bad = [];
  if (before.rows !== seated) bad.push(`Seated now: ${before.rows} rows, ${seated} seated with stats`);
  if (after.rows !== all || after.names.length !== all) bad.push(`All models: ${after.rows} rows, ${after.names.length} names, ${all} models with hands`);
  if (!before.cell || !after.cell || Math.abs(before.cell[0] - after.cell[0]) > 1.5 || Math.abs(before.cell[1] - after.cell[1]) > 1.5) bad.push(`cell ${before.cell?.map(Math.round)} -> ${after.cell?.map(Math.round)}: All models changed the cell size`);
  if (all > seated && after.scrolls[0] < 10 && after.scrolls[1] < 10) bad.push(`All models: the grid does not outgrow the card (${after.scrolls.join('x')} px to scroll)`);
  if (scrolled.scrolled[0] + scrolled.scrolled[1] < 10) bad.push('the card did not scroll');
  for (const [k, v] of Object.entries(scrolled.pinned)) if (!v) bad.push(`scrolled ${scrolled.scrolled.map(Math.round)}: the ${k} in view are not pinned`);
  if (back.rows !== seated) bad.push(`back to Seated now: ${back.rows} rows`);
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : `${seated} seated -> ${all} models at ${after.cell.map(Math.round).join('x')}px cells, ${after.scrolls.join('x')}px of scroll; names, logos and Total pinned at ${scrolled.scrolled.map(Math.round)}` };
}));
// No pair in the local data has never met, so the page is served stats with one seated pair's head-to-head removed:
// the stream's stats messages are rewritten before the page reads them, and so is any /api/stats answer it fetches.
group(() => check('matchups-never-met', 'A pair with no hands together is an empty Matchups cell whose readout says they never sat together', async () => {
  const p = await newPage(); await p.setViewport({ width: 1440, height: 900 });
  await p.evaluateOnNewDocument(seatedSrc => {
    const seatedOf = new Function(`return ${seatedSrc}`)();
    let pair = null;
    // The first full body picks the pair; every stats body or changed row after it (a session's too) loses it.
    const strip = stats => {
      if (stats.models) pair ??= window.__pair = seatedOf(stats).slice(0, 2).map(m => m.name);
      if (!pair) return stats;
      const [a, b] = pair;
      for (const m of stats.models ?? stats.changed ?? []) if (m.name === a || m.name === b) delete m.vs?.[m.name === a ? b : a];
      return stats;
    };
    const Real = window.EventSource;
    window.EventSource = class extends Real {
      set onmessage(fn) {
        super.onmessage = e => {
          const m = JSON.parse(e.data);
          if (m.type !== 'stats') return fn(e);
          fn(new MessageEvent('message', { data: JSON.stringify({ ...m, payload: strip(m.payload) }) }));
        };
      }
      get onmessage() { return super.onmessage; }
    };
    const fetch0 = window.fetch;
    window.fetch = async (...a) => {
      const res = await fetch0(...a);
      if (!/\/api\/stats(\?|$)/.test(String(a[0]?.url ?? a[0])) || !res.ok) return res;
      return new Response(JSON.stringify(strip(await res.json())), { status: 200, headers: { 'content-type': 'application/json' } });
    };
  }, seatedOf.toString());
  await p.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 }); await waitStats(p); await sleep(3000);
  await goto(p, 'race'); await sleep(800); await clickText(p, 'Skip'); await sleep(800); await goto(p, 'pairwise'); await sleep(1500);
  const pair = await p.evaluate(() => window.__pair ?? null);
  if (!pair) { await p.close(); return { pass: false, detail: 'the page never got stats from the engine stream' }; }
  const keys = [`${pair[0]}|${pair[1]}`, `${pair[1]}|${pair[0]}`];
  const cells = (await cardCells(p)).filter(c => keys.includes(c.key));
  const tips = [];
  for (const k of keys) {
    await p.hover(`#pairwise-card td[data-cell="${k}"]`).catch(() => {});
    await sleep(300);
    tips.push(await p.evaluate(() => document.querySelector('#pairwise-card [role=tooltip]')?.textContent ?? ''));
  }
  await p.close();
  const bad = [];
  if (cells.length !== 2) bad.push(`${cells.length} cells for ${keys.join(' and ')}`);
  for (const c of cells) if (c.text.trim()) bad.push(`${c.key}: shows "${c.text}"`);
  for (const [i, t] of tips.entries()) if (!/never sat together/.test(t)) bad.push(`${keys[i]}: readout "${t}"`);
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : `${keys.join(' and ')}: empty cells, "${tips[0]}"` };
}));
// Owner, 2026-11-13: "why does a scrollbar sometimes appear on the matrix? and look the text barely fits in the popup
// when i hover". The readout is drawn in the card's chrome, outside the matrix's scroller, hugging its text.
group(() => check('matchups-tip-inside', 'Hovering a Matchups card cell (the four corners and the middle, at 1440x900 and 390x844) shows its readout whole inside the card, its text uncut, off the cell, and never changes the matrix scroller\'s scroll size', async () => {
  const bad = [], seen = [];
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    const p = await pageAt(w, h, 'race');
    await clickText(p, 'Skip'); await sleep(800); await goto(p, 'pairwise'); await sleep(1500);
    const n = await p.evaluate(() => document.querySelectorAll('#pairwise-card tbody tr').length);
    if (n < 3) { bad.push(`${w}x${h}: ${n} rows`); await p.close(); continue; }
    const m = n >> 1;
    // The corners off the diagonal (a model's own cell has no readout), and one in the middle.
    for (const [r, c] of [[0, 1], [0, n - 1], [n - 1, 0], [n - 1, n - 2], [m, m + 1]]) {
      const at = await p.evaluate((r, c) => {
        const td = document.querySelectorAll('#pairwise-card tbody tr')[r].querySelectorAll('td')[c];
        td.scrollIntoView({ block: 'nearest', inline: 'center' }); // a phone's grid scrolls: bring the cell out from under the pinned names
        const sc = document.querySelector('#pairwise-card .panel-scroll');
        // scrollIntoView centres it in the whole scroller, half under the pinned names: centre it in the part beside them.
        const pin = sc.querySelector('.sticky.left-0').getBoundingClientRect(), s = sc.getBoundingClientRect(), b0 = td.getBoundingClientRect();
        sc.scrollLeft += (b0.left + b0.right) / 2 - (pin.right + s.right) / 2;
        const b = td.getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2;
        return { x, y, key: td.dataset.cell, hit: td.contains(document.elementFromPoint(x, y)), size: [sc.scrollWidth, sc.scrollHeight] };
      }, r, c);
      if (!at.hit) { bad.push(`${w}x${h} ${at.key}: the cell is covered at its centre`); continue; }
      await p.mouse.move(at.x - 3, at.y - 3); await p.mouse.move(at.x, at.y, { steps: 3 }); await sleep(400);
      const t = await p.evaluate(key => {
        const tip = document.querySelector('#pairwise-card [role=tooltip]');
        if (!tip) return null;
        const a = tip.getBoundingClientRect(), k = document.querySelector('#pairwise-card .card-chrome').getBoundingClientRect();
        const cell = document.querySelector(`#pairwise-card td[data-cell="${CSS.escape(key)}"]`).getBoundingClientRect();
        const sc = document.querySelector('#pairwise-card .panel-scroll');
        return {
          box: [a.left, a.top, a.right, a.bottom].map(Math.round), card: [k.left, k.top, k.right, k.bottom].map(Math.round),
          inside: a.left >= k.left - 0.5 && a.right <= k.right + 0.5 && a.top >= k.top - 0.5 && a.bottom <= k.bottom + 0.5,
          cut: tip.scrollWidth - tip.clientWidth, over: a.left < cell.right && a.right > cell.left && a.top < cell.bottom && a.bottom > cell.top,
          size: [sc.scrollWidth, sc.scrollHeight],
        };
      }, at.key);
      const where = `${w}x${h} ${at.key}`;
      if (!t) { bad.push(`${where}: no readout`); continue; }
      if (!t.inside) bad.push(`${where}: readout ${t.box} outside the card ${t.card}`);
      if (t.cut) bad.push(`${where}: readout text ${t.cut}px wider than its box`);
      if (t.over) bad.push(`${where}: readout covers the cell`);
      if (t.size.join() !== at.size.join()) bad.push(`${where}: matrix scroll size ${at.size.join('x')} -> ${t.size.join('x')} on hover`);
      seen.push(`${where} ${t.box[2] - t.box[0]}px`);
    }
    await p.close();
  }
  return { pass: !bad.length, detail: bad.length ? bad.slice(0, 6).join('; ') : `readouts inside the card, uncut, scroll size unchanged: ${seen.join(', ')}` };
}));
group(() => check('leader-bb100', 'The Leader line is the best bb/100 among the models shown with at least 500 hands (Seated now, then All models on the Matchups card), in bb/100', async () => {
  const p = await pageAt(1440, 900, 'race');
  await clickText(p, 'Skip'); await sleep(800); await goto(p, 'pairwise'); await sleep(1500);
  const e = await engineStats(p);
  if (!e) { await p.close(); return { pass: false, detail: 'the page never opened the engine stream' }; }
  const read = () => p.evaluate(() => { const l = [...document.querySelectorAll('#pairwise-card span[data-scope]')].find(e => e.getBoundingClientRect().width > 0); return l && { text: l.textContent, name: l.querySelector('[translate=no]')?.textContent ?? null, figure: l.querySelector('.font-bold.shrink-0')?.textContent ?? null }; });
  const want = ms => ms.filter(m => m.hands >= 500).sort((a, b) => b.bb100 - a.bb100)[0] ?? null;
  const bad = [], seen = [];
  // The fixture's four tables deal live hands all through the run, so the all-time stats move under the check (the
  // leader changes once models pass 500 hands). The page is read between two reads of the engine's stats: when they
  // agree on the leader (nothing moved across the read), the page is judged against it; else the read is taken again.
  const lineupOf = (label, stats) => (label === 'Seated now' ? seatedOf(stats) : stats.models);
  const leaderKey = m => (m ? `${m.name} ${bbText(m.bb100)}` : '-');
  const steady = async label => {
    for (let i = 0; ; i++) {
      const got = await read(), after = (await engineStats(p)).stats, ms = lineupOf(label, after);
      const before = lineupOf(label, e.stats); e.stats = after;
      if (leaderKey(want(before)) === leaderKey(want(ms)) || i >= 9) return { got, ms, tries: i + 1 };
      await sleep(300);
    }
  };
  for (const label of ['Seated now', 'All models']) {
    if (label === 'All models' && !(await clickLineup(p, 'All models'))) { bad.push('no "All models" button'); break; }
    await sleep(900);
    e.stats = (await engineStats(p)).stats;
    const { got, ms, tries } = await steady(label), top = want(ms);
    seen.push(`${label}: ${got?.text}${tries > 1 ? ` (read ${tries} times: the stats moved)` : ''}`);
    if (!got) { bad.push(`${label}: no Leader line`); continue; }
    if (!top) { if (!/No model has 500 hands yet/.test(got.text)) bad.push(`${label}: nobody has 500 hands, line "${got.text}"`); continue; }
    if (got.name !== top.name) bad.push(`${label}: names ${got.name}, the best bb/100 with 500 hands is ${top.name} (${top.hands} hands, ${top.bb100})`);
    if (got.figure !== `${bbText(top.bb100)} bb/100 all time`) bad.push(`${label}: figure "${got.figure}", want "${bbText(top.bb100)} bb/100 all time"`);
    const unqualified = ms.filter(m => m.hands < 500 && m.bb100 > top.bb100);
    if (unqualified.some(m => m.name === got.name)) bad.push(`${label}: ${got.name} leads with under 500 hands`);
  }
  await p.close();
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : seen.join(' | ') };
}));
// Phones and 200% browser zoom (the phone layout, phoneAt). Owner's report: the opened Trends card collapsed to a
// strip, Matchups rows to 2-17px and overlapping, Profiles showed logos only with overlapping rows, the Matchups
// card cut off names and its last column, the overview cut off its last row. The Trends plot is at least 200px
// tall where the chart's 2.6:1 shape allows it at the card's full width (a 390px phone: about 129px; a taller
// plot there needs a phone shape in CumulativeChart).
group(() => check('small-screens', 'At 390x844, 720x450@2x and 844x390@2x: the Trends card\'s plot fills its width (200px+ tall where the shape allows) and the card hugs it, table and matrix rows at least 24px and never overlapping, model names in Profiles and Matchups, nothing clipped without a way to scroll to it', async () => {
  const bad = [], seen = [];
  // Rows of `sel`: each at least 24px, none overlapping the next; names (`names`) visible: 5+ at least 30px wide;
  // every element of `reach` inside every clipping ancestor, and never before a scroller's start.
  const inspect = (p, rows, names, reach) => p.evaluate((rows, names, reach) => {
    const rs = [...document.querySelectorAll(rows)].map(e => e.getBoundingClientRect()).filter(b => b.width > 0);
    const short = rs.filter(b => b.height < 24).length;
    let overlap = 0; for (let i = 1; i < rs.length; i++) overlap = Math.max(overlap, rs[i - 1].bottom - rs[i].top);
    const named = [...document.querySelectorAll(names)].filter(e => e.getBoundingClientRect().width >= 30).length;
    const cut = [];
    for (const e of document.querySelectorAll(reach)) {
      const b = e.getBoundingClientRect(); if (b.width === 0 || b.height === 0) continue;
      for (let a = e.parentElement; a && a !== document.body; a = a.parentElement) {
        const s = getComputedStyle(a), r = a.getBoundingClientRect();
        for (const [ax, lo, hi, alo, ahi, sc] of [['X', b.left, b.right, r.left, r.right, a.scrollLeft], ['Y', b.top, b.bottom, r.top, r.bottom, a.scrollTop]]) {
          const o = s[`overflow${ax}`];
          if ((o === 'hidden' || o === 'clip') && (lo < alo - 1 || hi > ahi + 1)) cut.push(`${e.textContent.trim().slice(0, 14) || e.tagName} cut ${ax}`);
          if ((o === 'auto' || o === 'scroll') && lo - alo + sc < -1) cut.push(`${e.textContent.trim().slice(0, 14) || e.tagName} before its scroller ${ax}`);
        }
      }
    }
    return { rows: rs.length, short, overlap, named, cut: [...new Set(cut)] };
  }, rows, names, reach);
  const judge = (where, m, wantNames = true) => {
    seen.push(`${where} ${m.rows} rows${m.overlap > 0 ? `, overlap ${m.overlap.toFixed(0)}px` : ''}${wantNames ? `, ${m.named} names` : ''}`);
    if (!m.rows) bad.push(`${where}: no rows`);
    if (m.short) bad.push(`${where}: ${m.short} rows under 24px`);
    if (m.overlap > 1) bad.push(`${where}: rows overlap ${m.overlap.toFixed(0)}px`);
    if (wantNames && m.named < 5) bad.push(`${where}: ${m.named} names visible`);
    if (m.cut.length) bad.push(`${where}: ${m.cut.slice(0, 4).join(', ')}`);
  };
  // 844x390: a phone held sideways (the audit found its stats drawn as the desktop's, shrunk: tiles' names stacked on
  // each other and the Trends plot a thin strip); it now has the phone windows, held to the same rules.
  for (const [w, h, d] of [[390, 844, 2], [720, 450, 2], [844, 390, 2]]) {
    const size = `${w}x${h}${d > 1 ? `@${d}x` : ''}`;
    const p = await newPage(); await p.setViewport({ width: w, height: h, deviceScaleFactor: d });
    await p.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 }); await waitStats(p); await sleep(3000);
    // In the phone layout there are no tiles (owner, 2026-11-15: each part is a full window of its own, PhoneStats): the windows'
    // cards are checked, Profiles' as #stats-panel.
    const phone = await p.evaluate(() => !document.getElementById('stats-card'));
    const prof = phone ? '#stats-panel' : '#stats-card';
    if (phone) { await goto(p, 'race'); await sleep(1500); await clickText(p, 'Skip'); } // its lines drawn, as the tile's replay had them
    else {
    await goto(p, 'stats'); await sleep(1500);
    judge(`${size} Profiles tile`, await inspect(p, '#stats-panel tbody tr', '#stats-panel tbody th [translate=no]', '#stats-panel tbody th, #stats-panel tbody td, #stats-panel h2'));
    judge(`${size} Matchups tile`, await inspect(p, '#pairwise-panel tbody tr', '#pairwise-panel [data-row-name] [translate=no]', '#pairwise-panel td[data-cell], #pairwise-panel [data-row-name], #pairwise-panel h2'));
    const tileH = await rect(p, '#race-panel');
    if (!tileH || tileH.h < 150) bad.push(`${size}: Trends tile ${tileH ? tileH.h.toFixed(0) : 'missing'}px tall`);
    await clickCenter(p, '#race-panel');
    }
    await sleep(2000);
    const c = await chartBox(p);
    const shape = c ? Math.min(200, (c.w * 470) / 1220) : 200; // the chart's height at its width, at most the 200px floor
    seen.push(`${size} Trends plot ${c ? `${c.w.toFixed(0)}x${c.h.toFixed(0)}` : 'missing'}`);
    if (!c || c.h < shape - 2) bad.push(`${size}: Trends plot ${c ? `${c.w.toFixed(0)}x${c.h.toFixed(0)}` : 'missing'} (want ${shape.toFixed(0)}px tall)`);
    // The card hugs its content: no band over 24px under its legend.
    const slack = await p.evaluate(() => { const c = document.getElementById('race-panel'), r = c.getBoundingClientRect(); const low = Math.max(...[...c.querySelectorAll('*')].filter(e => !e.childElementCount || e.tagName === 'svg').map(e => e.getBoundingClientRect()).filter(b => b.width > 0 && b.height > 0).map(b => b.bottom)); return r.bottom - 16 - low; });
    if (slack > 24) bad.push(`${size} Trends card: ${slack.toFixed(0)}px empty under its content`);
    const legend = await inspect(p, '#race-panel h2', '#none', '#race-panel h2, #race-panel [role=group]');
    if (legend.cut.length) bad.push(`${size} Trends card: ${legend.cut.slice(0, 4).join(', ')}`);
    await goto(p, 'stats-table'); await sleep(1500);
    judge(`${size} Profiles card`, await inspect(p, `${prof} tbody tr`, `${prof} tbody th [translate=no]`, `${prof} tbody th, ${prof} tbody td`));
    await goto(p, 'pairwise'); await sleep(1500);
    judge(`${size} Matchups card`, await inspect(p, '#pairwise-card tbody tr', '#pairwise-card a [translate=no]', '#pairwise-card td[data-cell], #pairwise-card a, #pairwise-card div[data-cell]'));
    await p.close();
  }
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : seen.join('; ') };
}));

// Browser zoom (owner 2026-11-15: "an audit on how the site looks at every single zoom state ... if I zoom in all the way
// to 500%, I should still feel as if the site is tolerable"). A W x H window at zoom z is a viewport of round(W/z) x
// round(H/z) CSS px at deviceScaleFactor z. The full grid (14 zooms on three laptops) is scripts/zoomsweep.mjs; this
// samples the zooms where something changes: 50% (the widest), 100%, 175% (the shortest wide layout), 200% (the phone
// layout takes over at 1440 and 1512), 300% and 500% (the shortest), plus the phones and a landscape phone.
// Text under 11px is judged outside the wide table stage, which is drawn as one scaled picture (table-fit owns its scale).
const ZOOM_WINDOWS = [[1440, 900], [1512, 982], [1728, 1117]], ZOOM_SAMPLE = [0.5, 1, 1.75, 2, 3, 5];
group(() => check('zoom-tolerable', `At 1440x900, 1512x982 and 1728x1117 zoomed to ${ZOOM_SAMPLE.map(z => z * 100 + '%').join(', ')}, and at 375x667, 390x844, 430x932 and 844x390: no sideways page scroll, the fixed bars at most 15% of the window's height, the table (or the phone oval) inside the window's width (or its screen's sideways scroll) and within the page's scroll, the prompt dialog, the model drawer, the seat stats popup and the Trends filter sheet wholly inside the window and scrolling inside where taller, text at least 11px`, async () => {
  const { measure, modalBox } = await import('./zoom-measure.mjs');
  const bad = [], seen = [];
  const states = [...ZOOM_WINDOWS.flatMap(([W, H]) => ZOOM_SAMPLE.map(z => ({ W, H, z }))), ...[[375, 667], [390, 844], [430, 932], [844, 390]].map(([W, H]) => ({ W, H, z: 1, phone: true }))];
  for (const { W, H, z, phone } of states) {
    const name = phone ? `${W}x${H} phone` : `${W}x${H}@${Math.round(z * 100)}%`, t0 = Date.now();
    const p = await newPage();
    try {
      if (phone) await p.emulate({ viewport: { width: W, height: H, isMobile: true, hasTouch: true, deviceScaleFactor: 1 }, userAgent: await browser.userAgent() });
      else await p.setViewport({ width: Math.round(W / z), height: Math.round(H / z), deviceScaleFactor: z });
      await p.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 });
      // The stats mount as they near the window (StatsScreens): waitStats scrolls toward them as a viewer would.
      await p.waitForFunction(() => document.querySelector('[data-seat]'), { timeout: 60000 }).catch(() => {});
      await waitStats(p);
      await sleep(1500);
      const narrow = await p.evaluate(q => matchMedia(q).matches, PHONE_Q);
      const skip = narrow ? '' : '.stage-zoom';
      const look = async where => {
        const m = await p.evaluate(measure, skip);
        if (m.hscroll > 0) bad.push(`${name} ${where}: page scrolls ${m.hscroll}px sideways`);
        if (m.chromePct > 15) bad.push(`${name} ${where}: fixed bars ${m.chrome}px, ${m.chromePct}% of ${m.vh}px (${m.chromeEls})`);
        if (m.minFont < 11) bad.push(`${name} ${where}: ${m.minFont}px text (${m.minAt})`);
        return m;
      };
      const t = await look('table');
      const table = await p.evaluate(() => {
        const e = [...document.querySelectorAll('[data-oval], .stage-zoom')].find(e => e.getBoundingClientRect().width > 0);
        if (!e) return null;
        const r = e.getBoundingClientRect(), top = r.top + scrollY, de = document.documentElement;
        const bar = [...document.querySelectorAll('[data-phone-bar]')].find(b => getComputedStyle(b).position === 'fixed' && b.getBoundingClientRect().height > 0);
        const sc = e.closest('section'), reach = sc && getComputedStyle(sc).overflowX === 'auto' ? sc.getBoundingClientRect().left + sc.scrollWidth : innerWidth;
        return { l: r.left, r: r.right, reach, top, bottom: r.bottom + scrollY, scrollH: de.scrollHeight, under: bar ? bar.getBoundingClientRect().bottom : 0 };
      });
      if (!table) bad.push(`${name}: no table`);
      else {
        // The wide table at its floor scale (table-fit) may be wider than a short, narrow window (150-200%): its screen
        // then scrolls sideways (table-no-hscroll), never the page.
        if ((table.l < -1 || table.r > t.vw + 1) && table.r > table.reach + 1) bad.push(`${name}: the table spans ${Math.round(table.l)}-${Math.round(table.r)} of ${t.vw}px, out of reach`);
        if (table.top < table.under - 1 || table.bottom > table.scrollH + 1) bad.push(`${name}: the table (${Math.round(table.top)}-${Math.round(table.bottom)}) is out of the page's scroll`);
      }
      await goto(p, narrow ? 'stats-table' : 'stats'); await sleep(900);
      await look(narrow ? 'Profiles' : 'stats');
      await goto(p, 'about'); await sleep(900);
      await look('About');
      const popup = async (what, sel) => {
        const b = await p.evaluate(modalBox, sel);
        if (!b) { bad.push(`${name}: the ${what} did not open`); return; }
        if (!b.inside) bad.push(`${name}: the ${what} spans ${b.l},${b.t}-${b.r},${b.b}, outside the window`);
        if (b.overflows && !b.scrolls) bad.push(`${name}: the ${what} is taller than its box and does not scroll`);
      };
      if (await p.evaluate(() => { const b = [...document.querySelectorAll('button')].find(b => /Read the system prompt/.test(b.textContent) && b.getBoundingClientRect().width > 0); b?.click(); return !!b; })) {
        await sleep(600); await popup('prompt dialog', 'dialog[open]'); await p.keyboard.press('Escape'); await sleep(400);
      } else bad.push(`${name}: no prompt link on About`);
      const slug = await p.evaluate(() => document.querySelector('a[href^="#model="]')?.getAttribute('href'));
      // The drawer slides in from the right edge (its code loads on the first open): judged once it has come to rest, 5 s
      // at most (under load it was judged mid-slide, 460px past the edge, at 900 ms).
      if (slug) { await p.evaluate(h => { location.hash = h.slice(1); }, slug); await sleep(900); await p.waitForFunction(() => { const d = document.querySelector('dialog[open]'); return d && getComputedStyle(d).transform === 'none'; }, { timeout: 5000 }).catch(() => {}); await popup('model drawer', 'dialog[open]'); await p.keyboard.press('Escape'); await sleep(600); }
      if (narrow) {
        await p.evaluate(() => scrollTo({ top: 0, behavior: 'instant' })); await sleep(600);
        const a = await p.evaluate(() => { const e = [...document.querySelectorAll('[data-oval] a[aria-haspopup=dialog]')].find(e => e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().top > 0); if (!e) return null; const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
        if (a) { if (phone) await p.touchscreen.tap(a[0], a[1]); else await p.mouse.click(a[0], a[1]); await sleep(500); await popup('seat stats popup', '[data-seat-stats]'); await p.keyboard.press('Escape'); await sleep(300); }
        else bad.push(`${name}: no seat logo to tap`);
        await goto(p, 'race'); await sleep(800);
        if (await p.evaluate(() => { const b = [...document.querySelectorAll('button[aria-haspopup=dialog]')].find(b => /^Filters/.test(b.textContent.trim()) && b.getBoundingClientRect().width > 0); b?.click(); return !!b; })) {
          await sleep(600); await popup('Trends filter sheet', 'dialog[open]'); await p.keyboard.press('Escape'); await sleep(300);
        } else bad.push(`${name}: no Filters button on Trends`);
      }
      seen.push(`${name} ${t.vw}x${t.vh} bars ${t.chromePct}% (${Math.round((Date.now() - t0) / 1000)} s)`);
    } catch (e) { bad.push(`${name}: ${e.message.split('\n')[0]}`); }
    await p.close();
  }
  return { pass: !bad.length, detail: bad.length ? bad.slice(0, 12).join('; ') + (bad.length > 12 ? `; +${bad.length - 12} more` : '') : `${states.length} windows: ${seen.join(', ')}` };
}));
// --- fix-polish (the 2026-11-15 visual and accessibility audit, .cloud-out/AUDIT.json): one check per class of finding,
// so none needs the owner's eyes again. ---
// A phone page (touch) or a desktop one (browser zoom z: a W/z x H/z viewport at ratio z), loaded with its stats in.
const polishPage = async (w, h, { phone = false, z = 1, path = '', locale = '', script = false } = {}) => {
  const p = await newPage();
  if (script) await scriptStream(p);
  if (locale) await (await p.createCDPSession()).send('Emulation.setLocaleOverride', { locale });
  if (phone) await p.emulate({ viewport: { width: w, height: h, isMobile: true, hasTouch: true, deviceScaleFactor: 1 }, userAgent: await browser.userAgent() });
  else await p.setViewport({ width: Math.round(w / z), height: Math.round(h / z), deviceScaleFactor: z });
  await p.goto(BASE + path, { waitUntil: 'domcontentloaded', timeout: 120000 });
  if (!path) await waitStats(p);
  await sleep(2500);
  return p;
};
// Scroll a screen (by id) to the window's top, instantly.
const polishGo = async (p, id) => { await goto(p, id); await sleep(1500); };
// The user or system prompt dialog, opened by a real (pointer) click on its link in About.
const openPrompt = async (p, which) => {
  await p.evaluate(() => document.getElementById('about')?.scrollIntoView({ behavior: 'instant' })); await sleep(800);
  const pt = await p.evaluate(which => { const b = [...document.querySelectorAll('button')].find(e => e.textContent.trim() === `Read the ${which} prompt` && e.getBoundingClientRect().width > 0); if (!b) return null; b.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = b.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }, which);
  if (!pt) return false;
  await sleep(400); await p.mouse.click(pt[0], pt[1]); await sleep(900);
  return p.evaluate(() => !!document.querySelector('dialog[open]'));
};

// T7-T16: axe-core's rules for the items the audit found, on every phone and desktop state it found them in: no nested
// interactive control under role=img, accessible names that match the visible text, links marked without colour,
// crawlable anchors (no <a> without href), an h1, every bit of content in a landmark with unique names, scrolling regions
// that take focus, 24px targets (the Trends legend's). Colour contrast is reported, not asserted: the About dial's rows behind are faded by the
// owner's rule (about-dial).
const AXE_RULES = ['nested-interactive', 'label-content-name-mismatch', 'link-in-text-block', 'page-has-heading-one', 'region', 'landmark-unique', 'scrollable-region-focusable', 'target-size', 'button-name', 'aria-allowed-role', 'aria-prohibited-attr'];
group(() => check('a11y-axe', `axe-core finds no ${AXE_RULES.join(', ')} violation (target-size: in the Trends legend; elsewhere counted and reported) at 390x844 (table, Stats windows, About, the user prompt dialog) and 1440x900 (table, the Trends, Profiles and Matchups cards, About) and on /about; no <a> without an href anywhere`, async () => {
  let src; try { src = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8'); } catch { return { pass: false, detail: 'axe-core is not installed (it comes with eslint-config-next)' }; }
  const bad = [], seen = [], contrast = new Set(), targets = new Set();
  const run = async (p, at) => {
    await p.evaluate(src); 
    // target-size is asserted for the Trends legend's toggles (the audit's T11). The chart's end labels and About's race
    // markers sit at their lines' tips, 18-23px apart by design, and are reported only (FIX-POLISH.md: T12).
    const r = await p.evaluate(async rules => {
      const res = await axe.run(document, { runOnly: { type: 'rule', values: [...rules, 'color-contrast'] }, resultTypes: ['violations'] });
      const mine = n => { const e = document.querySelector(n.target[0]); return !!e?.closest('[aria-label="Lines shown"]'); };
      // target-size outside the legend is not dropped: it comes back as its own entry, reported in the detail.
      return res.violations.flatMap(v => {
        const part = (id, nodes) => ({ id, n: nodes.length, t: nodes.slice(0, 2).map(n => n.target.join(' ')).join(' ; ') });
        return v.id === 'target-size' ? [part('target-size', v.nodes.filter(mine)), part('target-size-elsewhere', v.nodes.filter(n => !mine(n)))] : [part(v.id, v.nodes)];
      }).filter(v => v.n);
    }, AXE_RULES);
    const anchors = await p.evaluate(() => [...document.querySelectorAll('a:not([href])')].filter(e => e.getBoundingClientRect().width > 0).map(e => e.textContent.trim().slice(0, 20)));
    for (const v of r) (v.id === 'color-contrast' ? contrast.add(`${at} ${v.n}`) : v.id === 'target-size-elsewhere' ? targets.add(`${at} ${v.n} (${v.t.slice(0, 60)})`) : bad.push(`${at}: ${v.id} x${v.n} (${v.t.slice(0, 160)})`));
    if (anchors.length) bad.push(`${at}: <a> without href: ${anchors.slice(0, 4).join(', ')}`);
    seen.push(at);
  };
  for (const [w, h, phone, screens] of [[390, 844, true, ['table', 'race', 'stats-table', 'pairwise', 'about']], [1440, 900, false, ['table', 'race', 'stats-table', 'pairwise', 'about']]]) {
    const p = await polishPage(w, h, { phone });
    try {
      for (const s of screens) { if (s === 'table') await p.evaluate(() => scrollTo({ top: 0, behavior: 'instant' })); else await polishGo(p, s); await sleep(500); await run(p, `${w}x${h} ${s}`); }
      if (await openPrompt(p, 'user')) await run(p, `${w}x${h} user prompt`); else bad.push(`${w}x${h}: no user prompt dialog`);
    } finally { await p.close(); }
  }
  for (const [w, h, phone] of [[390, 844, true], [1440, 900, false]]) { const p = await polishPage(w, h, { phone, path: '/about' }); try { await sleep(1500); await run(p, `/about ${w}x${h}`); } finally { await p.close(); } }
  return { pass: !bad.length, detail: (bad.length ? bad.join(' | ') : `clean: ${seen.join(', ')}`) + (contrast.size ? ` (contrast, reported only: ${[...contrast].join(', ')})` : '') + (targets.size ? ` (target-size outside the Trends legend, reported only: ${[...targets].join(', ')})` : '') };
}));

// One number format (owner: thousands separators, as Profits & Losses): no figure of 1,000 or more without its separator in
// the stats, About or a dialog; one ± form; a shortened figure (+1.3k) only inside a Matchups cell too narrow for the full one.
// A year is exempt only where it can be one: in About's prose (a <p>), never by its value alone (a hands count of 2048).
// The page may run in a German locale (numbers-one-format sets one): a figure grouped with points (1.306) is the
// browser's locale leaking past the one en-US format.
const scanNumbers = (p, root = 'body') => p.evaluate(root => {
  const out = [], walk = document.createTreeWalker(document.querySelector(root) ?? document.body, NodeFilter.SHOW_TEXT);
  const vis = e => { const r = e.getBoundingClientRect(); if (r.width === 0 || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) return false; for (let a = e; a; a = a.parentElement) { const s = getComputedStyle(a); if (s.visibility === 'hidden' || +s.opacity === 0 || s.display === 'none') return false; } return true; };
  for (let n; (n = walk.nextNode());) {
    const e = n.parentElement, t = n.textContent; if (!e || !t.trim() || e.closest('script, style, pre, code, .sr-only') || (root === 'body' && e.closest('[data-table-screen], #table')) || !vis(e)) continue;
    const prose = !!e.closest('#about p, main p') && !e.closest('[data-cell], td, dd, b');
    for (const m of t.matchAll(/(?<![\d,.#$\w])[+\-−]?\d{4,}(?:\.\d+)?(?![\d\w])/g)) if (!(prose && /^(19|20)\d\d$/.test(m[0]))) out.push(`ungrouped ${m[0]}`);
    for (const m of t.matchAll(/(?<![\d,.\w])\d{1,3}(?:\.\d{3})+(?:,\d+)?(?![\d\w])/g)) out.push(`locale-grouped ${m[0]}`);
    // A decimal comma under 1,000 (de-DE 23,4): an en-US group always has three digits after its comma (fix-final #11).
    for (const m of t.matchAll(/(?<![\d,.\w])\d+(?:,\d{3})*,\d{1,2}(?![\d\w])/g)) out.push(`decimal comma ${m[0]}`);
    if (/\d(?:\.\d)?k\b/.test(t) && !e.closest('td[data-cell]')) out.push(`shortened ${t.trim().slice(0, 12)}`);
    if (/±\s\d/.test(t)) out.push('± with a space');
  }
  return [...new Set(out)];
}, root);
group(() => check('numbers-one-format', 'Every figure in the Stats windows and cards, About, the model drawer and the phone seat\'s stats popup uses one format, en-US even in a German browser: 1,000 and up grouped with commas (no 1306, 32000 or 1.306), a decimal point (no 23,4), ± written ±2,366.3 (no space), no shortened +1.3k outside a Matchups cell too narrow for the full figure; at 390x844 and 1440x900', async () => {
  const bad = [], seen = [];
  for (const [w, h, phone] of [[390, 844, true], [1440, 900, false]]) {
    // A German browser: every figure must still be en-US (a bare toLocaleString() would print 1.306).
    const p = await polishPage(w, h, { phone, locale: 'de-DE' });
    try {
      if (phone) {
        // The seat stats popup: a tap on a seated model's logo.
        await p.evaluate(() => scrollTo({ top: 0, behavior: 'instant' })); await sleep(800);
        const pt = await p.evaluate(() => { const b = [...document.querySelectorAll('[data-oval] [data-seat] a[aria-label]')].map(e => e.getBoundingClientRect()).find(b => b.width > 0 && b.top > 60 && b.bottom < innerHeight - 80); return b && [b.left + b.width / 2, b.top + b.height / 2]; });
        if (!pt) bad.push(`${w}x${h}: no seat logo to tap`);
        else {
          await p.mouse.click(pt[0], pt[1]); await sleep(800);
          if (!(await p.$('[data-seat-stats]'))) bad.push(`${w}x${h}: a tap on a seat logo opened no stats popup`);
          else { const r = await scanNumbers(p, '[data-seat-stats]'); if (r.length) bad.push(`${w}x${h} seat popup: ${r.slice(0, 5).join(', ')}`); else seen.push(`${w}x${h} seat popup`); }
          await p.keyboard.press('Escape'); await sleep(400);
        }
      }
      for (const s of ['race', 'stats-table', 'pairwise', 'about']) {
        await polishGo(p, s);
        const r = await scanNumbers(p); if (r.length) bad.push(`${w}x${h} ${s}: ${r.slice(0, 5).join(', ')}`); else seen.push(`${w}x${h} ${s}`);
      }
      // The model drawer (the leader's), its facts, axis and position table.
      const slug = await p.evaluate(() => document.querySelector('a[href^="#model="]')?.getAttribute('href'));
      if (slug) { await p.evaluate(s => { location.hash = s; }, slug); await sleep(2500); const r = await scanNumbers(p); if (r.length) bad.push(`${w}x${h} drawer: ${r.slice(0, 5).join(', ')}`); else seen.push(`${w}x${h} drawer`); }
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.join(' | ') : seen.join(', ') };
}));

// Nothing floats over the content on a phone: no fixed control (other than the top bar, the tab bar and an open dialog)
// over text, a logo or a chart mark, at any scroll step of the Stats windows and About (the old back-to-top button did).
group(() => check('phone-no-floating-cover', 'At 390x844 and 375x667 (touch), scrolling Profits & Losses, the Stats windows and About in 150px steps, no fixed or sticky-to-window control outside the top bar and the tab bar sits over text, an image or an svg', async () => {
  const bad = [], seen = [];
  for (const [w, h] of [[390, 844], [375, 667]]) {
    const p = await polishPage(w, h, { phone: true });
    try {
      let steps = 0;
      for (const s of ['phone-stats', 'race', 'stats-table', 'pairwise', 'about']) {
        await polishGo(p, s);
        for (let i = 0; i < 6; i++) {
          const hits = await p.evaluate(() => {
            const bars = [document.querySelector('[data-tab-bar]'), document.querySelector('[data-phone-bar]')].filter(Boolean);
            // Fixed, or sticky to the window or a scroller, and a control or holding one (a wrapped back-to-top button).
            const pinned = e => { const p = getComputedStyle(e).position; return p === 'fixed' || p === 'sticky'; };
            const control = e => e.matches('button, a, [role=button]') || !!e.querySelector('button, a, [role=button]');
            const floaters = [...document.querySelectorAll('body *')].filter(e => pinned(e) && !bars.some(b => b.contains(e) || e.contains(b)) && !e.closest('dialog') && (getComputedStyle(e).position === 'fixed' || !e.closest('thead, th, td')) && control(e) && +getComputedStyle(e).opacity > 0.1 && e.getBoundingClientRect().width > 0 && getComputedStyle(e).visibility !== 'hidden');
            const out = [];
            for (const f of floaters) { const r = f.getBoundingClientRect(); for (const [x, y] of [[r.left + 2, r.top + 2], [r.right - 2, r.top + 2], [r.left + 2, r.bottom - 2], [r.right - 2, r.bottom - 2], [(r.left + r.right) / 2, (r.top + r.bottom) / 2]]) { const under = document.elementsFromPoint(x, y).filter(e => !f.contains(e) && e !== f); const hit = under.find(e => e.matches('svg, svg *, img') || [...e.childNodes].some(c => c.nodeType === 3 && c.textContent.trim())); if (hit) { out.push(`${f.getAttribute('aria-label') || f.textContent.trim().slice(0, 12) || f.tagName} over ${hit.tagName.toLowerCase()} "${(hit.textContent || '').trim().slice(0, 12)}"`); break; } } }
            return out;
          });
          if (hits.length) { bad.push(`${w}x${h} ${s}: ${hits[0]}`); break; }
          steps++;
          // Step the window's own scroller (a card's body, About's), or the page on Profits & Losses, 150px; stop at its end.
          const sc = await p.evaluate(s => {
            const sec = document.getElementById(s);
            const box = [...(sec?.querySelectorAll('.panel-scroll') ?? [])].find(b => b.scrollHeight > b.clientHeight + 1 && b.getBoundingClientRect().height > 0);
            const el = box ?? document.scrollingElement, before = el.scrollTop;
            el.scrollBy({ top: 150, behavior: 'instant' });
            return el.scrollTop > before;
          }, s);
          if (!sc) break; await sleep(250);
        }
      }
      seen.push(`${w}x${h}: ${steps} positions clear`);
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.join(' | ') : seen.join(', ') };
}));

// A tap or a click never draws a focus ring: the About dial after a touch swipe, and a prompt dialog opened by a click
// (its first control must not start out ringed or focused when it is not the selected one).
group(() => check('focus-ring-keyboard-only', 'After a touch swipe on About\'s dial (390x844) the dial shows no outline; a prompt dialog opened by a click (390x844, 1440x900; system and user) focuses no unselected switch segment and rings nothing', async () => {
  const bad = [], seen = [];
  {
    const p = await polishPage(390, 844, { phone: true });
    try {
      await polishGo(p, 'about');
      const d = await p.evaluate(() => { const e = document.querySelector('[data-dial]'); e.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + Math.min(r.height / 2, 120) }; });
      await sleep(500);
      await p.touchscreen.touchStart(d.x, d.y); for (let i = 1; i <= 8; i++) { await p.touchscreen.touchMove(d.x, d.y - i * 8); await sleep(16); } await p.touchscreen.touchEnd(); await sleep(800);
      const o = await p.evaluate(() => { const s = getComputedStyle(document.querySelector('[data-dial]')); return s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0 ? `${s.outlineWidth} ${s.outlineStyle}` : ''; });
      if (o) bad.push(`390x844: the dial shows an outline (${o}) after a swipe`); else seen.push('dial after a swipe: no ring');
    } finally { await p.close(); }
  }
  for (const [w, h, phone] of [[390, 844, true], [1440, 900, false]]) for (const which of ['system', 'user']) {
    const p = await polishPage(w, h, { phone });
    try {
      if (!(await openPrompt(p, which))) { bad.push(`${w}x${h}: no ${which} prompt dialog`); continue; }
      const r = await p.evaluate(() => {
        const d = document.querySelector('dialog[open]'), a = document.activeElement;
        const ringed = [...d.querySelectorAll('button, [tabindex]')].filter(e => { const s = getComputedStyle(e); return (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || /rgb\(35, 131, 226\)|rgb\(59, 130, 246\)/.test(s.boxShadow); }).map(e => e.textContent.trim().slice(0, 16) || e.tagName);
        return { active: a?.getAttribute('aria-pressed') === 'false' ? a.textContent.trim() : null, ringed };
      });
      if (r.active) bad.push(`${w}x${h} ${which}: focus starts on the unselected "${r.active}"`);
      if (r.ringed.length) bad.push(`${w}x${h} ${which}: ringed ${r.ringed.join(', ')}`);
      if (!r.active && !r.ringed.length) seen.push(`${w}x${h} ${which}: clean`);
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.join(' | ') : seen.join(', ') };
}));

// Dialogs: the close at the title row's right inner edge in every one (one offset), inside the window at any zoom; the
// one-sentence captions on one line on a 375px phone; both user-prompt columns' code blocks level on a wide screen.
group(() => check('dialogs-close-and-captions', 'In the system and user prompt dialogs at 375x667, 390x844, 1440x900 and 1440x900 at 300%, and the model drawer at 390x844: the close button inside the dialog and the window, within 24px of the dialog\'s right edge and level with the title (its top above the title\'s bottom), every control inside the window; at 375x667 each dialog caption is one line; at 1440x900 the user prompt\'s two code blocks start at the same y (1px)', async () => {
  const bad = [], seen = [];
  const measure = p => p.evaluate(() => {
    const d = [...document.querySelectorAll('dialog[open]')].pop(); if (!d) return null;
    const db = d.getBoundingClientRect(), x = d.querySelector('button[aria-label=Close]')?.getBoundingClientRect(), t = d.querySelector('h2, h3')?.getBoundingClientRect();
    const out = [...d.querySelectorAll('button, a[href], [tabindex="0"]')].map(e => ({ e, r: e.getBoundingClientRect() })).filter(({ r }) => r.width > 0 && (r.right > innerWidth + 1 || r.left < -1 || r.right > db.right + 1)).map(({ e }) => e.getAttribute('aria-label') || e.textContent.trim().slice(0, 14));
    const caps = [...d.querySelectorAll('p')].filter(e => e.getBoundingClientRect().width > 0 && !e.closest('pre') && e.textContent.trim().split(/[.!?](\s|$)/).filter(s => s && s.trim()).length === 1 && !e.querySelector('br')).map(e => ({ t: e.textContent.trim().slice(0, 30), lines: Math.round(e.getBoundingClientRect().height / parseFloat(getComputedStyle(e).lineHeight)) }));
    const pres = [...d.querySelectorAll('pre')].map(e => e.getBoundingClientRect()).filter(r => r.width > 0).map(r => r.top);
    return { right: x ? db.right - x.right : null, level: x && t ? x.top < t.bottom : false, out, caps, pres };
  });
  for (const [w, h, phone, z] of [[375, 667, true, 1], [390, 844, true, 1], [1440, 900, false, 1], [1440, 900, false, 3]]) for (const which of ['system', 'user']) {
    const at = `${w}x${h}${z > 1 ? `@${z * 100}%` : ''} ${which}`, p = await polishPage(w, h, { phone, z });
    try {
      if (!(await openPrompt(p, which))) { bad.push(`${at}: no dialog`); continue; }
      const r = await measure(p);
      if (r.right === null || r.right > 24 || r.right < 0) bad.push(`${at}: close ${r.right === null ? 'missing' : `${r.right.toFixed(0)}px from the right edge`}`);
      if (!r.level) bad.push(`${at}: close not level with the title`);
      if (r.out.length) bad.push(`${at}: outside the window or dialog: ${r.out.join(', ')}`);
      if (w === 375) for (const c of r.caps.filter(c => c.lines > 1)) bad.push(`${at}: caption on ${c.lines} lines: "${c.t}"`);
      if (w === 1440 && z === 1 && which === 'user' && r.pres.length === 2 && Math.abs(r.pres[0] - r.pres[1]) > 1) bad.push(`${at}: code blocks start ${Math.abs(r.pres[0] - r.pres[1]).toFixed(0)}px apart`);
      seen.push(`${at}: close ${r.right?.toFixed(0)}px in`);
    } finally { await p.close(); }
  }
  const p = await polishPage(390, 844, { phone: true });
  try {
    const slug = await p.evaluate(() => document.querySelector('a[href^="#model="]')?.getAttribute('href'));
    if (slug) { await p.evaluate(s => { location.hash = s; }, slug); await sleep(2000); const r = await measure(p); if (!r || r.right > 24 || !r.level || r.out.length) bad.push(`390x844 drawer: close ${r?.right?.toFixed(0)}px in${r?.level ? '' : ', not level'}${r?.out.length ? `, outside: ${r.out.join(', ')}` : ''}`); else seen.push(`drawer: close ${r.right.toFixed(0)}px in`); }
  } finally { await p.close(); }
  return { pass: !bad.length, detail: bad.length ? bad.join(' | ') : seen.join(', ') };
}));

// Switches: every segmented switch fills its track or hugs it (no grey band beside its options), and has 2 options or more.
// Each size must show the switches it is meant to test (by name): a sheet that did not open, or switches without
// data-seg, measured nothing and passed.
const SEG_WANT = { '390x844': ['Metric', 'Hands shown', 'Lineup', 'License', 'Top models', 'All-in EV'], '1440x900': ['Metric', 'Hands shown', 'Lineup', 'License', 'Top models'] };
group(() => check('segments-fill', 'At 390x844 in the Trends filter sheet (Metric, Hands shown, Lineup, License, Top models, All-in EV) and at 1440x900 under the Trends card (Metric, Hands shown, Lineup, License, Top models), each of those switches is found, and every segmented switch ([data-seg]) has 2 or more options and they take 90% or more of its track\'s inner width', async () => {
  const bad = [], seen = [];
  const missing = (size, rs) => { const got = new Set(rs.map(r => r.label)), miss = SEG_WANT[size].filter(l => !got.has(l)); if (miss.length) bad.push(`${size}: no ${miss.join(', ')} switch`); };
  // Only the Trends switches (fix-final #12): the phone's Matchups window keeps a Lineup switch laid out under the open
  // sheet, which met the sheet's own Lineup requirement whether or not the sheet had one.
  const read = (p, scope) => p.evaluate(scope => [...document.querySelectorAll(`${scope} [data-seg]`)].filter(e => e.getBoundingClientRect().width > 0).map(e => {
    const s = getComputedStyle(e), inner = e.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight);
    const kids = [...e.children].filter(c => c.offsetWidth > 0); // layout px, as clientWidth (the wide stats are zoomed as one unit)
    const rows = new Set(kids.map(c => c.offsetTop)).size; // a wrapped switch: judge its widest row
    const sum = kids.reduce((a, c) => a + c.offsetWidth, 0) / rows;
    return { label: e.getAttribute('aria-label'), n: kids.length, ratio: sum / inner };
  }), scope);
  {
    const p = await polishPage(390, 844, { phone: true });
    try {
      await polishGo(p, 'race');
      const opened = await p.evaluate(() => { const b = [...document.querySelectorAll('button')].find(e => /^Filters/.test(e.textContent.trim()) && e.getBoundingClientRect().width > 0); b?.click(); return !!b; });
      await sleep(800);
      if (!opened) bad.push('390x844: no Filters button');
      // Only missing() is scoped to the sheet; the fill test takes every switch on the page, the Matchups window's Lineup
      // included (review 3, finding 14: scoping it dropped that switch's fill check in both layouts).
      missing('390x844', await read(p, 'dialog[open]'));
      const rs = await read(p, 'body');
      for (const r of rs) { if (r.n < 2) bad.push(`390x844 ${r.label}: ${r.n} option`); else if (r.ratio < 0.9) bad.push(`390x844 ${r.label}: options fill ${(r.ratio * 100).toFixed(0)}% of the track`); else seen.push(`${r.label} ${(r.ratio * 100).toFixed(0)}%`); }
    } finally { await p.close(); }
  }
  {
    const p = await polishPage(1440, 900);
    try {
      await polishGo(p, 'race'); missing('1440x900', await read(p, '#race-panel')); const rs = await read(p, 'body');
      for (const r of rs) { if (r.n < 2) bad.push(`1440x900 ${r.label}: ${r.n} option`); else if (r.ratio < 0.9) bad.push(`1440x900 ${r.label}: options fill ${(r.ratio * 100).toFixed(0)}% of the track`); else seen.push(`1440 ${r.label} ${(r.ratio * 100).toFixed(0)}%`); }
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.join(' | ') : seen.join(', ') };
}));

// Opened cards and About start under the top bar, never floating mid-screen: one gap for all (desktop and browser zoom).
group(() => check('cards-top-aligned', 'At 1440x900, 1728x1117 and 1440x900 at 90% and 125%: the opened Trends, Profiles and Matchups cards and About each start at most 48px under the top bar, within 2px of one another (About 8px)', async () => {
  const bad = [], seen = [];
  for (const [w, h, z] of [[1440, 900, 1], [1728, 1117, 1], [1440, 900, 0.9], [1440, 900, 1.25]]) {
    const at = `${w}x${h}@${Math.round(z * 100)}%`, p = await polishPage(w, h, { z });
    try {
      const gaps = {};
      for (const s of ['race', 'stats-table', 'pairwise', 'about']) {
        await polishGo(p, s); await sleep(1200);
        gaps[s] = await p.evaluate(s => {
          const bar = [...document.querySelectorAll('div.fixed.top-0, [data-sticky-bar]')].map(e => e.getBoundingClientRect()).filter(b => b.height > 0 && b.top <= 1).reduce((m, b) => Math.max(m, b.bottom), 0);
          if (s === 'about') { const a = [...document.querySelectorAll('[data-about]')].map(e => e.getBoundingClientRect()).find(b => b.width > 0 && b.top > -5 && b.top < innerHeight); return a ? a.top - bar : null; }
          // Shown: its opacity with every ancestor's (a card receded under the next one is hidden by its wrapper, not itself).
          const shown = e => { let o = 1; for (let n = e; n; n = n.parentElement) o *= +getComputedStyle(n).opacity; return o; };
          const cards = [...document.querySelectorAll('.card-chrome')].map(e => ({ e, b: e.getBoundingClientRect() })).filter(({ e, b }) => b.width > 400 && b.top >= -1 && b.top < innerHeight && shown(e) > 0.5).sort((a, b) => b.b.width * b.b.height - a.b.width * a.b.height);
          return cards[0] ? cards[0].b.top - bar : null;
        }, s);
      }
      const card = ['race', 'stats-table', 'pairwise'].map(s => gaps[s]);
      if (Object.values(gaps).some(g => g === null)) bad.push(`${at}: no card or About found (${JSON.stringify(gaps)})`);
      else {
        if (Object.values(gaps).some(g => g > 48)) bad.push(`${at}: gaps under the top bar ${Object.entries(gaps).map(([k, g]) => `${k} ${g.toFixed(0)}`).join(', ')}px (48 at most)`);
        if (Math.max(...card) - Math.min(...card) > 2 || Math.abs(gaps.about - card[0]) > 8) bad.push(`${at}: uneven gaps ${Object.entries(gaps).map(([k, g]) => `${k} ${g.toFixed(0)}`).join(', ')}px`);
        seen.push(`${at}: ${Object.values(gaps).map(g => g.toFixed(0)).join('/')}px`);
      }
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.join(' | ') : seen.join(', ') };
}));

// About's sections share one left edge (the dial's rows behind are scaled from it, not from their middle), at rest.
group(() => check('about-one-left-edge', 'At 390x844 (touch), 1440x900 and 1728x1117, once every animation has finished, every About section label (How it works, Caveats, Hours, What’s next) starts at one x (1px), and so does each row\'s body', async () => {
  const bad = [], seen = [];
  for (const [w, h, phone] of [[390, 844, true], [1440, 900, false], [1728, 1117, false]]) {
    const p = await polishPage(w, h, { phone });
    try {
      await polishGo(p, 'about'); await sleep(1000);
      // At rest: every finite animation finished (5 s at most: a replay or a pulse never ends).
      await p.evaluate(() => Promise.race([Promise.all(document.getAnimations().filter(a => a.effect?.getTiming().iterations !== Infinity).map(a => a.finished.catch(() => {}))), new Promise(r => setTimeout(r, 5000))]));
      const r = await p.evaluate(() => {
        const rows = [...document.querySelectorAll('[data-dial-row]')].filter(e => e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().bottom > 0 && e.getBoundingClientRect().top < innerHeight);
        const lab = rows.map(e => e.querySelector('h2, h3').getBoundingClientRect().left), body = rows.map(e => e.querySelector('[data-dial-body]').getBoundingClientRect().left);
        return { lab, body };
      });
      const spread = a => Math.max(...a) - Math.min(...a);
      if (!r.lab.length) bad.push(`${w}x${h}: no dial rows`);
      else if (spread(r.lab) > 1 || spread(r.body) > 1) bad.push(`${w}x${h}: labels ${r.lab.map(x => x.toFixed(1)).join('/')}, bodies ${r.body.map(x => x.toFixed(1)).join('/')}`);
      else seen.push(`${w}x${h}: one edge`);
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.join(' | ') : seen.join(', ') };
}));

// No ellipsis that leaves a stub: a truncated label shows 4 characters or more (no "G…" or "C").
group(() => check('no-stub-ellipsis', 'At 390x844, 430x932 (touch) and 1440x900 at 125% and 300%, on the Stats windows or cards and About: no element cut by overflow (scrollWidth over clientWidth with text-overflow or overflow hidden) shows fewer than about 4 characters (under 2.4em wide)', async () => {
  const bad = [], seen = [];
  for (const [w, h, phone, z] of [[390, 844, true, 1], [430, 932, true, 1], [1440, 900, false, 1.25], [1440, 900, false, 3]]) {
    const at = `${w}x${h}${z !== 1 ? `@${z * 100}%` : ''}`, p = await polishPage(w, h, { phone, z });
    try {
      const stubs = new Set();
      for (const s of ['race', 'stats-table', 'pairwise', 'about']) {
        await polishGo(p, s);
        for (const t of await p.evaluate(() => [...document.querySelectorAll('span, div, a, td, th, p, button')].filter(e => {
          const r = e.getBoundingClientRect(); if (r.width === 0 || r.bottom < 0 || r.top > innerHeight || !e.textContent.trim() || e.children.length > 2) return false;
          const st = getComputedStyle(e); if (st.overflowX === 'visible' || e.scrollWidth <= e.clientWidth + 1) return false;
          if (e.closest('.sr-only, [aria-hidden=true]')) return false;
          return e.clientWidth < 2.4 * parseFloat(st.fontSize);
        }).map(e => `"${e.textContent.trim().slice(0, 14)}" ${e.clientWidth}px`))) stubs.add(`${s} ${t}`);
      }
      if (stubs.size) bad.push(`${at}: ${[...stubs].slice(0, 4).join(', ')}`); else seen.push(`${at}: none`);
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.join(' | ') : seen.join(', ') };
}));

// Phones: one title style for the four Stats windows (Profits & Losses was a small uppercase label).
group(() => check('phone-window-titles', 'At 390x844 (touch) the Profits & Losses, Trends, Profiles and Matchups windows\' titles share one font size, weight and text-transform', async () => {
  const p = await polishPage(390, 844, { phone: true });
  try {
    await polishGo(p, 'phone-stats');
    const r = await p.evaluate(() => ['Profits & Losses', 'Trends', 'Profiles', 'Matchups'].map(t => { const e = [...document.querySelectorAll('h2')].find(e => e.textContent.trim() === t && e.getBoundingClientRect().width > 0); if (!e) return `${t}: none`; const s = getComputedStyle(e); return `${s.fontSize} ${s.fontWeight} ${s.textTransform}`; }));
    const one = new Set(r).size === 1;
    return { pass: one, detail: r.join(' | ') };
  } finally { await p.close(); }
}));

// The server ends every stream after 10 to 14 minutes and the page reopens it; the viewer must not
// see it. On the live table, in each phase of a turn (thinking; reasoning while it types; revealed), the page's stream
// is ended as the server ends it (closed, then its error handler), so the page reopens it against the engine. From then
// until 3 s after the new stream's snapshot is applied, every frame: no connection bar, no Offline; the reasoning text
// never gets shorter and the shot clock never goes up, except after a live message; seats, cards, pot and
// stacks change only after a live message, never after the snapshot. A try whose snapshot is newer than the last live
// message (the table moved while the stream was down) shows something real, so it is retried.
group(() => check('reconnect-unseen', 'The routine stream reconnect is unseen: no connection bar or Offline, the reasoning neither shortens nor retypes, the shot clock never jumps up, and the table changes only on live events, in the thinking, reasoning and revealed phases', async () => {
  const p = await newPage(); await p.setViewport({ width: 1440, height: 900 });
  await p.evaluateOnNewDocument(() => {
    const Real = window.EventSource, s = window.__es = { cur: null, log: [], side: [] };
    window.EventSource = class extends Real {
      constructor(...a) {
        super(...a); s.cur = this;
        // A second stream the page never sees and the check never ends: it logs every frame's seq and table, so a
        // reconnect can tell whether the table on screen moved while the page's stream was down (with four tables,
        // most gaps carry another table's frames, which the page's table does not show).
        if (!s.shadow) { s.shadow = new Real(...a); s.shadow.onmessage = e => { try { const m = JSON.parse(e.data); s.side.push({ seq: m.seq, table: m.table ?? null, type: m.type }); } catch {} }; }
      }
      set onmessage(fn) {
        super.onmessage = e => {
          try {
            const m = JSON.parse(e.data);
            // The table on screen (useGameState: ?t, else the 5/10 table, else the first), from each snapshot.
            if (m.type === 'snapshot') {
              const ts = Object.entries(m.payload?.tables ?? {}), t = new URLSearchParams(location.search).get('t');
              s.key = (ts.find(([k]) => k === t) ?? ts.find(([, v]) => v.state?.stakes?.smallBlind === 5 && v.state?.stakes?.bigBlind === 10) ?? ts[0])?.[0] ?? null;
            }
            s.log.push({ at: performance.now(), type: m.type, seq: m.seq, table: m.table ?? null, live: m.type !== 'snapshot' && m.type !== 'stats' });
          } catch {}
          fn(e);
        };
      }
      get onmessage() { return super.onmessage; }
    };
    // As the server ends it: the stream closes and EventSource reports an error.
    window.__endStream = () => { const es = s.cur; es.close(); es.onerror?.(new Event('error')); };
    window.__read = () => {
      const panel = document.querySelector('.stage-zoom .h-\\[100px\\]');
      const clock = panel?.querySelector('[data-clock]');
      const shown = clock && !clock.closest('.invisible');
      const look = e => e.textContent + [...e.querySelectorAll('[aria-label]')].map(c => c.getAttribute('aria-label')).join(',');
      return {
        reason: (panel?.querySelector('p.italic')?.textContent ?? '').replace('▌', ''), // the typing cursor goes when it ends
        clock: shown ? parseInt(clock.textContent, 10) : null,
        bar: !!document.querySelector('div[role=status].fixed'),
        offline: [...document.querySelectorAll('span')].some(e => /^Offline/.test(e.textContent) && e.getBoundingClientRect().width > 0),
        table: [...document.querySelectorAll('[data-seat], [data-felt]')].map(look).join('|').replace(/Next hand in \d+s/, ''),
      };
    };
  });
  await p.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 });
  const ready = () => p.evaluate(() => ({ snapshot: window.__es.log.some(m => m.type === 'snapshot'), cards: !!document.querySelector('[data-seat] [data-hole]'), messages: window.__es.log.length }));
  if (!(await p.waitForFunction(() => window.__es.log.some(m => m.type === 'snapshot') && document.querySelector('[data-seat] [data-hole]'), { timeout: 120000 }).catch(() => null))) {
    const r = await ready(); await p.close();
    return { pass: false, detail: `the live table never showed in 120 s: ${JSON.stringify(r)}` };
  }
  // Waits for the next live message of the phase's type (a thinking turn at least 4 s into its hand, so the deal has landed).
  const phases = {
    thinking: { type: 'llm_thinking', after: 300 },
    reasoning: { type: 'llm_action', after: 300 },
    revealed: { type: 'game_state', after: 100, prev: 'llm_action' },
  };
  const bad = [], seen = [];
  for (const [name, ph] of Object.entries(phases)) {
    let done = false;
    for (let attempt = 1; attempt <= 6 && !done; attempt++) {
      const from = await p.evaluate(() => window.__es.log.length);
      const ok = await p.waitForFunction((from, ph) => {
        const log = window.__es.log.filter(m => m.live);
        const i = log.findLastIndex(m => m.type === ph.type);
        if (i < 0 || window.__es.log.indexOf(log[i]) < from) return false;
        if (ph.prev && log[i - 1]?.type !== ph.prev) return false;
        const start = log.findLast(m => m.type === 'hand_start');
        return ph.type !== 'llm_thinking' || !start || log[i].at - start.at > 4000;
      }, { timeout: 90000, polling: 'raf' }, from, ph).then(() => true, () => false);
      if (!ok) { bad.push(`${name}: no ${ph.type} on the live table in 90 s`); break; }
      await sleep(ph.after);
      const r = await p.evaluate(() => new Promise(resolve => {
        const s = window.__es, cut = s.log.length, last = s.log.at(-1)?.seq;
        const t0 = performance.now(), frames = [], faults = [];
        let prev = window.__read(), snapAt = null;
        window.__endStream();
        const frame = () => {
          const now = performance.now(), cur = window.__read(), since = s.log.slice(cut);
          const snap = since.find(m => m.type === 'snapshot');
          if (snap && snapAt === null) snapAt = snap.at;
          const lastMsg = since.filter(m => m.type !== 'stats').at(-1);
          const liveLast = lastMsg?.live; // since the stream was ended, the table's latest word was a live message, not the snapshot
          const t = (now - t0).toFixed(0);
          if (cur.bar) faults.push(`connection bar at ${t} ms`);
          if (cur.offline) faults.push(`Offline at ${t} ms`);
          if (cur.reason.length < prev.reason.length && !liveLast) faults.push(`reasoning ${prev.reason.length} -> ${cur.reason.length} chars ("${cur.reason.slice(-16)}") at ${t} ms, after the ${lastMsg?.type ?? 'reopen'}`);
          if (cur.clock !== null && prev.clock !== null && cur.clock > prev.clock && !liveLast) faults.push(`shot clock ${prev.clock}s -> ${cur.clock}s at ${t} ms, after the ${lastMsg?.type ?? 'reopen'}`);
          if (cur.table !== prev.table && !liveLast && since.length) faults.push(`table changed after the ${lastMsg?.type ?? 'nothing'} at ${t} ms`);
          prev = cur; frames.push(now);
          // Moved: a frame of the table on screen was published between the page's last frame and the snapshot.
          if (snapAt !== null && now > snapAt + 3000) return resolve({ frames: frames.length, gapMs: Math.round(snapAt - t0), moved: s.side.some(m => m.seq > last && m.seq <= snap.seq && m.table === s.key), others: s.side.filter(m => m.seq > last && m.seq <= snap.seq && m.table !== s.key).length, faults: [...new Set(faults)] });
          if (now - t0 > 15000) return resolve({ frames: frames.length, gapMs: null, moved: false, faults: [...new Set(faults), 'no snapshot within 15 s'] });
          requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      }));
      if (r.moved && !r.faults.some(f => /bar|Offline|no snapshot/.test(f))) { seen.push(`${name} try ${attempt}: the table moved while the stream was down, retried`); continue; }
      done = true;
      seen.push(`${name}: reopened in ${r.gapMs} ms, ${r.frames} frames watched${r.others ? `, ${r.others} frames of other tables while down` : ''}`);
      if (r.faults.length) bad.push(`${name}: ${r.faults.slice(0, 4).join(', ')}`);
    }
    if (!done && !bad.some(b => b.startsWith(name))) bad.push(`${name}: the table moved during every reconnect`);
  }
  await p.close();
  return { pass: !bad.length, detail: bad.length ? `${bad.join('; ')} (${seen.join('; ')})` : seen.join('; ') };
}));

// --- Third review (.cloud-out/INPUT-review3.json) ---

// A long reason typing from the first state the page gets (before it hydrates): the next game_state at pace 1, then a
// seat's thinking and its move with REASON (about 15 s of typing at pace 1). Played into the inline stream's queue the
// moment the engine's state is in, so the page drains it at hydration.
const LONG_REASON = 'Qzstart ' + 'The board is dry and the pot is small, so a call keeps the weaker hands in while my pair is ahead. '.repeat(6) + 'zqend';
const typingFromLoad = async (w, h, opts = {}) => {
  const p = await newPage();
  if (opts.touch) await p.emulate({ viewport: { width: w, height: h, isMobile: true, hasTouch: true, deviceScaleFactor: 1 }, userAgent: '' });
  else await p.setViewport({ width: w, height: h });
  await scriptStream(p);
  await p.evaluateOnNewDocument(reason => {
    const iv = setInterval(() => {
      const s = window.__stream; if (!s?.last || !s.feed) return;
      clearInterval(iv);
      const l = s.last, i = Math.max(0, l.players.findIndex(q => q.status === 'active')), name = l.players[i].name;
      s.scripted = true;
      s.feed({ type: 'table_notice', payload: { kind: '', message: '' } });
      s.feed({ type: 'game_state', payload: { ...l, pace: 1, street: l.street === 'complete' ? 'flop' : l.street, winners: undefined, nextHandInMs: undefined, currentPlayerIdx: i } });
      s.feed({ type: 'llm_thinking', payload: { playerIdx: i, playerName: name, budgetMs: 45000, elapsedMs: 0 } });
      s.feed({ type: 'llm_action', payload: { playerIdx: i, playerName: name, action: 'CALL', amount: l.currentBet || 10, reason } });
    }, 2);
  }, LONG_REASON);
  await p.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 });
  return p;
};
// Ms from now until fn(page) holds (polled each frame), or null after `ms`; and whether the reason was still typing then.
const WITHIN_MS = +(process.env.WITHIN_MS || 2500);
// With `hash`, that hash is set first, and the time counts from it.
const within = (p, fn, ms, hash = null) => p.evaluate((src, ms, hash) => new Promise(res => {
  const f = new Function(`return (${src})()`), t0 = performance.now();
  if (hash) location.hash = hash;
  // TypewriterText's span: the typed part and its cursor (a full copy of the words elsewhere, for sizing, does not count).
  const typing = () => [...document.querySelectorAll('span')].some(e => e.textContent.startsWith('Qzstart') && e.textContent.endsWith('▌'));
  const tick = () => { const dt = performance.now() - t0; if (f()) res({ ms: Math.round(dt), typing: typing() }); else if (dt > ms) res({ ms: null, typing: typing() }); else requestAnimationFrame(tick); };
  tick();
}), fn.toString(), ms, hash);
group(() => check('stats-while-typing', 'While a long reason types (pace 1, from the first state the page gets): at 390x844 (touch) a swipe to Trends shows the stats, a jump to About shows About, and a model opens its drawer, each within 2 s; at 1440x900 the stats overview shows within 2 s of the page\'s first typed character, and a model\'s drawer within 2 s of its open', async () => {
  const bad = [], seen = [];
  const started = p => p.waitForFunction(() => [...document.querySelectorAll('span')].some(e => e.textContent.startsWith('Qzstart') && e.textContent.endsWith('▌')), { timeout: 60000 }).then(() => true, () => false);
  const judge = (what, r) => {
    seen.push(`${what} ${r.ms === null ? 'never' : `${r.ms}ms`}`);
    if (r.ms === null || r.ms > 2000) bad.push(`${what}: ${r.ms === null ? 'not shown in 2 s' : `${r.ms}ms`}`);
    else if (!r.typing) bad.push(`${what}: the reason had stopped typing (nothing tested)`);
  };
  // The stats show once the Trends chart has drawn a line, in a plot at least 100x50 that nothing hides (display, visibility,
  // opacity under 0.5 on it or an ancestor). Not #race-panel alone: that is also the blank tile or card standing in until
  // the chart's part is in, so the check passed with no stats on screen.
  const statsShown = () => [...document.querySelectorAll('#race-panel [data-plot] svg')].some(s => {
    const r = s.getBoundingClientRect();
    if (r.width < 100 || r.height < 50) return false;
    for (let e = s; e; e = e.parentElement) { const c = getComputedStyle(e); if (c.display === 'none' || c.visibility === 'hidden' || +c.opacity < 0.5) return false; }
    return [...s.querySelectorAll('path')].some(q => (q.getAttribute('d') || '').length > 20);
  });
  const aboutShown = () => (document.getElementById('about')?.innerText ?? '').length > 200;
  const drawerShown = () => !!document.querySelector('dialog[open]');
  const modelHash = p => p.evaluate(() => document.querySelector('a[href^="#model="]')?.getAttribute('href').slice(1) ?? null);
  // Phone: a swipe to Trends.
  let p = await typingFromLoad(390, 844, { touch: true });
  if (!(await started(p))) bad.push('390x844: the reason never started typing');
  else {
    await sleep(500);
    await goto(p, 'race');
    judge('390x844 Trends', await within(p, statsShown, WITHIN_MS));
    const h = await modelHash(p);
    if (h) judge('390x844 drawer', await within(p, drawerShown, WITHIN_MS, h)); else bad.push('390x844: no model link');
  }
  await p.close();
  // Phone: a jump to About.
  p = await typingFromLoad(390, 844, { touch: true });
  if (await started(p)) { await sleep(500); await goto(p, 'about'); judge('390x844 About', await within(p, aboutShown, WITHIN_MS)); }
  else bad.push('390x844 (About): the reason never started typing');
  await p.close();
  // Desktop: the overview mounts at load, as the reason starts typing.
  p = await typingFromLoad(1440, 900);
  if (await started(p)) {
    judge('1440x900 overview', await within(p, statsShown, WITHIN_MS));
    const h = await modelHash(p);
    if (h) judge('1440x900 drawer', await within(p, drawerShown, WITHIN_MS, h)); else bad.push('1440x900: no model link');
  } else bad.push('1440x900: the reason never started typing');
  await p.close();
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : seen.join(', ') };
}));

// Review 3, findings 2 and 17: the stats and the model drawer load their code on demand; a chunk that fails (a deploy
// replaced it, the phone went offline) must never replace the page. Every script requested after the page has loaded
// fails; the viewer swipes to Trends and taps a model: the table stays, nothing says the page failed. Then the network
// is back, and the next gesture loads the stats, the next model tap opens its drawer.
group(() => check('chunk-fail-keeps-table', 'At 390x844 (touch), with every script after load failing: a swipe to Trends and a model link leave the live table in place (no error screen); once the network is back, the next gesture shows the stats and the next model link its drawer', async () => {
  const p = await newPage(), bad = [];
  try {
    await p.emulate({ viewport: { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 1 }, userAgent: '' });
    let block = false, failed = 0;
    await p.setRequestInterception(true);
    p.on('request', r => { if (block && /\/_next\/static\/chunks\/.*\.js/.test(r.url())) { failed++; r.abort('internetdisconnected').catch(() => {}); } else r.continue().catch(() => {}); });
    await p.goto(BASE, { waitUntil: 'load', timeout: 120000 });
    await p.waitForFunction(() => document.querySelector('[data-oval] [data-seat]'), { timeout: 60000 });
    await sleep(2000);
    if (await p.evaluate(() => !!document.getElementById('race-panel'))) return { pass: false, detail: 'the stats mounted before any gesture (nothing tested)' };
    block = true;
    const hash = await p.evaluate(() => document.querySelector('a[href^="#model="]')?.getAttribute('href').slice(1) ?? null);
    const toRace = () => p.evaluate(() => { const e = document.getElementById('race'); if (e) window.scrollTo({ top: e.getBoundingClientRect().top + scrollY, behavior: 'instant' }); return !!e; });
    await toRace(); await sleep(3000);
    if (hash) { await p.evaluate(h => { location.hash = h; }, hash); await sleep(3000); }
    const r = await p.evaluate(() => ({
      seats: [...document.querySelectorAll('[data-oval] [data-seat]')].filter(e => e.getBoundingClientRect().width > 0).length,
      error: /client-side exception|couldn.t load|Application error/i.test(document.body.innerText),
      stats: !!document.getElementById('race-panel'), drawer: !!document.querySelector('dialog[open]'),
      note: [...document.querySelectorAll('p')].some(e => e.textContent.trim() === 'Stats did not load. Reload the page.' && e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().top < innerHeight && e.getBoundingClientRect().bottom > 0),
    }));
    if (!r.note) bad.push('Trends shows no line saying the stats did not load (review 4 #1)');
    if (!failed) bad.push('no script was asked for while blocked (nothing tested)');
    if (r.error) bad.push('an error screen replaced the page');
    if (!r.seats) bad.push('the table is gone');
    if (r.stats || r.drawer) bad.push(`the ${r.stats ? 'stats' : 'drawer'} showed with its script failing`);
    block = false;
    if (r.error || !r.seats) return { pass: false, detail: bad.join('; ') };
    await p.mouse.wheel({ deltaY: 0 }); await toRace();
    const back = await p.waitForFunction(() => document.getElementById('race-panel'), { timeout: 10000 }).then(() => true, () => false);
    if (!back) bad.push('the stats never showed once the network was back');
    if (hash) {
      await p.evaluate(() => { if (location.hash) history.replaceState(null, '', location.pathname); });
      await p.evaluate(h => { location.hash = h; }, hash);
      if (!(await p.waitForFunction(() => document.querySelector('dialog[open]'), { timeout: 10000 }).then(() => true, () => false))) bad.push('the drawer never opened once the network was back');
    } else bad.push('no model link');
    return { pass: !bad.length, detail: bad.length ? bad.join('; ') : `${failed} scripts failed: the table stayed (${r.seats} seats), no error screen; then the stats and the drawer showed` };
  } finally { await p.close(); }
}));

// Review 4, findings 1 and 2: a stats or drawer chunk that fails (a deploy replaced it) says so in one line, at least
// 11px, and on a desktop (no touch, no wheel, no key) a click on "Stats ↓" retries a stats load that failed at hydration.
group(() => check('chunk-fail-says-so', 'At 1440x900 with the stats and drawer scripts failing: the overview says "Stats did not load. Reload the page." and a model link "Model page did not load. Reload the page.", each one line of at least 11px, the drawer\'s gone within 8.5 s; once the network is back, a click on Stats ↓ alone shows the stats', async () => {
  const p = await newPage(), bad = [];
  try {
    await p.setViewport({ width: 1440, height: 900 });
    let first = null, failed = 0;
    await p.setRequestInterception(true);
    // The page's own scripts (those its HTML names) load; every chunk asked for later fails until `first` is cleared.
    p.on('request', r => {
      const u = r.url();
      if (first && /\/_next\/static\/chunks\/.*\.js/.test(u) && !first.has(new URL(u).pathname)) { failed++; r.abort('internetdisconnected').catch(() => {}); }
      else r.continue().catch(() => {});
    });
    p.on('response', async r => { if (r.url() === `${BASE}/` && !first) { const html = await r.text().catch(() => ''); first = new Set([...html.matchAll(/\/_next\/static\/chunks\/[^"' ]+\.js/g)].map(m => m[0])); } });
    first = null;
    await p.goto(BASE, { waitUntil: 'load', timeout: 120000 });
    await p.waitForFunction(() => document.querySelector('[data-seat]'), { timeout: 60000 });
    await sleep(4000);
    const line = text => p.evaluate(t => {
      const e = [...document.querySelectorAll('p')].find(x => x.textContent.trim() === t && x.getBoundingClientRect().width > 0 && x.getBoundingClientRect().bottom > 0 && x.getBoundingClientRect().top < innerHeight);
      if (!e) return null;
      const b = e.getBoundingClientRect(), cs = getComputedStyle(e), lh = parseFloat(cs.lineHeight);
      return { px: parseFloat(cs.fontSize), lines: Math.round((b.height - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom)) / lh), inside: b.left >= 0 && b.right <= innerWidth };
    }, text);
    if (await p.evaluate(() => !!document.getElementById('race-panel'))) return { pass: false, detail: 'the stats mounted with their script failing (nothing tested)' };
    const pill = () => p.evaluate(() => { const b = [...document.querySelectorAll('button')].find(e => /^Stats\s*↓?$/.test(e.textContent.trim()) && e.getBoundingClientRect().width > 0)?.getBoundingClientRect(); return b && [b.left + b.width / 2, b.top + b.height / 2]; });
    const at = await pill();
    if (!at) return { pass: false, detail: 'no Stats ↓ button' };
    await p.mouse.click(at[0], at[1]); await sleep(2500);
    const statsLine = await line('Stats did not load. Reload the page.');
    if (!statsLine) bad.push('the overview shows no line saying the stats did not load');
    else if (statsLine.px < 11 || statsLine.lines !== 1 || !statsLine.inside) bad.push(`the stats line is ${statsLine.px}px, ${statsLine.lines} lines${statsLine.inside ? '' : ', cut by the window'}`);
    // A desktop table has no model links before the stats load: a seat's model, opened as its link would.
    const hash = await p.evaluate(() => { const n = [...document.querySelectorAll('[data-seat] img[alt$=" logo"]')].find(e => e.getBoundingClientRect().width > 0)?.alt.replace(/ logo$/, ''); return n ? `model=${n.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}` : null; });
    if (!hash) bad.push('no seat model on the page (the drawer line not tested)');
    if (hash) {
      await p.evaluate(h => { location.hash = h; }, hash); await sleep(2500);
      const drawerLine = await line('Model page did not load. Reload the page.');
      if (!drawerLine) bad.push('a model link that failed to load says nothing');
      else if (drawerLine.px < 11 || drawerLine.lines !== 1 || !drawerLine.inside) bad.push(`the drawer line is ${drawerLine.px}px, ${drawerLine.lines} lines`);
      // Review 5, finding 5: the line is fixed over the top seat (a phone's) and the title; it goes on its own after a
      // few seconds, with no tap, not only on a reload.
      if (drawerLine) {
        await sleep(6000);
        if (await line('Model page did not load. Reload the page.')) bad.push('the drawer line was still up 8.5 s later, with no tap');
      }
    }
    if (!failed) bad.push('no script was asked for while blocked (nothing tested)');
    // The network is back: back to the table by script, then one click on Stats ↓ (a pointerdown, no wheel or key).
    first = null; await p.setRequestInterception(false);
    await p.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' })); await sleep(1500);
    const at2 = await pill();
    if (at2) await p.mouse.click(at2[0], at2[1]);
    const back = await p.waitForFunction(() => document.getElementById('race-panel'), { timeout: 10000 }).then(() => true, () => false);
    if (!back) bad.push('a click on Stats ↓ never loaded the stats once the network was back');
    return { pass: !bad.length, detail: bad.length ? bad.join('; ') : `${failed} scripts failed: both lines showed (${statsLine.px}px, one line); a click then loaded the stats` };
  } finally { await p.close(); }
}));

// Review 3, finding 3: a viewer who scrolled before the page's scripts ran (a slow load, or a restored scroll) stays
// where they are when the stats mount; KeepScroll's last position started at 0 and put them back on the table.
group(() => check('early-scroll-kept', 'At 390x844 (touch), a viewer who scrolls to Profits & Losses before the scripts run is still there after the page hydrates and the stats mount', async () => {
  const p = await newPage();
  try {
    await p.emulate({ viewport: { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 1 }, userAgent: '' });
    let hold = true;
    await p.setRequestInterception(true);
    p.on('request', r => { if (hold && /\/_next\/static\/chunks\/.*\.js/.test(r.url())) { const t = setInterval(() => { if (!hold) { clearInterval(t); r.continue().catch(() => {}); } }, 50); } else r.continue().catch(() => {}); });
    await p.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await sleep(1500);
    const y0 = await p.evaluate(() => { const e = document.getElementById('phone-stats') ?? document.getElementById('race'); window.scrollTo({ top: e.getBoundingClientRect().top + scrollY, behavior: 'instant' }); return scrollY; });
    await sleep(300);
    const y1 = await p.evaluate(() => scrollY);
    hold = false;
    const mounted = await p.waitForFunction(() => document.getElementById('race-panel'), { timeout: 30000 }).then(() => true, () => false);
    await sleep(1500);
    const y2 = await p.evaluate(() => scrollY);
    if (y1 < 300) return { pass: false, detail: `the early scroll did not hold (${y0} asked, ${y1})` };
    if (!mounted) return { pass: false, detail: 'the stats never mounted' };
    return { pass: Math.abs(y2 - y1) < 50, detail: `scrolled to ${y1}px before the scripts ran; ${y2}px once the stats mounted` };
  } finally { await p.close(); }
}));

// The engine's clock and next-hand countdown, against the page's, after a load on a 4x-throttled CPU: the state comes in
// the inline stream's queue (as a mid-turn or between-hands load does) at a time this records (Date.now()), and each
// value the page then shows is compared with the engine's at that moment: a turn of 45 s with 3 s already run, a deal
// 9 s away. Each value is read as it changes (a MutationObserver), so it is exact, not up to a tick late.
group(() => check('clock-after-load', 'Loaded mid-turn and between hands at 1440x900 on a 4x-throttled CPU, the shot clock and "Next hand in Ns" each show the engine\'s whole seconds left (counted from when its message arrived), never more', async () => {
  const bad = [], seen = [];
  for (const kind of ['clock', 'countdown']) {
    const p = await newPage(); await p.setViewport({ width: 1440, height: 900 });
    const cdp = await p.createCDPSession(); await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    // A slow phone's network too: the page's scripts come 1.5 s late, so it hydrates seconds after the engine's state
    // is in (the inline stream is not delayed).
    await p.setRequestInterception(true);
    p.on('request', r => { if (/\/_next\/static\/chunks\/.*\.js/.test(r.url())) setTimeout(() => r.continue().catch(() => {}), 1500); else r.continue().catch(() => {}); });
    await scriptStream(p);
    await p.evaluateOnNewDocument(kind => {
      const iv = setInterval(() => {
        const s = window.__stream; if (!s?.last || !s.feed) return;
        clearInterval(iv);
        const l = s.last, i = Math.max(0, l.players.findIndex(q => q.status === 'active'));
        s.scripted = true;
        s.feed({ type: 'table_notice', payload: { kind: '', message: '' } });
        if (kind === 'clock') {
          s.feed({ type: 'game_state', payload: { ...l, street: l.street === 'complete' ? 'flop' : l.street, winners: undefined, nextHandInMs: undefined, currentPlayerIdx: i } });
          s.feed({ type: 'llm_thinking', payload: { playerIdx: i, playerName: l.players[i].name, budgetMs: 45000, elapsedMs: 3000 } });
          window.__engineEnd = Date.now() + 42000;
        } else {
          s.feed({ type: 'game_state', payload: { ...l, street: 'complete', nextHandInMs: 9000, currentPlayerIdx: -1, winners: [{ playerIdx: i, amount: l.pot || 15, handType: 'Pair', handDesc: 'Pair of Kings', eligiblePlayers: [i], potNumber: 1 }] } });
          window.__engineEnd = Date.now() + 9000;
        }
        window.__shown = [];
        const read = () => {
          const e = kind === 'clock' ? document.querySelector('[data-clock]') : [...document.querySelectorAll('span')].find(x => /^Next hand in \d+s$/.test(x.textContent.trim()) && x.getBoundingClientRect().width > 0);
          const v = e && (kind === 'clock' ? (e.closest('.invisible') ? null : +e.textContent.replace(/\D/g, '')) : +e.textContent.replace(/\D/g, ''));
          const last = window.__shown.at(-1);
          if (v != null && (!last || last.v !== v)) window.__shown.push({ v, at: Date.now() });
        };
        new MutationObserver(read).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
      }, 2);
      window.__long = [];
      try { new PerformanceObserver(l => { for (const e of l.getEntries()) window.__long.push([Math.round(e.startTime + performance.timeOrigin), Math.round(e.duration)]); }).observe({ type: 'longtask', buffered: true }); } catch {}
    }, kind);
    await p.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await sleep(kind === 'clock' ? 8000 : 6000);
    // Read once more at the end, so the last value is judged for as long as it stayed on screen too.
    const r = await p.evaluate(kind => {
      const e = kind === 'clock' ? document.querySelector('[data-clock]') : [...document.querySelectorAll('span')].find(x => /^Next hand in \d+s$/.test(x.textContent.trim()) && x.getBoundingClientRect().width > 0);
      const v = e && !(kind === 'clock' && e.closest('.invisible')) ? +e.textContent.replace(/\D/g, '') : null;
      return { end: window.__engineEnd, shown: window.__shown ?? [], now: Date.now(), v };
    }, kind);
    if (!r.end || !r.shown.length) { bad.push(`${kind}: ${r.end ? 'never shown' : 'the state never came in'}`); await p.close(); continue; }
    // Engine's whole seconds left at the moment shown. 300 ms of slack: the observer reads a change only once the task
    // that made it ends, and a 4x-throttled main thread's tasks (the hydration, the stats' mount) last that long.
    const off = r.shown.map(s => ({ v: s.v, eng: Math.ceil((r.end - s.at) / 1000), eng2: Math.ceil((r.end - s.at + 300) / 1000) }));
    const high = off.filter(o => o.v > o.eng2);
    const low = off.filter(o => o.v < o.eng - 1);
    // And each value for as long as it stayed: when the next replaced it (or at the final read), the engine must still
    // have had that second (300 ms of slack), and the next value is the following second, none skipped (review 4 #9).
    const stay = r.shown.map((a, n) => ({ v: a.v, until: n + 1 < r.shown.length ? r.shown[n + 1].at : r.now, next: n + 1 < r.shown.length ? r.shown[n + 1].v : r.v }));
    const stale = stay.filter(o => o.v > Math.ceil((r.end - o.until + 300) / 1000));
    const skipped = stay.filter(o => o.next != null && o.next < o.v - 1 && o.v > 1);
    seen.push(`${kind} ${off.slice(0, 4).map(o => `${o.v}/${o.eng}`).join(' ')}`);
    if (process.env.DEBUG_CLOCK) console.log(kind, r.end, JSON.stringify(r.shown.map(s => [s.v, r.end - s.at])), JSON.stringify((await p.evaluate(() => window.__long)).map(([t, d]) => [r.end - t, d])));
    if (high.length) bad.push(`${kind} reads more than the engine: ${high.slice(0, 3).map(o => `${o.v}s shown, ${o.eng}s left`).join(', ')}`);
    if (low.length) bad.push(`${kind} reads far less than the engine: ${low.slice(0, 3).map(o => `${o.v}s shown, ${o.eng}s left`).join(', ')}`);
    if (stale.length) bad.push(`${kind} stays past its second: ${stale.slice(0, 3).map(o => `${o.v}s still shown with ${Math.ceil((r.end - o.until) / 1000)}s left`).join(', ')}`);
    if (skipped.length) bad.push(`${kind} skips a second: ${skipped.slice(0, 3).map(o => `${o.v}s then ${o.next}s`).join(', ')}`);
    if (r.v == null) bad.push(`${kind}: not shown at the end of the window`);
    await p.close();
  }
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : `shown/engine: ${seen.join('; ')}` };
}));

// The shot clock stops at the move and holds the time left then; the next turn's clock then counts from its own
// arrival and never jumps back up (review 4 #3: a tick timer outlived its effect and flickered the next turn's figure).
// At 1440x900 on a 4x-throttled CPU, three turns, the first while the stats still mount after the load (their render
// held stream updates back). Each move comes 40 ms before a whole-second edge of its clock and is followed by a 250 ms
// task over that edge, so the clock's timer for that edge is due while the move's update still waits.
// Review 5, finding 0: the code loaded after the page's (the stats' chunks) is held until the first turn's clock runs, so
// the stats' transition render is in progress when that turn's move arrives (it holds the move's commit back); no value
// below the hold may show after the move. Finding 6: the figure on screen through the hold, read just before the next
// turn, must be the held one (the commit draws it before move+550, which the rule on changes does not see).
// The hold in clock-stops-at-move and countdown-follows-deal must hold the stats (review 7, R7-10: a count of held chunks
// passed while testing nothing when the stats came in statically and some other lazy chunk was held). At the release the
// stats' stand-in (StatsHold: .stats-room with no #race-panel) must still be on the page, and StatsSections (#race-panel)
// must mount after the release and before the end of the first turn's (deal's) window.
const watchStatsMount = p => p.evaluate(() => {
  window.__statsAt = null;
  if (document.querySelector('#race-panel')) { window.__statsAt = -1; return; } // already there before the hold's release
  const mo = new MutationObserver(() => { if (document.querySelector('#race-panel')) { window.__statsAt = Date.now(); mo.disconnect(); } });
  mo.observe(document, { subtree: true, childList: true });
});
async function statsHoldWhy(p, heldN, end) {
  const { hold, statsAt } = await p.evaluate(() => ({ hold: window.__holdState ?? null, statsAt: window.__statsAt }));
  if (!heldN) return `${heldN ?? 'no'} chunks held`;
  if (!hold) return `${heldN} chunks held, never released`;
  if (!hold.standIn || statsAt === -1) return `${heldN} chunks held, but the stats were already mounted at the release`;
  if (!statsAt || statsAt < hold.at) return `${heldN} chunks held, but the stats never mounted after the release`;
  if (end && statsAt > end) return `${heldN} chunks held, but the stats mounted ${statsAt - hold.at} ms after the release, past the window (${end - hold.at} ms)`;
  return null;
}

group(() => check('clock-stops-at-move', 'At 1440x900 on a 4x-throttled CPU, the shot clock holds the time left at the move for as long as the move shows, and the next turn\'s clock counts its own seconds down without a flicker back up', async () => {
  const p = await newPage(); await p.setViewport({ width: 1440, height: 900 });
  const bad = [], seen = [];
  let heldN = null; // the chunks the hold caught (review 6, R6-15: an empty hold tests nothing)
  const ends = []; // each turn's (deal's) window end: the stats must have mounted by the first one's (R7-10)
  try {
    const cdp = await p.createCDPSession(); await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    let held = [];
    await p.setRequestInterception(true);
    p.on('request', r => { if (held && r.initiator()?.type === 'script' && /\/_next\/static\/chunks\/.*\.js/.test(r.url())) held.push(r); else r.continue().catch(() => {}); });
    await p.exposeFunction('__releaseChunks', () => { const h = held || []; held = null; heldN = h.length; for (const r of h) r.continue().catch(() => {}); return h.length; });
    await scriptStream(p);
    await p.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await p.waitForFunction(() => window.__stream?.last?.players?.length && window.__stream.feed && document.querySelector('[data-clock]'), { timeout: 120000 });
    await watchStatsMount(p);
    await p.evaluate(() => {
      window.__shown = [];
      const read = () => {
        const c = document.querySelector('[data-clock]'), v = c && !c.closest('.invisible') ? parseInt(c.textContent, 10) : null;
        const last = window.__shown.at(-1);
        if (!last || last.v !== v) window.__shown.push({ v, at: Date.now() });
      };
      new MutationObserver(read).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
    });
    for (let k = 0; k < 3; k++) {
      // A turn: 45 s, none run. The move 40 ms before the clock's 3 s edge, then a long task over the edge.
      const r = await p.evaluate(k => new Promise(done => {
        const s = window.__stream, l = s.last, i = Math.max(0, l.players.findIndex(q => q.status === 'active'));
        s.scripted = true;
        const t0 = Date.now();
        s.feed({ type: 'llm_thinking', payload: { turn: 100 + 2 * k, playerIdx: i, playerName: l.players[i].name, budgetMs: 45000, elapsedMs: 0 } });
        // The first turn: the stats' code comes 260 ms before the move, so their mount's render runs over it (at 1,700 or
        // 2,300 ms it was done before the move; 2,600 to 2,850 caught it on the base build every time).
        if (k === 0) setTimeout(() => { window.__holdState = { standIn: !!document.querySelector('.stats-room') && !document.querySelector('#race-panel'), at: Date.now() }; window.__releaseChunks(); }, 2700);
        setTimeout(() => {
          const move = Date.now();
          s.feed({ type: 'llm_action', payload: { turn: 100 + 2 * k, playerIdx: i, playerName: l.players[i].name, action: 'CALL', amount: 10, reason: 'Calling.' } });
          while (Date.now() - move < 250);
          setTimeout(() => {
            // The figure on screen through the hold, just before the next turn.
            const c0 = document.querySelector('[data-clock]'), hold = c0 && !c0.closest('.invisible') ? parseInt(c0.textContent, 10) : null;
            // The next turn: 30 s, none run.
            const t1 = Date.now(), j = (i + 1) % l.players.length;
            s.feed({ type: 'llm_thinking', payload: { turn: 101 + 2 * k, playerIdx: j, playerName: l.players[j].name, budgetMs: 30000, elapsedMs: 0 } });
            setTimeout(() => {
              const c = document.querySelector('[data-clock]');
              done({ t0, move, t1, hold, end: Date.now(), last: c && !c.closest('.invisible') ? parseInt(c.textContent, 10) : null });
            }, 3500);
          }, 3000);
        }, 2960 - (Date.now() - t0));
      }), k);
      ends.push(r.t1);
      const shown = await p.evaluate(() => window.__shown.splice(0));
      const held = Math.ceil((45000 - (r.move - r.t0)) / 1000);
      // After the move's commit (the long task, then 300 ms of slack on a 4x CPU) until the next turn: the held value only.
      const during = shown.filter(x => x.at > r.move + 550 && x.at < r.t1);
      const moved = during.filter(x => x.v !== held);
      // Any value below the hold once the move has arrived: a second the engine never had (finding 0).
      const below = shown.filter(x => x.at > r.move && x.at < r.t1 && x.v !== null && x.v < held);
      // The next turn: each value its engine's whole seconds left (300 ms slack), never back up.
      const next = shown.filter(x => x.at >= r.t1 && x.v !== null);
      const eng = at => Math.ceil((30000 - (at - r.t1)) / 1000);
      const high = next.filter(x => x.v > Math.ceil((30000 - (x.at - r.t1) + 300) / 1000) || x.v < eng(x.at) - 1);
      const up = next.filter((x, n) => n > 0 && x.v > next[n - 1].v);
      const lastBad = r.last === null || r.last > Math.ceil((30000 - (r.end - r.t1) + 300) / 1000) || r.last < eng(r.end) - 1;
      seen.push(`turn ${k + 1}: held ${held} (shown ${r.hold}), then ${next.map(x => x.v).join(' ')}`);
      if (below.length) bad.push(`turn ${k + 1}: after the move (${held}s left) the clock counted on: ${below.slice(0, 4).map(x => `${x.v}s at +${x.at - r.move} ms`).join(', ')}`);
      if (r.hold !== held) bad.push(`turn ${k + 1}: ${r.hold ?? 'no clock'} shown through the hold, not the ${held}s left at the move`);
      if (moved.length) bad.push(`turn ${k + 1}: after the move (${held}s left) the clock showed ${moved.slice(0, 4).map(x => `${x.v}s at +${x.at - r.move} ms`).join(', ')}`);
      if (high.length) bad.push(`turn ${k + 2}: ${high.slice(0, 3).map(x => `${x.v}s shown with ${eng(x.at)}s left`).join(', ')}`);
      if (up.length) bad.push(`turn ${k + 2}: the clock went back up (${next.map(x => x.v).join(' ')})`);
      if (lastBad) bad.push(`turn ${k + 2}: ${r.last ?? 'no clock'} shown at the end with ${eng(r.end)}s left`);
    }
    const why = await statsHoldWhy(p, heldN, ends[0]);
    if (why) bad.unshift(`nothing held (nothing tested): ${why} for the first turn`);
  } finally { await p.close(); }
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : `${seen.join('; ')}; ${heldN} chunks held` };
}));

// Review 5, finding 9 (review 4 #4's guard): a state that moves the next deal (an outage notice's 180 s) while "Next hand
// in Ns" counts must move the figure to the new deal at once and for good: no value of the old deal's after it arrived
// (a countdown chain that outlived its effect alternated between the two). The new state comes at the end of a 260 ms
// task over a whole-second edge of the old countdown, so the old timer is due while the state waits.
group(() => check('countdown-follows-deal', 'At 1440x900 on a 4x-throttled CPU, a state that moves the next deal while "Next hand in Ns" counts shows the new deal\'s whole seconds from then on, never the old deal\'s again', async () => {
  const p = await newPage(); await p.setViewport({ width: 1440, height: 900 });
  const bad = [], seen = [];
  let heldN = null; // the chunks the hold caught (review 6, R6-15: an empty hold tests nothing)
  const ends = []; // each turn's (deal's) window end: the stats must have mounted by the first one's (R7-10)
  try {
    const cdp = await p.createCDPSession(); await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    // The stats' code is held until the first deal moves, so their mount's transition render holds the new state back
    // while the old countdown's timer comes due (as clock-stops-at-move).
    let held = [];
    await p.setRequestInterception(true);
    p.on('request', r => { if (held && r.initiator()?.type === 'script' && /\/_next\/static\/chunks\/.*\.js/.test(r.url())) held.push(r); else r.continue().catch(() => {}); });
    await p.exposeFunction('__releaseChunks', () => { const h = held || []; held = null; heldN = h.length; for (const r of h) r.continue().catch(() => {}); return h.length; });
    await scriptStream(p);
    await p.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await p.waitForFunction(() => window.__stream?.last?.players?.length && window.__stream.feed && document.querySelector('[data-seat]'), { timeout: 120000 });
    await watchStatsMount(p);
    await sleep(3000);
    for (let k = 0; k < 2; k++) {
      const r = await p.evaluate(k => new Promise(done => {
        const s = window.__stream, l = s.last, i = Math.max(0, l.players.findIndex(q => q.status === 'active'));
        s.scripted = true;
        const shown = [];
        const read = () => {
          const e = [...document.querySelectorAll('span')].find(x => /^Next hand in \d+s$/.test(x.textContent.trim()) && x.getBoundingClientRect().width > 0 && getComputedStyle(x).visibility !== 'hidden');
          const v = e ? +e.textContent.replace(/\D/g, '') : null, last = shown.at(-1);
          if (!last || last.v !== v) shown.push({ v, at: Date.now() });
        };
        const mo = new MutationObserver(read); mo.observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
        const end = { ...l, street: 'complete', currentPlayerIdx: -1, winners: [{ playerIdx: i, amount: l.pot || 15, handType: 'Pair', handDesc: 'Pair of Kings', eligiblePlayers: [i], potNumber: 1 }] };
        s.feed({ type: 'table_notice', payload: { kind: '', message: '' } });
        const t0 = Date.now();
        s.feed({ type: 'game_state', payload: { ...end, nextHandInMs: 7000 } });
        // A long task over the old countdown's 4 s edge (3 s after its state), and at its end the outage notice and its
        // state, 180 s to the deal: the old countdown's timer is then due before the new state is rendered.
        if (k === 0) setTimeout(() => { window.__holdState = { standIn: !!document.querySelector('.stats-room') && !document.querySelector('#race-panel'), at: Date.now() }; window.__releaseChunks(); }, 2700);
        setTimeout(() => {
          const moved = Date.now();
          s.feed({ type: 'table_notice', payload: { kind: 'outage', message: 'The models are not answering. The next hand waits.' } });
          s.feed({ type: 'game_state', payload: { ...end, nextHandInMs: 180000 } });
          while (Date.now() - moved < 250);
          setTimeout(() => { mo.disconnect(); read(); done({ t0, moved, shown }); }, 4000);
        }, 2960 - (Date.now() - t0));
      }), k);
      ends.push(r.moved + 4000);
      const oldAt = at => Math.ceil((7000 - (at - r.t0)) / 1000), newAt = at => Math.ceil((180000 - (at - r.moved)) / 1000);
      const after = r.shown.filter(x => x.at > r.moved && x.v !== null);
      const wrong = after.filter(x => x.v !== newAt(x.at) && x.v !== Math.ceil((180000 - (x.at - r.moved) + 300) / 1000));
      const old = after.filter(x => x.v <= 7);
      seen.push(`${k + 1}: ${r.shown.map(x => x.v).join(' ')}`);
      if (!after.length) bad.push(`${k + 1}: no countdown shown after the deal moved (${r.shown.map(x => x.v).join(' ')})`);
      if (old.length) bad.push(`${k + 1}: the old deal's countdown after the deal moved: ${old.slice(0, 4).map(x => `${x.v}s at +${x.at - r.moved} ms (old ${oldAt(x.at)}s, new ${newAt(x.at)}s)`).join(', ')}`);
      else if (wrong.length) bad.push(`${k + 1}: ${wrong.slice(0, 3).map(x => `${x.v}s shown with ${newAt(x.at)}s to the deal`).join(', ')}`);
    }
    const why = await statsHoldWhy(p, heldN, ends[0]);
    if (why) bad.unshift(`nothing held (nothing tested): ${why} for the first deal`);
  } finally { await p.close(); }
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : `values shown: ${seen.join('; ')}; ${heldN} chunks held` };
}));

// Phone draft A (/a) by touch (owner, 2026-11-22: tapping into the stats "flickers, it doesn't even work"). The tab bar
// marks the part shown, and each tab lands on its part in one jump: a smooth scroll from the table to About showed every
// window between, a flash of each. The screens crossing the middle of the window are read every frame.
const tapTab = async (p, tab) => {
  const t = await p.evaluate(tab => { const b = [...document.querySelectorAll('nav[aria-label=Sections] button')].find(e => e.textContent.trim() === tab).getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; }, tab);
  await p.touchscreen.tap(t[0], t[1]);
};
const phoneA = async (w, h, query = '') => {
  const p = await newPage();
  await p.emulate({ viewport: { width: w, height: h, isMobile: true, hasTouch: true, deviceScaleFactor: 1 }, userAgent: (await browser.userAgent()) });
  await p.goto(`${BASE}/a${query}`, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await p.waitForFunction(() => document.querySelector('[data-a-table]') && document.querySelector('#stats [data-mac-overview], #race'), { timeout: 90000 }).catch(() => {});
  await sleep(2500);
  return p;
};
group(() => check('phone-a-tabs', 'On /a at 390x844 and 430x932 (touch), the tab bar marks Table while the table shows; Stats lands on the stats overview, then About on About, then Table on the table\'s top, each in one jump (no window between crosses the middle of the screen) and each marking its own tab', async () => {
  const bad = [], seen = [];
  for (const [w, h] of [[390, 844], [430, 932]]) {
    const size = `${w}x${h}`, p = await phoneA(w, h);
    try {
      const current = () => p.evaluate(() => document.querySelector('nav[aria-label=Sections] [aria-current=page]')?.textContent.trim() ?? 'none');
      const first = await current();
      if (first !== 'Table') bad.push(`${size}: on load ${first} marked`);
      for (const [tab, want] of [['Stats', 'stats'], ['About', 'about'], ['Table', null]]) {
        await p.evaluate(() => {
          window.__mids = [];
          const loop = () => {
            const m = innerHeight / 2, s = [...document.querySelectorAll('[data-screen]')].find(e => { const b = e.getBoundingClientRect(); return b.height && b.top <= m && b.bottom > m; });
            window.__mids.push(s?.id || 'table');
            if (window.__mids.length < 120) requestAnimationFrame(loop);
          };
          requestAnimationFrame(loop);
        });
        await tapTab(p, tab); await sleep(2000);
        const r = await p.evaluate(want => ({ y: Math.round(scrollY), top: want ? Math.round(document.getElementById(want).getBoundingClientRect().top) : null, mids: window.__mids.filter((x, i, a) => x !== a[i - 1]) }), want);
        const now = await current();
        seen.push(`${size} ${tab}: ${r.mids.join('>')}`);
        if (want ? Math.abs(r.top) > 2 : r.y !== 0) bad.push(`${size}: ${tab} left the page at ${want ? `#${want} ${r.top}px from the top` : `y ${r.y}`}`);
        if (now !== tab) bad.push(`${size}: after ${tab}, ${now} marked`);
        if (r.mids.length > 2) bad.push(`${size}: ${tab} passed ${r.mids.slice(1, -1).join(', ')}`);
      }
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : seen.join(' | ') };
}));
// A phone keeps :hover on what was last tapped: a Profiles row tapped to compare and tapped again stayed lifted, grey and
// shadowed. The lift is for a pointer that hovers; a mouse still gets it.
group(() => check('phone-rows-no-sticky-hover', 'At 390x844 (touch) on /a, a Profiles row tapped to compare and tapped again is left as it was (no lift, no shadow), though the phone still reports :hover on it; at 1440x900 with a mouse, a hovered stats row still lifts', async () => {
  const bad = [], seen = [];
  const p = await phoneA(390, 844);
  try {
    await p.evaluate(() => { window.dispatchEvent(new CustomEvent('tileopen', { detail: 'stats-table' })); });
    await sleep(300);
    await p.evaluate(() => window.scrollTo({ top: document.getElementById('stats-table').getBoundingClientRect().top + scrollY, behavior: 'instant' }));
    await p.waitForFunction(() => [...document.querySelectorAll('#stats-panel tr.lift')].some(e => e.getBoundingClientRect().height), { timeout: 30000 }).catch(() => {});
    await sleep(1200);
    const at = await p.evaluate(() => { const b = [...document.querySelectorAll('#stats-panel tr.lift')].find(e => e.getBoundingClientRect().height)?.getBoundingClientRect(); return b && [(Math.max(b.left, 0) + Math.min(b.right, innerWidth)) / 2, b.top + b.height / 2]; });
    if (!at) bad.push('390x844: no Profiles row');
    else {
      for (let i = 0; i < 2; i++) { await p.touchscreen.tap(at[0], at[1]); await sleep(700); }
      const r = await p.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y)?.closest('tr.lift'); const cs = e && getComputedStyle(e); return e && { coarse: matchMedia('(pointer: coarse)').matches, hover: e.matches(':hover'), tf: cs.transform, sh: cs.boxShadow }; }, at);
      seen.push(`390x844: hover ${r?.hover}, transform ${r?.tf}, shadow ${r?.sh}`);
      if (!r) bad.push('390x844: the tapped row is gone');
      // Without a coarse pointer keeping :hover on the row, the check could not see the defect at all.
      else if (!r.coarse || !r.hover) bad.push(`390x844: no sticky :hover to test (coarse ${r.coarse}, hover ${r.hover})`);
      else if (r.tf !== 'none' || r.sh !== 'none') bad.push(`390x844: the row tapped twice is left lifted (transform ${r.tf}, shadow ${r.sh})`);
    }
  } finally { await p.close(); }
  const d = await newPage();
  try {
    await d.setViewport({ width: 1440, height: 900 });
    await d.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await d.evaluate(() => window.scrollTo({ top: innerHeight, behavior: 'instant' }));
    await d.waitForFunction(() => [...document.querySelectorAll('.lift')].some(e => { const b = e.getBoundingClientRect(); return b.height && b.top > 0 && b.bottom < innerHeight; }), { timeout: 60000 }).catch(() => {});
    await sleep(1500);
    const at = await d.evaluate(() => { const b = [...document.querySelectorAll('.lift')].map(e => e.getBoundingClientRect()).find(b => b.height && b.top > 0 && b.bottom < innerHeight); return b && [b.left + b.width / 2, b.top + b.height / 2]; });
    if (!at) bad.push('1440x900: no stats row to hover');
    else {
      await d.mouse.move(at[0], at[1]); await sleep(400);
      const tf = await d.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y)?.closest('.lift'); return e ? getComputedStyle(e).transform : null; }, at);
      seen.push(`1440x900: hovered row transform ${tf}`);
      if (!tf || tf === 'none') bad.push(`1440x900: a hovered row does not lift (${tf})`);
    }
  } finally { await d.close(); }
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : seen.join(' | ') };
}));

// The owner's iPhone, 2026-11-22: draft A's table drawn "distorted and ugly as hell". CSS zoom shrank its font sizes with
// it, and an iPhone browser draws zoomed text bigger than the zoom (11px at 0.4 came out twice its boxes: names cut to one
// letter, badges sliced). The table is scaled as one picture instead: its drawn shape is its laid-out shape, no zoom.
group(() => check('phone-a-true-scale', 'On /a at 390x651 and 430x739 (touch), the table is the desktop table scaled as one picture: drawn, it fills its box at its laid-out 1000px shape, nothing in it is CSS-zoomed, every position badge\'s text sits inside its badge, and the page is no wider than the window', async () => {
  const bad = [], seen = [];
  for (const [w, h] of [[390, 651], [430, 739]]) {
    const size = `${w}x${h}`, p = await phoneA(w, h);
    try {
      const r = await p.evaluate(() => {
        const box = document.querySelector('[data-a-table]'), t = box?.firstElementChild;
        if (!t) return null;
        const b = box.getBoundingClientRect(), d = t.getBoundingClientRect(); // the box, and the table as drawn in it
        const zoomed = [t, ...t.querySelectorAll('*')].filter(e => getComputedStyle(e).zoom !== '1').length;
        const badges = [...t.querySelectorAll('[data-position]')].filter(e => e.getBoundingClientRect().height).map(e => {
          const g = document.createRange(); g.selectNodeContents(e);
          const o = e.getBoundingClientRect(), i = g.getBoundingClientRect();
          return { t: e.textContent, over: Math.max(o.top - i.top, i.bottom - o.bottom, o.left - i.left, i.right - o.right) };
        });
        return { drawn: d.height / d.width, laid: t.offsetHeight / t.offsetWidth, fills: Math.max(Math.abs(d.left - b.left), Math.abs(d.top - b.top), Math.abs(d.right - b.right), Math.abs(d.bottom - b.bottom)), zoomed, badges, wide: document.documentElement.scrollWidth - innerWidth };
      });
      if (!r) { bad.push(`${size}: no draft A table`); continue; }
      const out = r.badges.filter(x => x.over > 0.5);
      seen.push(`${size}: shape ${r.drawn.toFixed(3)} (laid out ${r.laid.toFixed(3)}), ${r.badges.length} badges inside`);
      if (Math.abs(r.drawn / r.laid - 1) > 0.005) bad.push(`${size}: drawn ${r.drawn.toFixed(3)} high per wide, laid out ${r.laid.toFixed(3)}`);
      if (r.fills > 0.5) bad.push(`${size}: the drawn table is ${r.fills.toFixed(1)}px off its box`);
      if (r.zoomed) bad.push(`${size}: ${r.zoomed} elements CSS-zoomed`);
      if (!r.badges.length) bad.push(`${size}: no position badges`);
      if (out.length) bad.push(`${size}: badge text outside its badge: ${out.slice(0, 3).map(x => `${x.t} by ${x.over.toFixed(1)}px`).join(', ')}`);
      if (r.wide > 0) bad.push(`${size}: page ${r.wide}px wider than the window`);
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : seen.join(' | ') };
}));
// The owner's iPhone, 2026-11-22: the landing fill's P&L ran under the tab bar. The checks before used the bare device
// sizes (430x932); a phone's browser bars take about a fifth of that. These are iPhones' browser viewports, bars shown.
// 2026-11-23: one thing in the fill, Trends' lines or (?fill=pnl) this session's P&L, never both.
const IPHONES = [[375, 629], [390, 651], [393, 659], [402, 681], [430, 739], [440, 763]];
group(() => check('phone-a-first-screen-fits', 'On /a, /a?fill=pnl and /a?fill=none at the iPhones\' browser viewports (375x629, 390x651, 393x659, 402x681, 430x739, 440x763, touch), the first screen ends above the tab bar: on /a and ?fill=pnl the fill starts under the table, ends 8-16px above the tab bar and holds one tile, Trends\' lines on /a at their design shape (W x H, never stretched) at the fill\'s top and Profits & Losses at ?fill=pnl with every seat\'s row whole inside it (name and figure), a tap on it showing the Trends card at the top of the window; at ?fill=none there is no fill and no top bar: the desktop\'s header (title, tagline on one line, Play, status row) drawn at 1000/819 of the table\'s scale right over the table (the Mac\'s size and distance at 1440x790), the table and the caption, centred between the screen\'s top and the tab bar (within 16px); the page is no wider than the window', async () => {
  const bad = [], seen = [];
  for (const query of ['', '?fill=pnl', '?fill=none']) for (const [w, h] of IPHONES) {
    const size = `${query || '/a'} ${w}x${h}`, p = await phoneA(w, h, query);
    try {
      const r = await p.evaluate(() => {
        const rect = s => document.querySelector(s)?.getBoundingClientRect();
        const t = rect('[data-a-table]'), f = rect('[data-landing-fill]'), nav = rect('nav[aria-label=Sections]');
        const fill = document.querySelector('[data-landing-fill]'), tiles = [...fill?.children ?? []].map(e => e.getBoundingClientRect());
        const tile = fill?.firstElementChild?.getBoundingClientRect();
        // Trends' lines: their box's shape (the aspect box around LandingChart).
        const shape = fill?.querySelector('[style*="aspect-ratio"]')?.getBoundingClientRect();
        // P&L's rows: each one's name and figure inside the tile, the name whole (FitName picks a form that fits).
        const rows = [...fill?.querySelectorAll('li') ?? []].map(li => { const b = li.getBoundingClientRect(), n = li.querySelector('[data-chips]')?.getBoundingClientRect(); return { in: tile && b.top >= tile.top - 0.5 && b.bottom <= tile.bottom + 0.5 && n && n.right <= tile.right + 0.5, cut: [...li.querySelectorAll('*')].some(e => e.clientWidth > 0 && getComputedStyle(e).visibility !== 'hidden' && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflow !== 'visible') }; });
        // The first screen's last box: the stage's last child with a height (the fill, or with none the caption).
        const stage = document.querySelector('.stage-zoom'), last = [...stage?.children ?? []].filter(e => e.getBoundingClientRect().height).pop()?.getBoundingClientRect();
        // ?fill=none: the desktop's title over the table, its tagline in two whole lines; the top bar's bottom (it scrolls away
        // on a short window: then the screen's top).
        const head = (document.querySelector('[data-a-head] p') ?? document.querySelector('section[aria-label="Live table"] h1'))?.parentElement, tag = head?.querySelector('p + p, h1 + p');
        // The none landing's header picture (the Mac's header, drawn beside the table) and the two pictures' scales.
        const pic = document.querySelector('[data-a-head]'), sc = e => e && new DOMMatrix(getComputedStyle(e.firstElementChild).transform).a;
        const bar = document.querySelector('[data-phone-bar]');
        const barB = Math.max(0, document.querySelector('header[aria-label="Table status"] > *')?.getBoundingClientRect().bottom ?? 0);
        const lines = tag && Math.round(tag.offsetHeight / parseFloat(getComputedStyle(tag).lineHeight)); // layout px: the header may be drawn scaled
        return t && nav && { kind: fill?.dataset.landingFill ?? 'none', tableT: t.top, tableB: t.bottom, tableH: t.height, fillT: f?.top, fillB: f?.bottom, fillH: f?.height, lastB: last?.bottom, navT: nav.top, barB, headT: head?.getBoundingClientRect().top, title: (head?.querySelector('h1') ?? pic?.querySelector('p'))?.textContent, tagLines: lines, progB: pic?.querySelector('[data-session-progress]')?.getBoundingClientRect().bottom, h1s: [...document.querySelectorAll('h1')].filter(e => e.getClientRects().length).length, picB: pic?.getBoundingClientRect().bottom, headScale: sc(pic), tableScale: sc(document.querySelector('[data-a-table]')), barShown: bar && bar.getBoundingClientRect().bottom > 0.5, tiles: tiles.map(c => c.height), tileT: tile?.top, lines: shape && [shape.width, shape.height], svg: !!fill?.querySelector('svg path'), rows, wide: document.documentElement.scrollWidth - innerWidth };
      });
      if (!r) { bad.push(`${size}: no table or tab bar`); continue; }
      const want = query === '?fill=pnl' ? 'pnl' : query === '?fill=none' ? 'none' : 'trends';
      if (r.kind !== want) { bad.push(`${size}: the fill holds ${r.kind}`); continue; }
      if (r.wide > 0) bad.push(`${size}: page ${r.wide}px wider than the window`);
      if (want === 'none') {
        const above = r.headT - r.barB, below = r.navT - r.lastB;
        seen.push(`${size}: title, table ${r.tableH.toFixed(0)} and caption, ${above.toFixed(0)}/${below.toFixed(0)}px above/below`);
        if (r.title !== 'No-LLMit') bad.push(`${size}: no title over the table`);
        if (r.tagLines !== 1) bad.push(`${size}: the tagline in ${r.tagLines} lines`);
        // As on the Mac at 1440x790: the header at 1/0.819 of the table's scale, right over it (its pb-6 the gap there).
        if (!r.headScale || Math.abs(r.headScale / r.tableScale - 1000 / 819) > 0.006) bad.push(`${size}: the header at ${r.headScale?.toFixed(3)}, the table at ${r.tableScale?.toFixed(3)} (want 1000/819 apart)`);
        if (Math.abs(r.picB - r.tableT) > 1) bad.push(`${size}: the header ends ${(r.tableT - r.picB).toFixed(0)}px above the table`);
        // The Mac's distance: the session bar's 6px margin and the 24px under the header, at the header's scale.
        if (!r.progB || Math.abs((r.tableT - r.progB) - 30 * r.headScale) > 1) bad.push(`${size}: the header's last row ${(r.tableT - r.progB).toFixed(1)}px over the table, want ${(30 * r.headScale).toFixed(1)}`);
        if (r.barShown) bad.push(`${size}: the top bar shows over the landing`);
        if (r.h1s !== 1) bad.push(`${size}: ${r.h1s} h1s on the page`);
        if (!(r.lastB > r.tableB)) bad.push(`${size}: nothing under the table (no caption)`);
        if (r.lastB > r.navT + 0.5) bad.push(`${size}: the caption runs ${(r.lastB - r.navT).toFixed(0)}px under the tab bar`);
        if (Math.abs(above - below) > 16) bad.push(`${size}: not centred between the bars: ${above.toFixed(0)}px above, ${below.toFixed(0)}px below`);
        // Past the table the top bar comes back (as the desktop's sticky bar).
        if (w === 390) {
          await tapTab(p, 'Stats'); await sleep(1200);
          const shown = await p.evaluate(() => document.querySelector('[data-phone-bar]').getBoundingClientRect().bottom > 0.5);
          if (!shown) bad.push(`${size}: the top bar stayed hidden on the stats`);
        }
        continue;
      }
      const gap = r.navT - r.fillB;
      seen.push(`${size}: table ${r.tableH.toFixed(0)}, ${r.kind} ${r.fillH.toFixed(0)}${r.lines ? ` (lines ${r.lines[0].toFixed(0)}x${r.lines[1].toFixed(0)})` : ''}, ${gap.toFixed(0)}px above the tab bar`);
      if (r.fillT < r.tableB - 0.5) bad.push(`${size}: the fill starts ${(r.tableB - r.fillT).toFixed(0)}px over the table`);
      if (gap < 8 - 0.5 || gap > 16 + 0.5) bad.push(`${size}: the fill ends ${gap.toFixed(0)}px above the tab bar`);
      if (r.tiles.length !== 1) bad.push(`${size}: ${r.tiles.length} tiles in the fill`);
      if (want === 'trends') {
        if (!r.svg) bad.push(`${size}: no Trends lines`);
        // W x H (lib/series): 1220 x 470.
        if (!r.lines || Math.abs(r.lines[0] / r.lines[1] - 1220 / 470) > 0.03) bad.push(`${size}: Trends' lines ${r.lines ? `${r.lines[0].toFixed(0)}x${r.lines[1].toFixed(0)}` : 'missing'}, not their 1220x470 shape`);
        if (Math.abs(r.tileT - r.fillT) > 0.5) bad.push(`${size}: Trends' tile ${(r.tileT - r.fillT).toFixed(0)}px under the fill's top`);
      }
      if (want === 'pnl' && (!r.rows.length || r.rows.some(x => !x.in || x.cut))) bad.push(`${size}: P&L rows ${r.rows.length}, ${r.rows.filter(x => !x.in).length} outside the tile, ${r.rows.filter(x => x.cut).length} cut`);
      if (w === 390) {
        const at = await p.evaluate(() => { const b = document.querySelector('[data-landing-fill] > div').getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; });
        await p.touchscreen.tap(at[0], at[1]); await sleep(1500);
        const o = await p.evaluate(() => { const e = document.getElementById('race'); return { shown: !!e?.offsetHeight, top: Math.round(e?.getBoundingClientRect().top ?? NaN) }; });
        if (!o.shown || Math.abs(o.top) > 2) bad.push(`${size}: a tap on the fill left Trends ${o.shown ? `${o.top}px from the top` : 'hidden'}`);
      }
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : seen.join(' | ') };
}));
// The tall table (/a?table=tall; owner, 2026-11-26: "turn our table into a vertical table with an angle that will fill the
// screen", the extra player "on the top though. not at the bottom otherwise it might make people think they're player").
group(() => check('phone-a-tall-table', 'On /a?table=tall at the iPhones\' browser viewports (touch), the table is one picture (a uniform transform scale): 9 desktop seat cards, each laid out 200x128, none overlapping: one at the top centre, 3 down each side, 2 at the foot each centred in its half of the felt\'s bottom edge (none at the bottom centre); mirror-symmetric about the picture\'s middle (each mirrored pair\'s x and the felt\'s edges within 1px, tops matching); the felt narrower at its top edge than at its bottom; no bet over a seat, card, the pot or another bet; the pot and board between the middle row\'s seats; the table and the caption end above the tab bar; the page is no wider than the window', async () => {
  const bad = [], seen = [];
  for (const [w, h] of IPHONES) {
    const size = `${w}x${h}`, p = await phoneA(w, h, '?table=tall');
    try {
      const r = await p.evaluate(() => {
        const box = document.querySelector('[data-tall-table]'), t = box?.firstElementChild, nav = document.querySelector('nav[aria-label=Sections]')?.getBoundingClientRect();
        if (!t || !nav) return null;
        // Boxes in the picture's layout px (the window's px over its scale).
        const m = new DOMMatrix(getComputedStyle(t).transform), o = t.getBoundingClientRect(), z = m.a;
        const L = e => { const b = e.getBoundingClientRect(); return { l: (b.left - o.left) / z, t: (b.top - o.top) / z, r: (b.right - o.left) / z, b: (b.bottom - o.top) / z }; };
        const seats = [...t.querySelectorAll('[data-seat]')].map(e => ({ ...L(e), lw: e.offsetWidth, lh: e.offsetHeight }));
        // The felt's outline (the path's points): its top edge where its top row runs, its bottom edge its full width.
        const f = t.querySelector('[data-tall-felt] path'), n = f?.getTotalLength(), pts = f ? Array.from({ length: Math.ceil(n * 4) }, (_, i) => f.getPointAtLength(i / 4)) : [];
        const yt = Math.min(...pts.map(q => q.y)), row = y => pts.filter(q => Math.abs(q.y - y) < 0.01).map(q => q.x);
        const edge = y => [Math.min(...row(y)), Math.max(...row(y))];
        const mid = t.querySelector('[data-felt]'), cap = document.querySelector('[data-caption]')?.getBoundingClientRect();
        return { uniform: Math.abs(m.a - m.d) < 1e-6 && !m.b && !m.c, z, w: t.offsetWidth, seats, bets: [...t.querySelectorAll('[data-bet]')].map(L),
          others: [...t.querySelectorAll('[data-seat], [role=img], [data-felt] [data-chips]:not([data-bet] *), [data-felt-cards]')].map(L),
          feltTop: f && edge(yt), feltBottom: f && [Math.min(...pts.map(q => q.x)), Math.max(...pts.map(q => q.x))], board: mid && L(mid.querySelector('[data-felt-cards]')),
          boxB: box.getBoundingClientRect().bottom, capT: cap?.top, capB: cap?.bottom, navT: nav.top, wide: document.documentElement.scrollWidth - innerWidth };
      });
      if (!r) { bad.push(`${size}: no tall table or tab bar`); continue; }
      const W = r.w, cx = s => (s.l + s.r) / 2, hits = (a, b) => a.l < b.r - 0.5 && b.l < a.r - 0.5 && a.t < b.b - 0.5 && b.t < a.b - 0.5;
      const byTop = [...r.seats].sort((a, b) => a.t - b.t || a.l - b.l), top = byTop[0], foot = byTop.slice(-2), sides = byTop.slice(1, -2);
      const left = sides.filter(s => cx(s) < W / 2), right = sides.filter(s => cx(s) >= W / 2);
      if (!r.uniform) bad.push(`${size}: the picture is not one uniform scale`);
      if (r.seats.length !== 9) { bad.push(`${size}: ${r.seats.length} seats`); continue; }
      const sized = r.seats.filter(s => s.lw !== 200 || s.lh !== 128);
      if (sized.length) bad.push(`${size}: seats laid out ${sized.slice(0, 3).map(s => `${s.lw}x${s.lh}`).join(', ')}, not 200x128`);
      if (byTop[1].t < top.b - 0.5 || Math.abs(cx(top) - W / 2) > 1) bad.push(`${size}: no one seat at the top centre`);
      if (left.length !== 3 || right.length !== 3) bad.push(`${size}: ${left.length} seats on the left, ${right.length} on the right`);
      // Mirror pairs: the sides row by row, the foot's two; each pair's x mirrored and their tops level, within 1px.
      const pairs = [...left.map((s, i) => [s, right[i]]), [...foot].sort((a, b) => a.l - b.l)].filter(([a, b]) => a && b);
      const off = pairs.map(([a, b]) => [a.l + b.r - W, a.t - b.t]);
      if (off.some(([x, y]) => Math.abs(x) > 1 || Math.abs(y) > 1)) bad.push(`${size}: seat pairs off their mirror by ${off.map(v => v.map(n => n.toFixed(1)).join('/')).join(', ')}px`);
      if (Math.abs(cx(foot[0]) - W / 2) < 100 || cx(foot[0]) < W / 2 === cx(foot[1]) < W / 2) bad.push(`${size}: the foot's seats not one in each half`);
      const fe = [r.feltTop[0] + r.feltTop[1] - W, r.feltBottom[0] + r.feltBottom[1] - W];
      if (fe.some(v => Math.abs(v) > 1)) bad.push(`${size}: the felt's edges off their mirror by ${fe.map(v => v.toFixed(1)).join(', ')}px`);
      const wt = r.feltTop[1] - r.feltTop[0], wb = r.feltBottom[1] - r.feltBottom[0];
      if (!(wt < wb * 0.8)) bad.push(`${size}: the felt's top edge ${wt.toFixed(0)}, its bottom ${wb.toFixed(0)} (not clearly narrower at the top)`);
      // The foot's seats each centred in its half of the felt's bottom edge (within 1px).
      const halves = [r.feltBottom[0] + wb / 4, r.feltBottom[0] + wb * 3 / 4], foots = [...foot].sort((a, b) => a.l - b.l);
      if (foots.some((s, i) => Math.abs(cx(s) - halves[i]) > 1)) bad.push(`${size}: the foot's seats at ${foots.map(cx).map(v => v.toFixed(0)).join(', ')}, its halves' middles ${halves.map(v => v.toFixed(0)).join(', ')}`);
      const hit = r.seats.flatMap((a, i) => r.seats.slice(i + 1).filter(b => hits(a, b))).length;
      if (hit) bad.push(`${size}: ${hit} seats overlapping another`);
      const betHit = r.bets.filter((a, i) => r.others.some(o => hits(a, o)) || r.bets.some((b, j) => j !== i && hits(a, b))).length;
      if (betHit) bad.push(`${size}: ${betHit} bets over a seat, card, the pot or another bet`);
      if (!r.board || r.board.l < left[1].r - 0.5 || r.board.r > right[1].l + 0.5) bad.push(`${size}: the board not between the middle row's seats`);
      if (r.capT === undefined || r.capT < r.boxB - 0.5) bad.push(`${size}: the caption ${r.capT === undefined ? 'missing' : 'over the table'}`);
      if (r.boxB > r.navT + 0.5 || r.capB > r.navT + 0.5) bad.push(`${size}: the table or caption runs ${(Math.max(r.boxB, r.capB) - r.navT).toFixed(0)}px under the tab bar`);
      if (r.wide > 0) bad.push(`${size}: page ${r.wide}px wider than the window`);
      seen.push(`${size}: scale ${r.z.toFixed(3)}, felt top ${(wt / wb * 100).toFixed(0)}% of its bottom, mirror off ${Math.max(...off.flat().map(Math.abs), ...fe.map(Math.abs)).toFixed(2)}px, ${r.bets.length} bets`);
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : seen.join(' | ') };
}));

// 2026-11-23: "the next page should be all 3 stats in one view"; then, of the phone's own tiles (rows and cells stretched
// to fill the window): "why do you stretch shit out like this ... why cant the view be just like the same proportions on
// mac? i know it's gonna be less visible". The overview is the wide one as laid out on a 1440x790 Mac, measured here live.
group(() => check('phone-a-stats-overview', 'On /a at the iPhones\' browser viewports (touch), the window under the first screen is the Mac\'s stats overview: the wide overview\'s Trends, Profiles and Matchups tiles laid out as the desktop lays them out at 1440x790 (the block, each tile, a Profiles row and Matchups\' matrix the same size in layout px, within 3px; its cells wider than tall), drawn as one picture at the window\'s width (a uniform transform scale, nothing CSS-zoomed), centred between the top bar and the tab bar; a tap on each tile shows its card in that window\'s place with a back button 44px to a touch, and the back button (focus back on the tile) and, from an open card, the Stats tab each bring the overview back', async () => {
  const bad = [], seen = [];
  // The layout px of the overview's block, its tiles, a Profiles row and a Matchups cell, under `root`.
  const measure = root => {
    const box = e => e && [e.offsetWidth, e.offsetHeight];
    const grid = root.querySelector('section .grid, .grid');
    const tiles = [...grid?.children ?? []].map(c => box(c.querySelector('section')));
    // Matchups' matrix (its cells' 1px spacing comes out 0px under the desktop's CSS zoom in Chrome, so compare the whole).
    const cell = root.querySelector('[data-cell]');
    return { grid: box(grid), tiles, row: box(root.querySelector('tbody tr'))?.[1], cell: box(cell), matrix: box(cell?.closest('table')?.parentElement) };
  };
  const desk = await newPage();
  let mac;
  try {
    await desk.setViewport({ width: 1440, height: 790 });
    await desk.goto(`${BASE}/`, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await desk.waitForFunction(() => document.getElementById('stats'), { timeout: 60000 });
    await desk.evaluate(() => { const e = document.getElementById('stats'); scrollTo({ top: e.getBoundingClientRect().top + scrollY, behavior: 'instant' }); });
    await desk.waitForFunction(() => document.querySelector('#stats-panel tbody tr') && document.querySelector('#pairwise-panel [data-cell]'), { timeout: 60000 }).catch(() => {});
    await sleep(1500);
    mac = await desk.evaluate(`(${measure})(document.getElementById('race-panel').closest('.grid').parentElement)`);
  } finally { await desk.close(); }
  if (!mac?.grid || !mac.row || !mac.matrix) return { pass: false, detail: `the desktop overview at 1440x790 did not load (block ${mac?.grid}, row ${mac?.row}, matrix ${mac?.matrix})` };
  const off = (a, b, d = 3) => !a || !b || a.some((v, i) => Math.abs(v - b[i]) > d);
  for (const [w, h] of IPHONES) {
    const size = `${w}x${h}`, p = await phoneA(w, h);
    try {
      await tapTab(p, 'Stats'); await sleep(1500);
      await p.waitForFunction(() => document.querySelector('[data-mac-overview] svg path') && document.querySelector('[data-mac-overview] tbody tr') && document.querySelector('[data-mac-overview] [data-cell]'), { timeout: 30000 }).catch(() => {});
      const r = await p.evaluate(`(() => {
        const win = document.getElementById('stats'), pic = win?.querySelector('[data-mac-overview] > div');
        if (!win?.offsetHeight || !pic) return null;
        const inner = pic.firstElementChild, m = new DOMMatrix(getComputedStyle(inner).transform);
        const zoomed = [...win.querySelectorAll('*')].concat([...function* up(e) { for (; e; e = e.parentElement) yield e; }(win)]).filter(e => parseFloat(getComputedStyle(e).zoom || '1') !== 1).length;
        // The top bar scrolls away on a short window (globals.css, max-height 649px): then the window's top is the screen's.
        const top = Math.max(0, document.querySelector('header[aria-label="Table status"] > *').getBoundingClientRect().bottom), nav = document.querySelector('nav[aria-label=Sections]').getBoundingClientRect().top;
        const b = pic.getBoundingClientRect(), d = inner.getBoundingClientRect(), wb = win.getBoundingClientRect(), cs = getComputedStyle(win);
        // The window's content box (inside its padding for the bars): the picture is centred in it.
        const lo = wb.top + parseFloat(cs.paddingTop), hi = wb.bottom - parseFloat(cs.paddingBottom);
        return { winTop: wb.top, top, nav, lo, hi, pic: [b.top, b.bottom, b.width], drawn: [d.top, d.bottom, d.width, d.height], laid: [inner.offsetWidth, inner.offsetHeight], scale: [m.a, m.d, m.b, m.c], zoomed, ...(${measure})(inner) };
      })()`);
      if (!r) { bad.push(`${size}: no overview window`); continue; }
      seen.push(`${size}: ${r.pic[2].toFixed(0)}x${(r.pic[1] - r.pic[0]).toFixed(0)} at ${r.scale[0].toFixed(3)}, block ${r.grid.join('x')} (Mac ${mac.grid.join('x')}), ${(r.pic[0] - r.top).toFixed(0)}/${(r.nav - r.pic[1]).toFixed(0)}px above/below`);
      if (Math.abs(r.winTop) > 2) bad.push(`${size}: the Stats tab left the overview ${r.winTop.toFixed(0)}px from the top`);
      if (Math.abs(r.scale[0] - r.scale[1]) > 1e-4 || r.scale[2] || r.scale[3]) bad.push(`${size}: not one uniform scale (${r.scale.map(v => v.toFixed(3)).join(', ')})`);
      if (Math.abs(r.drawn[2] - r.pic[2]) > 0.5 || Math.abs(r.drawn[2] / r.drawn[3] - r.laid[0] / r.laid[1]) > 0.005) bad.push(`${size}: drawn ${r.drawn[2].toFixed(0)}x${r.drawn[3].toFixed(0)} in a ${r.pic[2].toFixed(0)}px box, laid out ${r.laid.join('x')}`);
      if (r.zoomed) bad.push(`${size}: ${r.zoomed} elements CSS-zoomed`);
      if (off(r.grid, mac.grid)) bad.push(`${size}: block ${r.grid.join('x')}, the Mac's ${mac.grid.join('x')}`);
      ['Trends', 'Profiles', 'Matchups'].forEach((t, i) => off(r.tiles[i], mac.tiles[i]) && bad.push(`${size}: ${t} ${r.tiles[i]?.join('x')}, the Mac's ${mac.tiles[i]?.join('x')}`));
      if (!r.row || Math.abs(r.row - mac.row) > 1) bad.push(`${size}: a Profiles row ${r.row}px, the Mac's ${mac.row}px`);
      if (off(r.matrix, mac.matrix, 1.5)) bad.push(`${size}: Matchups' matrix ${r.matrix?.join('x')}, the Mac's ${mac.matrix?.join('x')}`);
      if (!r.cell || r.cell[0] <= r.cell[1]) bad.push(`${size}: a Matchups cell ${r.cell?.join('x')}, not wider than tall`);
      if (r.drawn[0] < r.top - 0.5 || r.drawn[1] > r.nav + 0.5) bad.push(`${size}: the overview drawn ${r.drawn[0].toFixed(0)}-${r.drawn[1].toFixed(0)}, outside the window (bars ${r.top.toFixed(0)}, ${r.nav.toFixed(0)})`);
      if (Math.abs((r.drawn[0] - r.lo) - (r.hi - r.drawn[1])) > 1) bad.push(`${size}: not centred: ${(r.drawn[0] - r.lo).toFixed(0)}px above, ${(r.hi - r.drawn[1]).toFixed(0)}px below`);
      for (const part of ['race', 'stats-table', 'pairwise']) {
        const at = await p.evaluate(part => { const b = document.getElementById(`tile-${part}`).getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; }, part);
        await p.touchscreen.tap(at[0], at[1]); await sleep(900);
        const o = await p.evaluate(part => {
          const e = document.getElementById(part), back = e?.querySelector('button[aria-label="Back to the stats"]');
          const b = back?.getBoundingClientRect(), hit = back && getComputedStyle(back, '::before');
          return { shown: !!e?.offsetHeight, over: !!document.getElementById('stats')?.offsetHeight, top: Math.round(e?.getBoundingClientRect().top ?? NaN), back: b && [b.left + b.width / 2, b.top + b.height / 2], touch: b && b.height - 2 * parseFloat(hit.top) };
        }, part);
        if (!o.shown || o.over || Math.abs(o.top) > 2) { bad.push(`${size}: ${part}'s tile left it ${o.shown ? `${o.top}px from the top` : 'hidden'}${o.over ? ', the overview still shown' : ''}`); continue; }
        if (!o.back) { bad.push(`${size}: ${part} has no back button`); continue; }
        if (o.touch < 44 - 0.5) bad.push(`${size}: ${part}'s back button ${o.touch.toFixed(0)}px to a touch`);
        if (part === 'stats-table') { await tapTab(p, 'Stats'); await sleep(800); }
        else { await p.touchscreen.tap(o.back[0], o.back[1]); await sleep(800); }
        const c = await p.evaluate(part => ({ over: Math.round(document.getElementById('stats')?.getBoundingClientRect().top ?? NaN), shown: !!document.getElementById('stats')?.offsetHeight, focus: document.activeElement?.id, part: !!document.getElementById(part)?.offsetHeight }), part);
        if (!c.shown || c.part || Math.abs(c.over) > 2) bad.push(`${size}: ${part === 'stats-table' ? 'the Stats tab' : 'back'} from ${part} left the overview ${c.shown ? `${c.over}px from the top` : 'hidden'}`);
        else if (part !== 'stats-table' && c.focus !== `tile-${part}`) bad.push(`${size}: back from ${part} put focus on ${c.focus || 'nothing'}`);
      }
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : `Mac block ${mac.grid.join('x')}, row ${mac.row}, matrix ${mac.matrix?.join('x')} | ${seen.join(' | ')}` };
}));

// 2026-11-23: "about page we need to figure out a better way to lay it out. if we cant then we can just copy desktop".
// Two drafts: ?about=split (the Mac's two columns as two windows, About.tsx's PhoneAbout) and ?about=desk (the Mac's About
// drawn at the phone's width).
group(() => check('about-phone-windows', 'On /a?about=split at the iPhones\' browser viewports (touch), About is two windows, each the screen\'s height with nothing scrolling inside it, its content centred between the bars (2px): Read (no text under 13px; eyebrow, thesis, tab labels one line each; four tabs 44px tall at least, How it works open; a tap on each shows its topic alone and moves nothing else) and Ask (the donation card, the race drawing 200px tall or 179 with its note, the footer); one swipe up from Read lands Ask, the tab bar marks About on both, and Ask is the page\'s last window', async () => {
  const bad = [], seen = [];
  for (const [w, h] of IPHONES) {
    const size = `${w}x${h}`, p = await phoneA(w, h, '?fill=none&about=split');
    try {
      await tapTab(p, 'About'); await sleep(1500);
      await p.waitForFunction(() => document.querySelector('#about [data-about-part=read]') && document.querySelector('#about-ask [data-about-part=ask]'), { timeout: 30000 }).catch(() => {});
      const r = await p.evaluate(() => {
        const read = document.getElementById('about'), ask = document.getElementById('about-ask');
        if (!read || !ask) return null;
        const barB = Math.max(0, document.querySelector('header[aria-label="Table status"] > *').getBoundingClientRect().bottom), navT = document.querySelector('nav[aria-label=Sections]').getBoundingClientRect().top;
        const inner = sec => [...sec.querySelectorAll('*')].filter(e => !e.closest('dialog, pre') && /auto|scroll/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 1).map(e => e.tagName);
        const centre = sec => { const a = sec.querySelector('[data-about]').getBoundingClientRect(), b = sec.getBoundingClientRect(), cs = getComputedStyle(sec); return [a.top - (b.top + parseFloat(cs.paddingTop)), b.bottom - parseFloat(cs.paddingBottom) - a.bottom]; };
        const small = [...read.querySelectorAll('*'), ...ask.querySelectorAll('*')].filter(e => getComputedStyle(e).visibility !== 'hidden' && [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 13).map(e => e.textContent.slice(0, 20));
        // The text's own lines (a range over it), not its box (a tab's padding).
        const oneLine = e => { if (!e) return false; const rg = document.createRange(); rg.selectNodeContents(e); return rg.getBoundingClientRect().height <= 1.5 * parseFloat(getComputedStyle(e).lineHeight); };
        const tabs = [...read.querySelectorAll('[role=tab]')].map(t => ({ label: t.textContent, h: t.getBoundingClientRect().height, sel: t.getAttribute('aria-selected'), one: oneLine(t) }));
        const art = ask.querySelector('[data-about-part=ask] > section ~ *')?.firstElementChild?.getBoundingClientRect().height;
        return { readH: read.getBoundingClientRect().height, askH: ask.getBoundingClientRect().height, vh: innerHeight, end: [read.hasAttribute('data-end'), ask.hasAttribute('data-end'), read.nextElementSibling === ask], inner: [...inner(read), ...inner(ask)], cRead: centre(read), cAsk: centre(ask), small, lines: [oneLine(read.querySelector('header p')), oneLine(read.querySelector('header h2')), oneLine(ask.querySelector('footer p'))], tabs, art, barB, navT };
      });
      if (!r) { bad.push(`${size}: no Read and Ask windows`); continue; }
      seen.push(`${size}: Read ${r.cRead.map(v => v.toFixed(0)).join('/')}, Ask ${r.cAsk.map(v => v.toFixed(0)).join('/')}px above/below, race ${r.art?.toFixed(0)}`);
      if (r.end.join() !== 'false,true,true') bad.push(`${size}: windows ${r.end.join(',')} (want Read, then Ask the last)`);
      if (Math.abs(r.readH - r.vh) > 1 || Math.abs(r.askH - r.vh) > 1) bad.push(`${size}: windows ${r.readH.toFixed(0)} and ${r.askH.toFixed(0)}px tall in a ${r.vh}px screen`);
      if (r.inner.length) bad.push(`${size}: scrolls inside: ${r.inner.slice(0, 3).join(', ')}`);
      if (Math.abs(r.cRead[0] - r.cRead[1]) > 2 || Math.abs(r.cAsk[0] - r.cAsk[1]) > 2 || Math.min(...r.cRead, ...r.cAsk) < -0.5) bad.push(`${size}: not centred: Read ${r.cRead.map(v => v.toFixed(0)).join('/')}, Ask ${r.cAsk.map(v => v.toFixed(0)).join('/')}`);
      if (r.small.length) bad.push(`${size}: text under 13px: ${r.small.slice(0, 3).join(', ')}`);
      if (r.lines.some(x => !x)) bad.push(`${size}: eyebrow, thesis or footer on more than one line (${r.lines.join(',')})`);
      if (r.tabs.length !== 4 || r.tabs.some(t => t.h < 44 - 0.5 || !t.one) || r.tabs[0].sel !== 'true') bad.push(`${size}: tabs ${JSON.stringify(r.tabs)}`);
      if (!r.art || (Math.abs(r.art - 200) > 1 && Math.abs(r.art - 179) > 1)) bad.push(`${size}: race drawing ${r.art?.toFixed(1)}px tall`);
      // Each tab: its topic alone, and nothing else moves.
      const rects = () => p.evaluate(() => ['#about header', '#about [role=tablist]', '#about [role=tablist] + div'].map(q => { const b = document.querySelector(q).getBoundingClientRect(); return [b.top, b.height]; }));
      const before = await rects();
      for (let i = 0; i < 4; i++) {
        const at = await p.evaluate(i => { const b = document.getElementById(`about-tab-${i}`).getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; }, i);
        await p.touchscreen.tap(at[0], at[1]); await sleep(500);
        const v = await p.evaluate(() => [...document.querySelectorAll('#about [role=tabpanel]')].map(e => getComputedStyle(e).visibility === 'visible' && parseFloat(getComputedStyle(e).opacity) > 0.99));
        if (v.filter(Boolean).length !== 1 || !v[i]) bad.push(`${size}: tab ${i} shows panels ${v.join(',')}`);
        const now = await rects();
        if (now.some((x, k) => Math.abs(x[0] - before[k][0]) > 0.5 || Math.abs(x[1] - before[k][1]) > 0.5)) bad.push(`${size}: tab ${i} moved the window (${JSON.stringify(now)})`);
      }
      // One swipe up: Ask, with About still marked; then up again stays (the page's last window).
      const swipe = async (y0, y1) => { await p.touchscreen.touchStart(w / 2, y0); for (let i = 1; i <= 12; i++) { await p.touchscreen.touchMove(w / 2, y0 + ((y1 - y0) * i) / 12); await sleep(16); } await p.touchscreen.touchEnd(); await sleep(1400); };
      const where = () => p.evaluate(() => ({ ask: Math.round(document.getElementById('about-ask').getBoundingClientRect().top), tab: document.querySelector('nav[aria-label=Sections] [aria-current]')?.textContent.trim() }));
      const tabOn = await where();
      if (tabOn.tab !== 'About') bad.push(`${size}: on Read the tab bar marks ${tabOn.tab}`);
      await swipe(h * 0.85, h * 0.15);
      const a = await where();
      if (Math.abs(a.ask) > 2 || a.tab !== 'About') bad.push(`${size}: a swipe from Read left Ask ${a.ask}px from the top, the tab bar on ${a.tab}`);
      await swipe(h * 0.85, h * 0.15);
      const a2 = await where();
      if (Math.abs(a2.ask) > 2) bad.push(`${size}: a swipe on Ask moved it to ${a2.ask}px`);
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : seen.join(' | ') };
}));

group(() => check('about-phone-desk', 'On /a?about=desk at the iPhones\' browser viewports (touch), About is one window, the page\'s last: the desktop\'s two columns laid out 1035px across (the Mac\'s, at 1440x790) and drawn as one picture at the window\'s width (a uniform transform scale), centred between the bars (2px), nothing scrolling inside it', async () => {
  const bad = [], seen = [];
  for (const [w, h] of IPHONES) {
    const size = `${w}x${h}`, p = await phoneA(w, h, '?fill=none&about=desk');
    try {
      await tapTab(p, 'About'); await sleep(1500);
      await p.waitForFunction(() => document.querySelector('[data-mac-about] [data-about]'), { timeout: 30000 }).catch(() => {});
      const r = await p.evaluate(() => {
        const win = document.getElementById('about'), box = win?.querySelector('[data-mac-about]'), pic = box?.firstElementChild, inner = pic?.firstElementChild;
        if (!inner) return null;
        const m = new DOMMatrix(getComputedStyle(inner).transform), d = inner.getBoundingClientRect(), b = box.getBoundingClientRect(), art = inner.querySelector('[data-about]');
        const barB = Math.max(0, document.querySelector('header[aria-label="Table status"] > *').getBoundingClientRect().bottom), navT = document.querySelector('nav[aria-label=Sections]').getBoundingClientRect().top;
        const cols = getComputedStyle(art.firstElementChild).gridTemplateColumns.split(' ').length;
        const scroll = [...win.querySelectorAll('*')].filter(e => /auto|scroll/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 1).length;
        return { end: win.hasAttribute('data-end'), ask: !!document.getElementById('about-ask'), laid: inner.offsetWidth, scale: [m.a, m.d, m.b, m.c], drawn: [d.top, d.bottom, d.width], box: [b.top, b.bottom, b.width], bars: [barB, navT], cols, scroll };
      });
      if (!r) { bad.push(`${size}: no scaled About`); continue; }
      seen.push(`${size}: ${r.drawn[2].toFixed(0)}x${(r.drawn[1] - r.drawn[0]).toFixed(0)} at ${r.scale[0].toFixed(3)}, ${(r.drawn[0] - r.box[0]).toFixed(0)}/${(r.box[1] - r.drawn[1]).toFixed(0)}px above/below`);
      if (!r.end || r.ask) bad.push(`${size}: About not the one last window (data-end ${r.end}, Ask ${r.ask})`);
      if (r.laid !== 1035 || r.cols !== 2) bad.push(`${size}: laid out ${r.laid}px, ${r.cols} columns`);
      if (Math.abs(r.scale[0] - r.scale[1]) > 1e-4 || r.scale[2] || r.scale[3]) bad.push(`${size}: not one uniform scale (${r.scale.map(v => v.toFixed(3)).join(', ')})`);
      if (r.drawn[0] < r.box[0] - 0.5 || r.drawn[1] > r.box[1] + 0.5 || Math.abs((r.drawn[0] - r.bars[0]) - (r.bars[1] - r.drawn[1])) > 2) bad.push(`${size}: drawn ${r.drawn[0].toFixed(0)}-${r.drawn[1].toFixed(0)} between bars at ${r.bars.map(v => v.toFixed(0)).join(' and ')}, not centred`);
      if (r.scroll) bad.push(`${size}: ${r.scroll} boxes scroll inside`);
    } finally { await p.close(); }
  }
  return { pass: !bad.length, detail: bad.length ? bad.join('; ') : seen.join(' | ') };
}));

// --lanes 1 runs one page at a time (the main page's steps, then each group, then each late): a timing check on the main
// page (a 4x replay's splashes, a refresh's fade) misreads frames while a group films in a window beside it.
const beside = LANES > 1 ? drain(groups, LANES - 1) : null;
for (const step of steps) await step().catch(e => console.error(e));
await Promise.all([pg, ...shared().values()].map(p => p.close()));
await browser.__sharedCtx?.close();
if (beside) await Promise.all([beside, drain(lates, LANES - 1).then(() => drain(latesAlone, 1))]);
else { await drain(groups, 1); await drain(lates, 1); await drain(latesAlone, 1); }
await browser.close();
try { await (await deskBrowser)?.close(); } catch {}
await closeZoomBrowsers();
// A block that threw outside its check() lost its checks: they fail under their own ids, so verify.sh reruns them alone.
for (const id of IDS) if (want(id) && !results.some(r => r.id === id)) results.push({ id, rule: 'ran', pass: false, detail: 'never ran: its block threw (error above)', ms: 0 });
results.sort((a, b) => IDS.indexOf(a.id) - IDS.indexOf(b.id));
console.log('\nall checks, in order:');
for (const r of results) console.log(line(r));
console.log(`\nslowest: ${results.slice().sort((a, b) => b.ms - a.ms).slice(0, 5).map(r => `${r.id} ${(r.ms / 1000).toFixed(0)}s`).join(', ')}`);
const failed = results.filter(r => !r.pass).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
