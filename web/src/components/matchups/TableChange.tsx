import { Component } from 'react';
import { GLIDE_MS } from '@/lib/glide';
import { prefersReducedMotion } from '@/lib/layout';
import { EASE } from '@/lib/tokens';

type Shot = { box: DOMRect; background: string; text: string | null };
type Shots = Map<string, Shot>;
type Props = { table: string; glides: boolean; frame: React.RefObject<HTMLElement | null>; children: React.ReactNode };

const TIMING = { duration: GLIDE_MS, easing: EASE };
const glidingParts = (frame: HTMLElement) => [...frame.querySelectorAll<HTMLElement>('[data-glide]')].map(el => [el.dataset.glide!, el] as const);

function glideFrom(el: HTMLElement & { currentCSSZoom?: number }, was: DOMRect) {
  const now = el.getBoundingClientRect(), zoom = el.currentCSSZoom ?? 1;
  const x = (was.left - now.left) / zoom, y = (was.top - now.top) / zoom, wide = now.width ? was.width / now.width : 1, high = now.height ? was.height / now.height : 1;
  if (Math.abs(x) <= 0.5 && Math.abs(y) <= 0.5 && Math.abs(wide - 1) <= 0.01 && Math.abs(high - 1) <= 0.01) return;
  el.animate([{ transform: `translate(${x}px, ${y}px) scale(${wide}, ${high})`, transformOrigin: '0 0' }, { transform: 'none', transformOrigin: '0 0' }], TIMING);
}

function fadeFrom(el: HTMLElement, background: string) {
  const now = getComputedStyle(el);
  el.animate([{ backgroundColor: background, color: 'rgba(0, 0, 0, 0)' }, { backgroundColor: now.backgroundColor, color: now.color }], TIMING);
}

export default class TableChange extends Component<Props, object, Shots | null> {
  getSnapshotBeforeUpdate(prev: Props) {
    const { table, glides, frame } = this.props;
    if (prev.table === table || !glides || !prev.glides || !frame.current || prefersReducedMotion()) return null;
    return new Map(glidingParts(frame.current).map(([name, el]) => {
      el.getAnimations().forEach(a => a.cancel());
      return [name, { box: el.getBoundingClientRect(), background: getComputedStyle(el).backgroundColor, text: el.textContent }];
    }));
  }
  componentDidUpdate(_: Props, __: object, shots: Shots | null) {
    if (!shots) return;
    for (const [name, el] of glidingParts(this.props.frame.current!)) {
      const was = shots.get(name);
      if (!was) { el.animate({ opacity: [0, 1] }, TIMING); continue; }
      glideFrom(el, was.box);
      if (el.tagName === 'TD' && was.text !== el.textContent) fadeFrom(el, was.background);
    }
  }
  render() { return this.props.children; }
}
