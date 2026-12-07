import { expect, test, type Page } from '@playwright/test';
import type { TableNoticePayload } from '../src/lib/contract';
import { DEFAULT_TABLE, expectedTable, frozenSnapshot, readTable, routeToFrozenEngine, tableName } from './fixture/table';

const OWN = JSON.stringify({ t: DEFAULT_TABLE, tables: true });
const SETS = [
  { closed: true, delays: [] as number[] },
  { closed: true, delays: [] as number[] },
  { closed: true, delays: [] as number[] },
  { closed: true, delays: [] as number[] },
];
const CYCLES = 25;

const look = (page: Page) => page.evaluate(() => {
  const vis = (e: Element | null) => (e ? getComputedStyle(e).visibility : null);
  const state = history.state as { view?: unknown } | null;
  return {
    sides: vis(document.querySelector('#phone-stats')),
    stage: vis(document.querySelector('.stage-zoom')),
    table: vis(document.querySelector('.stage-zoom [data-desk-table]')),
    view: JSON.stringify(state?.view),
  };
});

const engineView = async (page: Page) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('DOM.enable');
  await cdp.send('CSS.enable');
  const { root } = await cdp.send('DOM.getDocument', { depth: 0 });
  const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#phone-stats' });
  const computed = await cdp.send('CSS.getComputedStyleForNode', { nodeId });
  const matched = await cdp.send('CSS.getMatchedStylesForNode', { nodeId });
  const own = [
    ...(matched.inlineStyle?.cssProperties ?? []).filter(p => p.name === 'visibility').map(p => `inline=>${p.value}`),
    ...(matched.matchedCSSRules ?? []).flatMap(m => m.rule.style.cssProperties.filter(p => p.name === 'visibility').map(p => `${m.rule.selectorList.text}=>${p.value}`)),
  ];
  const inherited = (matched.inherited ?? []).flatMap((e, i) => [
    ...(e.inlineStyle?.cssProperties ?? []).filter(p => p.name === 'visibility').map(p => `up${i + 1} inline=>${p.value}`),
    ...e.matchedCSSRules.flatMap(m => m.rule.style.cssProperties.filter(p => p.name === 'visibility').map(p => `up${i + 1} ${m.rule.selectorList.text}=>${p.value}`)),
  ]);
  const raw = cdp.send as unknown as (method: string, params: object) => Promise<unknown>;
  const animated = await raw('CSS.getAnimatedStylesForNode', { nodeId }).then(r => JSON.stringify(r).slice(0, 700), e => `error: ${String(e).slice(0, 120)}`);
  const transition = computed.computedStyle.filter(p => p.name.startsWith('transition') || p.name === 'content-visibility' || p.name === 'display' || p.name === 'opacity' || p.name === 'contain').map(p => `${p.name}=${p.value}`).join('; ');
  await cdp.detach();
  return { engine: computed.computedStyle.find(p => p.name === 'visibility')?.value ?? null, own, inherited, animated, transition };
};

const probe = (page: Page) => page.evaluate(() => {
  const el = document.querySelector('#phone-stats') as HTMLElement;
  const parent = el.parentElement as HTMLElement;
  const read = () => getComputedStyle(el).visibility;
  const names = (a: Animation) => (a.effect instanceof KeyframeEffect ? a.effect.getKeyframes().map(k => Object.keys(k).filter(x => !['offset', 'easing', 'composite', 'computedOffset'].includes(x)).join('+')).join('>') : '');
  const anims = document.getAnimations().map(a => {
    const t = a.effect instanceof KeyframeEffect ? a.effect.target : null;
    return `${t ? t.tagName.toLowerCase() + (t.id ? `#${t.id}` : '') : '?'}:${a.playState}:${a.replaceState}:${names(a)}`;
  }).slice(0, 14);
  const before = {
    cls: el.className,
    style: el.getAttribute('style'),
    kids: [...parent.children].map(c => `${c.tagName.toLowerCase()}${c.id ? `#${c.id}` : ''}=${getComputedStyle(c).visibility}`).join(' '),
    chain: (() => { const out: string[] = []; for (let e: Element | null = el; e; e = e.parentElement) out.push(`${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ''}=${getComputedStyle(e).visibility}|${(e.getAttribute('style') ?? '').slice(0, 50)}`); return out.join(' < '); })(),
    checkVisibility: el.checkVisibility({ visibilityProperty: true }),
    box: (() => { const b = el.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)].join(','); })(),
    anims,
  };
  const steps: string[] = [`start=${read()}`];
  void el.offsetHeight;
  steps.push(`reflow=${read()}`);
  el.classList.add('diag-probe');
  steps.push(`classOn=${read()}`);
  el.classList.remove('diag-probe');
  steps.push(`classOff=${read()}`);
  parent.style.visibility = 'visible';
  steps.push(`parentInline=${read()}`);
  parent.style.visibility = '';
  steps.push(`parentCleared=${read()}`);
  const clone = el.cloneNode(false) as HTMLElement;
  clone.removeAttribute('id');
  parent.appendChild(clone);
  steps.push(`emptyClone=${getComputedStyle(clone).visibility}`);
  clone.remove();
  el.style.visibility = 'visible';
  steps.push(`ownInline=${read()}`);
  el.style.visibility = '';
  steps.push(`ownCleared=${read()}`);
  steps.push(`ownAnims=${el.getAnimations().length} subtree=${el.getAnimations({ subtree: true }).length}`);
  el.style.display = 'none';
  void el.offsetHeight;
  el.style.display = '';
  steps.push(`afterDisplayToggle=${read()}`);
  const moved = el.nextSibling;
  parent.removeChild(el);
  parent.insertBefore(el, moved);
  steps.push(`afterReinsert=${read()}`);
  return { ...before, steps: steps.join(' ') };
});

for (const [n, set] of SETS.entries()) {
  test(`diagnostic ${n}: what hides the side panels after All tables and back (${set.closed ? 'closed' : 'running'} table)`, async ({ page }) => {
    test.setTimeout(600_000);
    const snapshot = await frozenSnapshot();
    const client = await routeToFrozenEngine(page);
    const closed: TableNoticePayload = { kind: 'closed', message: 'The table is closed.', reopensAt: new Date(Date.now() + 6 * 3600_000).toISOString() };
    const centre = page.getByRole('group', { name: 'Neighbour tables' }).getByRole('button', { name: 'All tables' });
    const cell = page.getByRole('link', { name: `Table ${tableName(DEFAULT_TABLE)}` });
    const open = async () => {
      await page.goto('/');
      await expect.poll(() => readTable(page)).toEqual(expectedTable(snapshot.tables[DEFAULT_TABLE]));
      await expect(page.locator('#race-panel')).toBeAttached();
      if (set.closed) {
        await client.push({ seq: 100000, table: DEFAULT_TABLE, type: 'game_state', payload: { ...snapshot.tables[DEFAULT_TABLE].state, handNumber: 0 } });
        await client.push({ seq: 100001, table: DEFAULT_TABLE, type: 'table_notice', payload: closed });
        await expect(page.locator('.stage-zoom')).toContainText('Table closed.');
      }
      await centre.click();
      await expect(cell).toBeVisible();
      await page.waitForTimeout(700);
      const at = (await cell.boundingBox())!;
      await cell.click();
      await page.waitForTimeout(3000);
      return { x: at.x + at.width / 2, y: at.y + at.height / 2 };
    };
    const runs: string[] = [];
    const failures: string[] = [];
    const check = async (label: string) => {
      const end = await look(page);
      const bad = end.view === OWN && end.sides !== 'visible';
      runs.push(`${label}:${end.view === OWN ? 'own' : 'other'}:${end.sides}/${end.stage}/${end.table}`);
      if (bad && failures.length < 1) failures.push(JSON.stringify({ label, ...end, engine: await engineView(page), probe: await probe(page) }));
      return bad;
    };
    for (let cycle = 0; cycle < CYCLES; cycle++) {
      const spot = await open();
      if (await check(`fresh${cycle}`)) continue;
      for (const delay of set.delays) {
        await centre.click();
        await page.waitForTimeout(delay);
        await page.mouse.click(spot.x, spot.y);
        await page.waitForTimeout(3000);
        if (await check(`d${delay}`)) break;
        if ((await look(page)).view !== OWN) break;
      }
    }
    expect(failures.map(f => f.slice(0, 400)), `${runs.length} checks; not the usual end state: ${runs.filter(r => !r.endsWith(':own:visible/visible/visible')).join(' ')}`).toEqual([]);
  });
}
