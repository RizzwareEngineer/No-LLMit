import type { Phase } from '@/lib/overviewMachine';
import { PAUSE_MS, TEXT_IN_MS, TEXT_OUT_MS, ZOOM_MS } from '@/lib/stageUnit';
import { EASE } from '@/lib/tokens';

type FromTo = readonly [number, number];
type Scene = { duration: number; easing: string; size?: FromTo; text?: FromTo; raised?: boolean; leaving?: boolean; overview: FromTo };
export type ZoomPhase = Exclude<Phase, 'leave' | 'push'>;

const SCENES: Record<ZoomPhase, Scene> = {
  grow: { duration: ZOOM_MS, easing: EASE, size: [0, 1], text: [0, 0], raised: true, overview: [1, 0] },
  fill: { duration: TEXT_IN_MS, easing: 'ease-out', text: [0, 1], raised: true, overview: [0, 0] },
  hold: { duration: PAUSE_MS, easing: 'linear', overview: [0, 0] },
  empty: { duration: TEXT_OUT_MS, easing: 'ease-out', text: [1, 0], leaving: true, overview: [0, 0] },
  shrink: { duration: ZOOM_MS, easing: EASE, size: [1, 0], text: [0, 0], raised: true, leaving: true, overview: [0, 1] },
};

const topAtRest = (small: Element) =>
  small.closest('[data-overview-cell]')!.getBoundingClientRect().bottom - small.parentElement!.getBoundingClientRect().height;

function placeIn(small: HTMLElement, table: HTMLElement, leaving = false) {
  const to = small.getBoundingClientRect(), from = table.getBoundingClientRect(), zoom = from.width / table.offsetWidth;
  const top = leaving ? topAtRest(small) : to.top;
  return `translate(${(to.left - from.left) / zoom}px, ${(top - from.top) / zoom}px) scale(${to.width / from.width})`;
}

const framesOf = ({ size, text, raised }: Scene, inCell: string) => [0, 1].map((i): Keyframe => ({
  ...(raised ? { zIndex: 30 } : {}),
  ...(size ? { transformOrigin: '0 0', transform: size[i] ? 'none' : inCell, '--lod-t': size[i] } : {}),
  ...(text ? { '--lod-o': text[i] } : {}),
}));

const fade = (at: FromTo) => at.map((opacity): Keyframe => ({ opacity }));

export function playZoom(phase: ZoomPhase, key: string, stage: HTMLElement, overview: HTMLElement | null): Animation[] {
  const small = document.querySelector<HTMLElement>(`[data-overview-cell="${key}"] [data-small-table]`), table = stage.querySelector<HTMLElement>('[data-desk-table]');
  if (!small || !table || !overview) return [];
  const scene = SCENES[phase], { duration, easing, text } = scene;
  const play = (e: Element, frames: Keyframe[]) => e.animate(frames, { duration, easing, fill: 'both' });
  const seen = [play(overview, fade(scene.overview))];
  if (!text) return seen;
  const arrows = scene.leaving ? document.querySelectorAll('[data-table-nav]') : [];
  const besides = [...stage.querySelectorAll('#phone-stats, [data-reasoning]'), ...arrows];
  return [...seen, play(table, framesOf(scene, placeIn(small, table, scene.leaving))), ...besides.map(e => play(e, fade(text)))];
}
