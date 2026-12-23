import { GLIDE_MS, OUT } from '@/lib/glide';
import { prefersReducedMotion } from '@/lib/layout';
import { currentScreen, pageTo, setScreen, stopPaging } from '@/lib/paging';
import { type Tile, isTile } from '@/lib/statsScreens';
import { createStore, usePick } from '@/lib/store';
import { ALL_SMALL, type TileState, type TileStep, tileStep } from '@/components/stats/tiles';

const FADE_OUT_MS = OUT.duration * 1000;
const FADE_IN_MS = 380;
const SETTLE_MS = 50;
const LATE_MS = 1500;
const WAITED_MS = 80;

export const PANEL_ID: Record<Tile, string> = { race: 'race-panel', 'stats-table': 'stats-panel', pairwise: 'pairwise-panel' };

const tiles = createStore(ALL_SMALL);
export const { get: tileState, subscribe: onTileState } = tiles;
export const useTiles = <T,>(pick: (s: TileState) => T) => usePick(tiles, ALL_SMALL, pick);

function send(step: TileStep) {
  const was = tiles.get();
  tiles.set(tileStep(was, step));
  return tiles.get() !== was;
}

let pointer: readonly [number, number] = [NaN, NaN];
export function movePointer(x: number, y: number) {
  pointer = [x, y];
  send({ type: 'pointer moved', to: pointer });
}

const wait = (ms: number) => new Promise<void>(done => (ms > 0 ? setTimeout(done, ms) : done()));
const twoFrames = () => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done())));
const unlessReduced = (ms: number) => (prefersReducedMotion() ? 0 : ms);

const scrollToStart = (el: Element | null | undefined) => new Promise<void>(done => {
  if (!el || prefersReducedMotion() || (!el.scrollTop && !el.scrollLeft)) return done();
  const top = el.scrollTop, left = el.scrollLeft;
  const frames = Math.min(20, Math.max(8, Math.ceil((Math.max(top, left) * Math.PI) / 40)));
  let frame = 0;
  const step = () => {
    const rest = 1 - (1 - Math.cos((Math.PI * ++frame) / frames)) / 2;
    el.scrollTo({ top: Math.round(top * rest), left: Math.round(left * rest), behavior: 'instant' });
    if (frame < frames) requestAnimationFrame(step); else done();
  };
  requestAnimationFrame(step);
});

let grownLate: ReturnType<typeof setTimeout> | undefined, release: ReturnType<typeof setTimeout> | undefined;

function begin(panel: HTMLElement | null, screen: string) {
  clearTimeout(release);
  panel?.focus({ preventScroll: true });
  setScreen(screen);
  pageTo('stats');
}

function settle() {
  if (!send({ type: 'settled', at: performance.now() })) return;
  stopPaging();
  release = setTimeout(() => {
    const { waiting } = tiles.get();
    if (send({ type: 'waited' })) waiting?.();
  }, WAITED_MS);
}

export function openTile(tile: Tile) {
  if (!send({ type: 'open', tile, pointer })) return;
  begin(document.getElementById(PANEL_ID[tile]), tile);
  grownLate = setTimeout(tileGrown, unlessReduced(GLIDE_MS + LATE_MS));
}

export async function tileGrown() {
  if (!send({ type: 'grown', at: performance.now() })) return;
  clearTimeout(grownLate);
  await wait(unlessReduced(FADE_IN_MS));
  settle();
}

export async function closeTile() {
  const { tile } = tiles.get();
  if (!tile || !isTile(currentScreen()) || !send({ type: 'close', pointer })) return;
  const panel = document.getElementById(PANEL_ID[tile]);
  begin(panel, 'stats');
  await Promise.all([scrollToStart(panel?.querySelector('.panel-scroll')), wait(unlessReduced(FADE_OUT_MS))]);
  await twoFrames();
  send({ type: 'faded' });
  await wait(unlessReduced(GLIDE_MS) + SETTLE_MS);
  settle();
}

export const afterTileMove = (run: () => void) => send({ type: 'wait', run });
export const tileOutOfSight = () => send({ type: 'out of sight' });
export function forgetTiles() {
  clearTimeout(grownLate);
  clearTimeout(release);
  tiles.set(ALL_SMALL);
}
