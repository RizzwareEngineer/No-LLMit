export const PLAY_MS = 60_000;

export type ReplayClock = { readonly start: number | null; readonly speed: number };
export type ReplayEvent = { type: 'play'; at: number; speed?: number } | { type: 'skip' };

export const REPLAY_IDLE: ReplayClock = { start: null, speed: 1 };

export function replayClock(clock: ReplayClock, e: ReplayEvent): ReplayClock {
  return e.type === 'play' ? { start: e.at, speed: e.speed || 1 } : { ...clock, start: -Infinity };
}

export const replayProgress = (clock: ReplayClock, t: number) =>
  clock.start === null ? 1 : Math.min(1, Math.max(0, ((t - clock.start) * clock.speed) / PLAY_MS));

export function replayFrame(clock: ReplayClock, t: number, was: number) {
  const progress = replayProgress(clock, t);
  return { progress, step: progress > was && progress < 1 ? progress - was : 0 };
}

export const replayHand = (progress: number, hands: number) => (progress < 1 ? Math.floor(progress * hands) : null);
