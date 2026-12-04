type SoundKind = 'deal' | 'flip' | 'chip' | 'push' | 'showdown' | 'shuffle' | 'overtake' | 'lead';

export const RIFFLE = { start: 0.22, gap: 0.04, land: 0.08, cards: 12, square: 0.8, length: 0.9 };

const STORAGE_KEY = 'nollmit:sound';
let ctx: AudioContext | null = null;
let noise: AudioBuffer | null = null;
let whooshNoise: AudioBuffer | null = null;
let enabled: boolean | null = null;
let raceUntil = 0;
let dealUntil = 0;
const listeners = new Set<() => void>();

const IDLE_MS = 10000;
let parked = false;
let nap: ReturnType<typeof setTimeout> | undefined;
const rest = () => {
  clearTimeout(nap);
  nap = setTimeout(() => {
    if (ctx?.state !== 'running') return;
    parked = true;
    void ctx.suspend();
  }, IDLE_MS);
};

function unlock() {
  ctx ??= new AudioContext();
  parked = false;
  if (ctx.state === 'suspended') void ctx.resume();
  rest();
}

export function isSoundOn(): boolean {
  if (enabled === null) {
    try {
      enabled = localStorage.getItem(STORAGE_KEY) === 'on';
    } catch {
      enabled = false;
    }
  }
  return enabled;
}

export function unlockOnFirstGesture() {
  const once = () => {
    window.removeEventListener('pointerdown', once);
    window.removeEventListener('keydown', once);
    try {
      if (isSoundOn()) unlock();
    } catch {}
  };
  window.addEventListener('pointerdown', once);
  window.addEventListener('keydown', once);
  return () => { window.removeEventListener('pointerdown', once); window.removeEventListener('keydown', once); };
}

export function subscribeSound(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setSoundOn(on: boolean) {
  try {
    if (on) unlock();
    enabled = on;
    localStorage.setItem(STORAGE_KEY, on ? 'on' : 'off');
  } catch {
  } finally {
    listeners.forEach(l => l());
  }
}

function getNoise(c: AudioContext) {
  if (!noise) {
    noise = c.createBuffer(1, Math.ceil(c.sampleRate * 0.08), c.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
  }
  return noise;
}

function flick(c: AudioContext, at: number, length: number, freq: number, peak: number) {
  const src = c.createBufferSource();
  const filter = c.createBiquadFilter();
  const gain = c.createGain();
  src.buffer = getNoise(c);
  filter.type = 'bandpass';
  filter.frequency.value = freq;
  gain.gain.setValueAtTime(peak, at);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
  src.connect(filter).connect(gain).connect(c.destination);
  src.start(at, 0, length);
}

function tone(c: AudioContext, freq: number, start: number, length: number, type: OscillatorType, peak: number) {
  const osc = c.createOscillator();
  const gain = c.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(peak, start + 0.005);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
  osc.connect(gain).connect(c.destination);
  osc.start(start);
  osc.stop(start + length + 0.02);
}

export function playSound(kind: SoundKind) {
  if (enabled && ctx && parked && ctx.state === 'suspended') {
    parked = false;
    void ctx.resume().then(() => playSound(kind), () => {});
    return;
  }
  if (!enabled || !ctx || ctx.state !== 'running') return;
  rest();
  const c = ctx;
  const now = c.currentTime;
  if (kind === 'overtake' || kind === 'lead') {
    if (kind === 'overtake' && now < raceUntil) return;
    const at = Math.max(now, raceUntil);
    if (kind === 'overtake') {
      if (!whooshNoise) {
        whooshNoise = c.createBuffer(1, Math.ceil(c.sampleRate * 0.12), c.sampleRate);
        const data = whooshNoise.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      }
      const src = c.createBufferSource();
      const filter = c.createBiquadFilter();
      const gain = c.createGain();
      src.buffer = whooshNoise;
      filter.type = 'bandpass';
      filter.Q.value = 1.2;
      filter.frequency.setValueAtTime(700, at);
      filter.frequency.exponentialRampToValueAtTime(2600, at + 0.12);
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.09, at + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.12);
      src.connect(filter).connect(gain).connect(c.destination);
      src.start(at);
      raceUntil = at + 0.12;
    } else {
      tone(c, 1318.5, at, 0.22, 'sine', 0.09);
      tone(c, 1975.5, at + 0.07, 0.3, 'sine', 0.07);
      raceUntil = at + 0.39;
    }
    return;
  }
  if (kind === 'deal') {
    const at = Math.max(now, dealUntil);
    const src = c.createBufferSource();
    const filter = c.createBiquadFilter();
    const gain = c.createGain();
    src.buffer = getNoise(c);
    src.playbackRate.value = 0.9 + Math.random() * 0.2;
    filter.type = 'bandpass';
    filter.frequency.value = 1900 + Math.random() * 600;
    filter.Q.value = 0.8;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(0.07, at + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.06);
    src.connect(filter).connect(gain).connect(c.destination);
    src.start(at, 0, 0.065);
    dealUntil = at + 0.065;
  } else if (kind === 'shuffle') {
    const at = now - (c.outputLatency || 0);
    for (let i = 0; i < RIFFLE.cards * 3; i++) {
      const land = RIFFLE.start + Math.floor(i / 3) * RIFFLE.gap + RIFFLE.land + (i % 3) * (RIFFLE.gap / 3);
      flick(c, Math.max(now, at + land + Math.random() * 0.004), 0.01, 2800 + Math.random() * 2400, 0.06 + Math.random() * 0.08);
    }
    flick(c, Math.max(now, at + RIFFLE.length), 0.05, 900, 0.2);
  } else if (kind === 'flip') {
    flick(c, now, 0.05, 1300, 0.12);
    flick(c, now + 0.03, 0.04, 2200, 0.06);
  } else if (kind === 'push') {
    for (let i = 0; i < 7; i++) {
      const at = now + i * 0.035 + Math.random() * 0.01;
      tone(c, 900 + Math.random() * 300, at, 0.06, 'triangle', 0.06);
    }
    tone(c, 140, now, 0.22, 'sine', 0.14);
    flick(c, now + 0.24, 0.08, 500, 0.18);
  } else if (kind === 'chip') {
    tone(c, 2400, now, 0.05, 'triangle', 0.12);
    tone(c, 3100, now + 0.045, 0.05, 'triangle', 0.09);
  } else {
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(c, f, now + i * 0.08, 0.3, 'triangle', 0.12));
  }
}
