import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

type Cover = [RegExp, RegExp];

const src = readFileSync(new URL('../../scripts/checks.mjs', import.meta.url), 'utf8');
const CHECK_LINE = /^(?:  await |(?:group|late|main)\(\(\) => )check\('([\w-]+)'/;
const IDS = [...src.matchAll(new RegExp(CHECK_LINE.source, 'gm'))].map(m => m[1]);
const coversSource = src.slice(src.indexOf('const COVERS = [') + 'const COVERS = '.length, src.indexOf('function changedChecks')).trim().replace(/;$/, '');
const COVERS = new Function(`return ${coversSource}`)() as Cover[];
const selected = (f: string) => {
  const rows = COVERS.filter(([file]) => file.test(f));
  return rows.length ? new Set(IDS.filter(id => rows.some(([, r]) => r.test(id)))) : null;
};

const GUARDS: [string, string][] = [
  ['web/src/components/SoundToggle.tsx', 'sound-switch-name'],
  ['web/src/components/StickyBar.tsx', 'sound-switch-name'],
  ['web/src/components/CumulativeChart.tsx', 'chart-text-11'],
  ['web/src/components/StatsTable.tsx', 'phone-profiles-rows-whole'],
  ['web/src/components/StatsTable.tsx', 'phone-tables-scroll-cue'],
  ['web/src/components/StatsTable.tsx', 'preview-rows-whole'],
  ['web/src/components/StatsTable.tsx', 'no-stub-ellipsis'],
  ['web/src/components/StatsTable.tsx', 'profiles-names-fit'],
  ['web/src/components/HeadToHead.tsx', 'preview-rows-whole'],
  ['web/src/components/HeadToHead.tsx', 'no-stub-ellipsis'],
  ['web/src/components/HeadToHead.tsx', 'matchups-cells-fit'],
  ['web/src/lib/boxes.ts', 'status-boxes-remembered'],
  ['web/src/lib/boxes.ts', 'skeleton-matches'],
  ['web/src/components/UsageIndicator.tsx', 'usage-card-one-line'],
  ['web/src/components/UsageIndicator.tsx', 'donate-apparent'],
  ['web/src/components/UsageIndicator.tsx', 'watching-counts-me'],
  ['web/src/components/WinningsPanel.tsx', 'usage-card-one-line'],
  ['web/src/components/TypewriterText.tsx', 'reconnect-unseen'],
  ['web/src/components/ReasoningPanel.tsx', 'reconnect-unseen'],
  ['web/src/components/CumulativeChart.tsx', 'zoom-tolerable'],
  ['web/src/components/TypewriterText.tsx', 'stats-while-typing'],
  ['web/src/hooks/useGameState.ts', 'clock-after-load'],
  ['web/src/hooks/useSecondsDraw.ts', 'clock-after-load'],
  ['web/src/hooks/useSecondsDraw.ts', 'clock-stops-at-move'],
  ['web/src/components/ReasoningPanel.tsx', 'clock-stops-at-move'],
  ['web/src/components/TableFelt.tsx', 'clock-after-load'],
  ['web/src/components/PokerTable.tsx', 'clock-after-load'],
  ['web/src/components/TableMotion.tsx', 'table-shuffle-resume'],
];
const PAGE_WIDE = ['card-adds-after-close', 'chunk-fail-keeps-table', 'early-scroll-kept', 'chunk-fail-says-so'];

const srcLines = src.split('\n');
const declLine = srcLines.find(l => l.startsWith('const CHECK = /^'));
const stepLine = srcLines.find(l => l.trim().startsWith('let i = n; while (i >= 0 && !CHECK.test(src[i])'));
const idLine = srcLines.find(l => l.trim().startsWith('const id = i >= 0'));
const walk = new Function('src', 'n', `${declLine}\n${stepLine}\n${idLine}\nreturn id || null;`) as (src: string[], n: number) => string | null;

describe("checks.mjs --changed", () => {
  it('selects the checks that guard each named file', () => {
    for (const [, id] of GUARDS) expect(IDS, `no check ${id}`).toContain(id);
    const miss = GUARDS.filter(([f, id]) => { const s = selected(f); return s && !s.has(id); });
    expect(miss).toEqual([]);
  });

  it('leaves the page-wide checks guarding only files no row names', () => {
    for (const f of ['web/src/components/StatsScreens.tsx', 'web/src/app/page.tsx']) expect(selected(f), `${f} is named by a row`).toBeNull();
  });

  it('selects every check by a row, or names it as page-wide', () => {
    expect(IDS.filter(id => !PAGE_WIDE.includes(id) && !COVERS.some(([, r]) => r.test(id)))).toEqual([]);
  });

  it("walks with changedChecks' own code", () => {
    expect(declLine && /ONE_LINE = /.test(declLine) && /END = /.test(declLine), 'no CHECK, END and ONE_LINE line in checks.mjs').toBeTruthy();
    expect(stepLine && idLine, "changedChecks' walk lines not found").toBeTruthy();
  });

  it('resolves no line to a one-line check above it', () => {
    const ones = new Set(srcLines.filter(l => CHECK_LINE.test(l) && /\)\);\s*$/.test(l)).map(l => l.match(CHECK_LINE)![1]));
    expect(ones.size, 'no one-line checks found').toBeGreaterThan(0);
    const wrong: string[] = [];
    srcLines.forEach((l, n) => { const id = walk(srcLines, n); if (id && ones.has(id) && !(CHECK_LINE.test(l) && l.match(CHECK_LINE)![1] === id)) wrong.push(`${n + 1} -> ${id}`); });
    expect(wrong.slice(0, 5)).toEqual([]);
  });

  it('selects skeleton-matches, or every check, for an edit to SKELETON', () => {
    const start = srcLines.findIndex(l => l.startsWith('const SKELETON = {'));
    expect(start, 'no SKELETON').toBeGreaterThan(0);
    for (let n = start; !srcLines[n].startsWith('};'); n++) {
      const id = walk(srcLines, n);
      expect(!id || id === 'skeleton-matches', `line ${n + 1} of SKELETON selects ${id}`).toBe(true);
    }
  });
});
