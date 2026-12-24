import { afterEach, describe, expect, it, vi } from 'vitest';
import { unlockOnFirstGesture } from './sound';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('the first-gesture sound unlock', () => {
  it.each(['pointerdown', 'keydown'])('starts a remembered sound on the first %s, once', async gesture => {
    vi.useFakeTimers();
    vi.resetModules();
    let made = 0, resumed = 0;
    vi.stubGlobal('window', new EventTarget());
    vi.stubGlobal('localStorage', { getItem: () => 'on' });
    vi.stubGlobal('AudioContext', class {
      state = 'suspended';
      constructor() { made++; }
      resume() { resumed++; return Promise.resolve(); }
      suspend() { return Promise.resolve(); }
    });
    const sound = await import('./sound');
    sound.unlockOnFirstGesture();
    expect([made, resumed], 'before a gesture').toEqual([0, 0]);
    window.dispatchEvent(new Event(gesture));
    expect([made, resumed], 'after the first gesture').toEqual([1, 1]);
    window.dispatchEvent(new Event('pointerdown'));
    window.dispatchEvent(new Event('keydown'));
    expect([made, resumed], 'after later gestures').toEqual([1, 1]);
  });

  it('hands back a cleanup that takes both listeners off, so a later pointerdown or keydown makes no AudioContext', () => {
    vi.useFakeTimers();
    let made = 0;
    vi.stubGlobal('window', new EventTarget());
    vi.stubGlobal('localStorage', { getItem: () => 'on' });
    vi.stubGlobal('AudioContext', class {
      state = 'suspended';
      constructor() { made++; }
      resume() { return Promise.resolve(); }
      suspend() { return Promise.resolve(); }
    });
    const cleanup = unlockOnFirstGesture();
    cleanup();
    window.dispatchEvent(new Event('pointerdown'));
    window.dispatchEvent(new Event('keydown'));
    expect(made).toBe(0);
  });
});

type Kind = Parameters<typeof import('./sound').playSound>[0];
const EVERY_KIND: Record<Kind, true> = { deal: true, flip: true, chip: true, push: true, showdown: true, shuffle: true, overtake: true, lead: true };
const SILENCE = 0.001;

class FakeParam {
  private scheduled: number[] = [];
  value: number;
  constructor(value = 0) { this.value = value; }
  setValueAtTime(v: number) { this.scheduled.push(v); }
  exponentialRampToValueAtTime(v: number) { this.scheduled.push(v); }
  peak() { return this.scheduled.length ? Math.max(...this.scheduled) : this.value; }
}

class FakeNode {
  outputs: FakeNode[] = [];
  connect(to: FakeNode) { this.outputs.push(to); return to; }
}
class FakeGain extends FakeNode { gain = new FakeParam(1); }
class FakeFilter extends FakeNode { frequency = new FakeParam(); Q = new FakeParam(); }
class FakeSource extends FakeNode {
  started = false;
  buffer?: { getChannelData(): Float32Array } | null;
  frequency = new FakeParam();
  playbackRate = new FakeParam(1);
  start() { this.started = true; }
  stop() {}
}

function fakeAudio() {
  const destination = new FakeNode();
  const sources: FakeSource[] = [];
  const source = () => { const made = new FakeSource(); sources.push(made); return made; };
  class Context {
    state = 'running';
    currentTime = 0;
    sampleRate = 8000;
    destination = destination;
    createOscillator = source;
    createBufferSource = () => Object.assign(source(), { buffer: null });
    createGain = () => new FakeGain();
    createBiquadFilter = () => new FakeFilter();
    createBuffer(_channels: number, length: number) { const data = new Float32Array(length); return { getChannelData: () => data }; }
  }
  return { Context, destination, sources };
}

const heardFrom = (node: FakeNode, destination: FakeNode): boolean =>
  node === destination || (!(node instanceof FakeGain && node.gain.peak() <= SILENCE) && node.outputs.some(next => heardFrom(next, destination)));

describe('every kind of sound', () => {
  it.each(Object.keys(EVERY_KIND) as Kind[])('%s starts its sources, each connected to the speakers through a gain that rises above silence', async kind => {
    vi.useFakeTimers();
    vi.resetModules();
    const { Context, destination, sources } = fakeAudio();
    vi.stubGlobal('AudioContext', Context);
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
    const { playSound, setSoundOn } = await import('./sound');
    setSoundOn(true);
    playSound(kind);
    expect(sources.length).toBeGreaterThan(0);
    expect(sources.filter(s => !s.started), 'never started').toEqual([]);
    expect(sources.filter(s => s.buffer !== undefined && !s.buffer?.getChannelData().some(Boolean)), 'nothing to play').toEqual([]);
    expect(sources.filter(s => !heardFrom(s, destination)), 'not heard').toEqual([]);
  });
});
