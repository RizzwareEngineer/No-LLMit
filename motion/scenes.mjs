const desk = { width: 1440, height: 900 }, small = { width: 1024, height: 768 }, wide = { width: 1920, height: 1080 };
const tablet = { width: 820, height: 1180, scale: 2, phone: true }, phone = { width: 390, height: 844, scale: 2, phone: true };

const click = (at, css, text, more) => ({ at, kind: 'click', css, text, ...more });
const point = (at, css, text, more) => ({ at, kind: 'point', css, text, ...more });
const key = (at, name) => ({ at, kind: 'key', name });
const wheel = (at, css, dy, more) => ({ at, kind: 'wheel', css, dy, ...more });
const drag = (at, css, from, to) => ({ at, kind: 'drag', css, from, to });
const slide = (at, css, value) => ({ at, kind: 'slide', css, value });

const HEAD = { pos: [30, 20] };
const toStats = at => click(at, '[data-stats-button]');
const open = (at, tile) => click(at, `#${tile}-panel`, undefined, HEAD);
const bar = (at, item) => click(at, `[data-desk-bar] [data-bar-item="${item}"]`);
const about = at => click(at, '[data-about-pill]');
const tab = (at, name) => click(at, '[role="tab"]', `^${name}$`);
const allTables = at => click(at, '[aria-label="Neighbour tables"] button', '^All tables$');
const seg = (at, group, name) => click(at, `#race-panel [role="group"][aria-label="${group}"] button`, `^${name}$`);
const CHART = '#race-panel [role="group"][aria-label^="bb/100 over hands played"]';
const phoneTab = (at, name) => click(at, '[data-tab-bar] a, [data-tab-bar] button', `^${name}`);

const stats = [toStats(3000), open(7000, 'race'), key(12_000, 'Escape'), open(15_000, 'stats'), key(20_000, 'Escape'), open(23_000, 'pairwise'), key(28_000, 'Escape'),
  open(31_000, 'race'), key(31_300, 'Escape'), bar(36_000, 'about'), bar(42_000, 'stats'), bar(47_000, 'table')];
const tables = [allTables(3000), click(12_000, 'a[data-overview-cell]', undefined, { nth: 1 }), key(20_000, 'ArrowRight'), key(24_000, 'ArrowLeft'), allTables(28_000),
  point(33_000, 'a[data-overview-cell]'), click(36_000, 'a[data-overview-cell]'), key(43_000, 'ArrowRight'), key(43_400, 'ArrowRight')];
const why = [about(3000), tab(6000, 'Why'), click(46_000, '[data-why-control="toggle"]'), click(49_000, '[data-why-scrubber] [data-why-tick]', undefined, { nth: 2 }),
  click(52_000, '[data-why-control="next"]'), click(55_000, '[data-why-pick]:not([disabled])', undefined, { nth: 2 }), click(75_000, '[data-why-pick]:not([disabled])', undefined, { nth: 1 }),
  click(75_300, '[data-why-pick]:not([disabled])', undefined, { nth: 3 })];
const how = [about(3000), click(30_000, '[data-step="2"]'), click(33_000, '[data-detail-action="2"]'), key(38_000, 'Escape'), click(40_000, '[data-step="3"]'),
  click(51_000, '[data-step="1"]'), click(54_000, '[data-detail-action="1"]'), wheel(56_000, '[data-detail="1"] .panel-scroll', 4000), point(57_000, '[data-prompt-section="legal"]'), point(59_000, '[data-prompt-section="action"]'),
  key(61_000, 'Escape'), click(63_000, '[data-region="steps"] [data-caveats]'), key(67_000, 'Escape'), click(69_000, '[data-step="4"]')];

export const scenes = {
  'try-stats': { size: desk, stream: 1, length: 14_000, acts: [toStats(3000), open(6000, 'race'), key(9000, 'Escape'), bar(11_000, 'table')] },
  'table-start': { size: desk, stream: 0, length: 75_000, acts: [] },
  'table-late': { size: desk, stream: 4, length: 75_000, acts: [] },
  'table-switches': {
    size: desk, stream: 1, length: 60_000, acts: [
      click(8000, '[aria-label="Amounts in"] button', '^BB$'), point(14_000, '[data-seat="3"]'), point(18_000, '[data-pnl] *'), click(24_000, '[aria-label="Amounts in"] button', '^Chips$'),
      click(30_000, 'section[data-screen] [data-sound]'), point(34_000, '[data-usage]'), click(50_000, 'section[data-screen] [data-sound]'),
    ],
  },
  'table-small': { size: small, stream: 2, length: 60_000, acts: [] },
  'table-wide': { size: wide, stream: 3, length: 45_000, acts: [] },
  tables: { size: desk, stream: 2, length: 55_000, acts: tables },
  'tables-small': { size: small, stream: 4, length: 55_000, acts: tables },
  stats: { size: desk, stream: 1, length: 54_000, acts: stats },
  'stats-small': { size: small, stream: 3, length: 54_000, acts: stats },
  trends: {
    size: desk, stream: 2, length: 66_000, acts: [
      toStats(3000), open(6000, 'race'), point(10_000, CHART, undefined, { pos: [400, 200] }), point(11_500, CHART, undefined, { pos: [600, 250] }), point(13_000, CHART, undefined, { pos: [300, 150] }),
      ...[0, 1, 2, 3, 4].map(i => wheel(15_000 + i * 96, CHART, -120, { pos: [600, 250], ctrl: true })), drag(18_000, CHART, [600, 250], [420, 250]), click(22_000, `${CHART} button, #race-panel button`, '^Reset zoom$'),
      seg(26_000, 'License', 'Proprietary'), seg(30_000, 'License', 'All'), seg(34_000, 'Metric', 'Chips'), seg(38_000, 'Metric', 'bb/100'), seg(41_000, 'Hands shown', 'Last 100'), seg(45_000, 'Hands shown', 'All'),
      seg(48_000, 'All-in EV', 'All-in EV'), seg(52_000, 'Top models', 'Top 5'), seg(56_000, 'Top models', 'All'), click(59_000, '[aria-label="Lines shown"] button', undefined, { nth: 2 }), key(63_000, 'Escape'),
    ],
  },
  replay: {
    size: desk, stream: 1, length: 75_000, acts: [
      toStats(3000), click(6000, '[data-stats-replay]'), click(30_000, '[data-replay-play]'), slide(33_000, '[data-stats-replay-bar] input[type="range"]', 0.3), click(36_000, '[data-replay-play]'),
      open(42_000, 'race'), key(50_000, 'Escape'), open(53_000, 'pairwise'), key(60_000, 'Escape'), click(66_000, '[data-stats-live]'),
    ],
  },
  axis: { size: desk, stream: 1, length: 29_500, labels: 'svg text[text-anchor="end"]', acts: [toStats(3000), click(6000, '[data-stats-replay]')] },
  models: {
    size: desk, stream: 2, length: 56_000, acts: [
      toStats(3000), open(6000, 'stats'), click(10_000, '#stats-panel [data-model], #stats-card [data-model]', undefined, { nth: 2 }), key(17_000, 'Escape'), point(20_000, '#stats-panel tbody tr, #stats-card tbody tr', undefined, { nth: 3 }), key(23_000, 'Escape'),
      open(26_000, 'pairwise'), point(30_000, '#pairwise-panel [data-cell], #pairwise-card [data-cell]', undefined, { nth: 5 }), point(33_000, '#pairwise-panel [data-cell], #pairwise-card [data-cell]', undefined, { nth: 14 }),
      click(36_000, '#pairwise-panel [data-row-name][data-model], #pairwise-card [data-row-name][data-model]', undefined, { nth: 1 }), click(44_000, 'dialog[open] button', '^Close'), key(50_000, 'Escape'),
    ],
  },
  'about-how': { size: desk, stream: 2, length: 78_000, acts: how },
  'about-why': { size: desk, stream: 1, length: 84_000, acts: why },
  'about-why-small': { size: small, stream: 1, length: 84_000, acts: why },
  'about-next': { size: desk, stream: 1, length: 24_000, acts: [about(3000), tab(6000, 'Next'), click(9000, 'input[type="email"]'), tab(12_000, 'How'), tab(15_000, 'Next'), tab(15_200, 'Why'), bar(19_000, 'table')] },
  'phone-table': { size: phone, stream: 0, length: 75_000, acts: [] },
  'phone-switches': {
    size: phone, stream: 3, length: 45_000, acts: [
      click(5000, '[data-phone-bar] [aria-label="Amounts in"] button', '^BB$'), click(12_000, '[data-phone-bar] [aria-label="Sound"]'), phoneTab(16_000, 'Stats'), phoneTab(22_000, 'About'), phoneTab(28_000, 'Table'), phoneTab(34_000, 'About'), phoneTab(34_300, 'Table'),
    ],
  },
  'phone-stats': {
    size: phone, stream: 1, length: 60_000, acts: [
      phoneTab(3000, 'Stats'), click(8000, '#race-panel button', '^Filters'), click(12_000, 'dialog[open] button', '^Proprietary$'), click(16_000, 'dialog[open] button', '^Done$'),
      click(20_000, '[data-stats-replay]'), click(36_000, '[data-replay-play]'), click(40_000, '[data-stats-live]'),
      { at: 44_000, kind: 'js', code: `document.querySelector('#stats-panel').scrollIntoView({ behavior: 'smooth' })` }, click(49_000, '#stats-panel [data-model]', undefined, { nth: 1 }), click(55_000, 'dialog[open] button', '^Close'),
    ],
  },
  'phone-about': {
    size: phone, stream: 2, length: 70_000, acts: [
      phoneTab(3000, 'About'), click(20_000, '[data-step="3"]'), tab(28_000, 'Why'), tab(60_000, 'Next'), tab(65_000, 'How'),
    ],
  },
  'tablet-table': { size: tablet, stream: 3, length: 45_000, acts: [] },
  'tablet-stats': { size: tablet, stream: 2, length: 54_000, acts: [phoneTab(3000, 'Stats'), click(8000, '#race-panel button', '^Filters'), click(12_000, 'dialog[open] button', '^Done$'), click(16_000, '[data-stats-replay]'), click(40_000, '[data-stats-live]')] },
};
