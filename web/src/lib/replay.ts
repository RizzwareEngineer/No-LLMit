export const PLAY_MS = 120_000;

export type ReplayClock = { readonly start: number | null; readonly speed: number; readonly held: number | null };
export type ReplayEvent =
  | { type: 'play'; at: number; speed?: number }
  | { type: 'skip' }
  | { type: 'pause'; progress: number }
  | { type: 'resume'; at: number; speed?: number }
  | { type: 'seek'; to: number; at: number; progress: number };

const LAST_BEFORE_LIVE = 1 - Number.EPSILON / 2;

export const REPLAY_IDLE: ReplayClock = { start: null, speed: 1, held: null };

export function replayClock(clock: ReplayClock, e: ReplayEvent): ReplayClock {
  switch (e.type) {
    case 'play': return { start: e.at, speed: e.speed || 1, held: null };
    case 'skip': return { ...clock, start: -Infinity, held: null };
    case 'pause': return e.progress < 1 ? { ...clock, held: e.progress } : clock;
    case 'resume': {
      if (clock.held === null) return clock;
      const speed = e.speed || 1;
      return { start: e.at - (clock.held * PLAY_MS) / speed, speed, held: null };
    }
    case 'seek': {
      const to = Math.min(LAST_BEFORE_LIVE, Math.max(0, e.to));
      let { start, held } = clock;
      if (held !== null || start === null || e.progress >= 1) held = to;
      else start = e.at - (to * PLAY_MS) / clock.speed;
      if (start === null || start === -Infinity) start = e.at;
      return { ...clock, start, held };
    }
  }
}

export const replayProgress = (clock: ReplayClock, t: number) =>
  clock.held !== null ? clock.held : clock.start === null ? 1 : Math.min(1, Math.max(0, ((t - clock.start) * clock.speed) / PLAY_MS));

export function replayFrame(clock: ReplayClock, t: number, was: number) {
  const progress = replayProgress(clock, t);
  return { progress, step: progress > was && progress < 1 && clock.held === null ? progress - was : 0 };
}

export const TIMELINE_EVERY = 25;
export const timelineRefresh = (hands: number | undefined) => (hands === undefined ? undefined : Math.floor(hands / TIMELINE_EVERY));
export type TimelineAsk = { readonly times: number; readonly hands: number; readonly replaying: boolean };
export function timelineAsk(was: TimelineAsk | undefined, hands: number | undefined, known: number | undefined, replaying: boolean) {
  if (hands === undefined) return was;
  const due = !was || (replaying
    ? hands > (known ?? 0) && (!was.replaying || hands !== was.hands)
    : timelineRefresh(hands) !== timelineRefresh(was.hands));
  const next = { times: (was?.times ?? 0) + (due ? 1 : 0), hands: due || replaying ? hands : was.hands, replaying };
  return was && !due && was.hands === next.hands && was.replaying === replaying ? was : next;
}
export const atHands = <T extends { hands: number }>(tl: T | null, hands: number | undefined) => (tl && hands !== undefined && hands > tl.hands ? { ...tl, hands } : tl);

const ROUNDING = 1e-6;
export const replayHand = (progress: number, hands: number) => (progress < 1 ? Math.floor(progress * hands + ROUNDING) : null);
