import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { standIns } from './standins.mjs';

const [webDir, rounds, ...sides] = process.argv.slice(2);
const { chromium } = createRequire(path.resolve(webDir, 'package.json'))('playwright');
const browser = await chromium.launch(), found = {};
const median = xs => [...xs].sort((a, b) => a - b)[xs.length >> 1];

async function measure(side, scene) {
  const [label, where] = side.split('='), [url, recording] = where.split('#');
  const all = JSON.parse(fs.readFileSync(recording, 'utf8')), stream = all.streams[1], start = stream[0].at - 200;
  const rec = { answers: Object.fromEntries(Object.entries(all.answers).map(([k, v]) => [k, v.map(a => ({ ...a, at: a.at - start }))])), messages: stream.filter(m => m.at < start + 60_000).map(m => ({ ...m, at: m.at - start })) };
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } }), page = await context.newPage();
  await page.addInitScript(`{ const rec = ${JSON.stringify(rec)}, zero = Date.now(); for (const list of [rec.messages, ...Object.values(rec.answers)]) for (const x of list) x.at += zero; (${standIns})(rec); }`);
  await page.goto(url);
  await page.waitForTimeout(3000);
  await page.click('[data-stats-button]');
  await page.waitForTimeout(3000);
  const cdp = await context.newCDPSession(page);
  await cdp.send('Performance.enable');
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const spent = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));
  await page.evaluate(() => { window.__steps = []; let last = performance.now(); const step = t => { window.__steps.push(t - last); last = t; requestAnimationFrame(step); }; requestAnimationFrame(step); });
  const before = await spent();
  await page.click(scene.css, { position: scene.at });
  await page.waitForTimeout(8000);
  const after = await spent(), steps = (await page.evaluate(() => window.__steps)).slice(1);
  const long = steps.filter(s => s > 50);
  ((found[scene.name] ??= {})[label] ??= []).push({
    pictures: steps.length, long: long.length, longest: Math.round(Math.max(...steps)), stalled: Math.round(long.reduce((a, b) => a + b, 0)), middle: Math.round(median(steps)),
    work: Math.round((after.TaskDuration - before.TaskDuration) * 1000), script: Math.round((after.ScriptDuration - before.ScriptDuration) * 1000),
    layout: Math.round((after.LayoutDuration - before.LayoutDuration) * 1000), style: Math.round((after.RecalcStyleDuration - before.RecalcStyleDuration) * 1000),
  });
  await context.close();
}

const scenes = [{ name: 'replay', css: '[data-stats-replay]' }, { name: 'Trends opens', css: '#race-panel', at: { x: 30, y: 20 } }, { name: 'back to the table', css: '[data-desk-bar] [data-bar-item="table"]' }];
for (const scene of scenes) for (let i = 0; i < +rounds; i++) for (const side of i % 2 ? [...sides].reverse() : sides) await measure(side, scene);
await browser.close();
const lines = ['first 8 seconds, processor slowed 4 times, middle of the rounds (least to most)'];
for (const [name, by] of Object.entries(found)) for (const [label, runs] of Object.entries(by)) lines.push(`${name.padEnd(18)} ${label.padEnd(5)} ${Object.keys(runs[0]).map(k => { const v = runs.map(r => r[k]); return `${k} ${median(v)} (${Math.min(...v)} to ${Math.max(...v)})`; }).join(', ')}`);
console.log(lines.join('\n'));
