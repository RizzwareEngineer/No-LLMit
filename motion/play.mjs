import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { FRAME, Page } from './browser.mjs';
import { scenes } from './scenes.mjs';

const [name, recording, out, ...sides] = process.argv.slice(2);
const scene = scenes[name], every = +(process.env.SHOT_EVERY ?? 3);
const all = JSON.parse(fs.readFileSync(recording, 'utf8'));
const rec = { messages: all.streams[scene.stream], answers: all.answers };
rec.messages = rec.messages.filter(m => m.at < rec.messages[0].at + scene.length + 5000);
const pictures = path.join(out, 'pictures');
fs.mkdirSync(pictures, { recursive: true });

const mouse = (page, type, x, y, more) => page.input('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1, ...more });
const KEYS = { Escape: 27, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40 };

async function place(page, { css, text, nth }) {
  const box = await page.evaluate(`window.__at(${JSON.stringify(css)}, ${JSON.stringify(text)}, ${JSON.stringify(nth)})`);
  if (!box) throw new Error(`nothing to see at ${page.elapsed} ms for ${css} ${text ?? ''}`);
  return [box[0] + box[2] / 2, box[1] + box[3] / 2];
}

async function act(page, a, later) {
  if (a.kind === 'click' || a.kind === 'point') {
    const [x, y] = await place(page, a);
    mouse(page, 'mouseMoved', x, y);
    if (a.kind === 'click') {
      later(FRAME * 2, () => mouse(page, 'mousePressed', x, y));
      later(FRAME * 5, () => mouse(page, 'mouseReleased', x, y));
    }
  } else if (a.kind === 'key') {
    const code = { key: a.key, code: a.key, windowsVirtualKeyCode: KEYS[a.key] };
    page.input('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...code });
    later(FRAME * 3, () => page.input('Input.dispatchKeyEvent', { type: 'keyUp', ...code }));
  } else if (a.kind === 'js') {
    await page.evaluate(a.code);
  }
}

async function play(side) {
  const [label, url] = side.split('=');
  const page = await Page.open(url, scene.size, rec), frames = [], started = Date.now();
  let queue = scene.acts.map(a => ({ at: a.at, run: () => act(page, a, (wait, run) => queue.push({ at: page.elapsed + wait, run })) }));
  try {
    for (let n = 0; page.elapsed < scene.length; n++) {
      const due = queue.filter(q => q.at <= page.elapsed);
      queue = queue.filter(q => q.at > page.elapsed);
      for (const q of due) await q.run();
      const at = page.elapsed, data = await page.frame(n % every === 0);
      const stuck = page.inputs.find(i => i.failed || page.elapsed - i.at > 1000);
      if (stuck) throw new Error(`${stuck.name} of ${stuck.at} ms ${stuck.failed ?? 'was not taken'}`);
      if (n % every) continue;
      const hash = data ? createHash('sha1').update(data).digest('hex') : frames.at(-1)?.hash ?? null;
      if (data) { const file = path.join(pictures, `${hash}.png`); if (!fs.existsSync(file)) fs.writeFileSync(file, Buffer.from(data, 'base64')); }
      frames.push({ at, hash });
    }
    const state = await page.evaluate(`JSON.stringify({ now: Date.now(), performance: Math.round(performance.now()), streams: window.__streams, title: document.title, y: scrollY })`);
    console.log(`${name} ${label}: ${frames.length} pictures, ${new Set(frames.map(f => f.hash)).size} different, ${((Date.now() - started) / 1000).toFixed(1)} s for ${scene.length / 1000} s, ${state}`);
  } catch (e) {
    console.log(`${name} ${label}: FAILED at ${page.elapsed} ms: ${e.message}`);
    process.exitCode = 1;
  }
  if (page.errors.length) console.log(`${name} ${label}: ${page.errors.length} errors in the page, first: ${page.errors[0].slice(0, 600)}`);
  page.close();
  fs.writeFileSync(path.join(out, `${label}.json`), JSON.stringify({ errors: page.errors, frames }));
}

await Promise.all(sides.map(play));
