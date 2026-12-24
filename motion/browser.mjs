import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { standIns } from './standins.mjs';

export const FRAME = 16;
const FLAGS = [
  '--deterministic-mode', '--enable-begin-frame-control', '--run-all-compositor-stages-before-draw', '--disable-new-content-rendering-timeout',
  '--disable-threaded-animation', '--disable-threaded-scrolling', '--disable-checker-imaging', '--disable-image-animation-resync', '--enable-surface-synchronization',
  '--no-sandbox', '--disable-gpu', '--force-color-profile=srgb', '--disable-lcd-text', '--hide-scrollbars', '--no-first-run', '--mute-audio',
  '--disable-features=BackForwardCache,ProactivelySwapBrowsingInstance', '--autoplay-policy=no-user-gesture-required',
  '--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4',
];
const PATIENCE = 60_000;

class Pipe {
  count = 0;
  waiting = new Map();
  listeners = new Map();
  constructor(scale, phone) {
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'motion-'));
    this.proc = spawn(process.env.SHELL_BIN, [...FLAGS.filter(f => !phone || !f.startsWith('--blink-settings')), `--force-device-scale-factor=${scale}`, `--user-data-dir=${profile}`, '--remote-debugging-pipe'], { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] });
    this.log = '';
    this.proc.stderr.on('data', d => { this.log = (this.log + d).slice(-4000); });
    let parts = [];
    this.proc.stdio[4].on('data', chunk => {
      let from = 0;
      for (let to; (to = chunk.indexOf(0, from)) >= 0; from = to + 1) {
        parts.push(chunk.subarray(from, to));
        this.take(JSON.parse(Buffer.concat(parts).toString()));
        parts = [];
      }
      if (from < chunk.length) parts.push(chunk.subarray(from));
    });
  }
  take({ id, result, error, method, params }) {
    if (id === undefined) { for (const hear of this.listeners.get(method) ?? []) hear(params); return; }
    const { ok, no, name, timer } = this.waiting.get(id);
    this.waiting.delete(id);
    clearTimeout(timer);
    if (error) no(new Error(`${name}: ${error.message}`)); else ok(result);
  }
  send(name, params = {}, sessionId) {
    const id = ++this.count;
    return new Promise((ok, no) => {
      const timer = setTimeout(() => no(new Error(`${name} gave no answer in ${PATIENCE / 1000} s\n${this.log}`)), PATIENCE);
      this.waiting.set(id, { ok, no, name, timer });
      this.proc.stdio[3].write(JSON.stringify({ id, method: name, params, sessionId }) + '\0');
    });
  }
  on(method, hear) { this.listeners.set(method, [...(this.listeners.get(method) ?? []), hear]); }
  close() { this.proc.kill('SIGKILL'); }
}

export class Page {
  elapsed = 0;
  inputs = [];
  errors = [];
  static async open(url, { width, height, scale = 1, phone = false }, rec) {
    const page = new Page(), pipe = page.pipe = new Pipe(scale, phone);
    const { targetId } = await pipe.send('Target.createTarget', { url: 'about:blank', width, height, enableBeginFrameControl: true });
    const { sessionId } = await pipe.send('Target.attachToTarget', { targetId, flatten: true });
    page.send = (name, params) => pipe.send(name, params, sessionId);
    pipe.on('Runtime.exceptionThrown', e => page.errors.push(e.exceptionDetails.exception?.description ?? e.exceptionDetails.text));
    pipe.on('Runtime.consoleAPICalled', e => { if (e.type === 'error') page.errors.push(e.args.map(a => a.value ?? a.description).join(' ')); });
    pipe.on('Emulation.virtualTimeBudgetExpired', () => page.spent?.());
    await page.send('Page.enable');
    await page.send('Runtime.enable');
    await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: phone });
    if (phone) await page.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await page.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await page.send('Page.navigate', { url: `${url}/why-hands.json` });
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `(${standIns})(${JSON.stringify(rec)})` });
    page.wall = Date.now();
    page.base = (await page.send('Emulation.setVirtualTimePolicy', { policy: 'pause', initialVirtualTime: rec.start / 1000 })).virtualTimeTicksBase;
    await page.send('HeadlessExperimental.beginFrame', { frameTimeTicks: page.base });
    page.arrived = page.send('Page.navigate', { url });
    return page;
  }
  async evaluate(expression) {
    const { result, exceptionDetails } = await this.send('Runtime.evaluate', { expression, returnByValue: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  }
  input(name, params) {
    const entry = { at: this.elapsed, name, failed: null };
    this.inputs.push(entry);
    this.send(name, { ...params, timestamp: (this.wall + this.elapsed) / 1000 }).then(() => { this.inputs = this.inputs.filter(i => i !== entry); }, e => { entry.failed = e; });
  }
  async frame(shot) {
    const drawn = await this.send('HeadlessExperimental.beginFrame', {
      frameTimeTicks: this.base + this.elapsed + 0.01, interval: FRAME,
      ...(shot && { screenshot: { format: 'png', optimizeForSpeed: true } }),
    });
    const spent = new Promise((ok, no) => {
      const timer = setTimeout(() => no(new Error(`time stood still at ${this.elapsed} ms\n${this.pipe.log}`)), PATIENCE);
      this.spent = () => { clearTimeout(timer); ok(); };
    });
    await this.send('Emulation.setVirtualTimePolicy', { policy: 'pauseIfNetworkFetchesPending', budget: FRAME, maxVirtualTimeTaskStarvationCount: 100_000 });
    await spent;
    this.elapsed += FRAME;
    return drawn.screenshotData;
  }
  close() { this.pipe.close(); }
}
