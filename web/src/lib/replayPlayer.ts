import { REPLAY_IDLE, type ReplayClock, type ReplayEvent, replayClock, replayFrame, replayHand } from '@/lib/replay';
import { createStore, usePick } from '@/lib/store';
import { type Timeline, lastAtOrBefore } from '@/lib/timeline';

const LIVE = { clock: REPLAY_IDLE, progress: 1, step: 0 };
const player = createStore(LIVE);
let frame = 0;
const testSpeed = () => (window as { __replaySpeed?: number }).__replaySpeed;
function tick(t: number, next: ReplayClock = player.get().clock) {
  player.set({ clock: next, ...replayFrame(next, t, player.get().progress) });
  cancelAnimationFrame(frame);
  const { clock, progress } = player.get();
  if (progress < 1 && clock.held === null) frame = requestAnimationFrame(t => tick(t));
}
const send = (e: ReplayEvent, t = performance.now()) => tick(t, replayClock(player.get().clock, e));

export const replaySpeed = () => player.get().clock.speed;
export const replayStep = () => player.get().step;
export const playReplay = () => { const at = performance.now(); send({ type: 'play', at, speed: testSpeed() }, at); };
export const skipReplay = () => send({ type: 'skip' }, 0);
export const pauseReplay = () => { const { progress } = player.get(); if (progress < 1) send({ type: 'pause', progress }); };
export const resumeReplay = () => { if (player.get().clock.held !== null) send({ type: 'resume', at: performance.now(), speed: testSpeed() }); };
export const seekReplay = (to: number) => send({ type: 'seek', to, at: performance.now(), progress: player.get().progress });

export const useReplay = <T,>(select: (progress: number) => T) => usePick(player, LIVE, ({ progress }) => select(progress));
export const useReplayHeld = () => usePick(player, LIVE, ({ clock }) => clock.held !== null);
export const useReplayHand = (tl: Timeline | null) => useReplay(p => (tl ? replayHand(p, tl.hands) : null));

export const useReplaySnap = (tl: Timeline | null) => useReplay(p => {
  const hand = tl && replayHand(p, tl.hands);
  return hand === null ? null : tl!.snaps[lastAtOrBefore(tl!.snaps, hand)] ?? 0;
});
