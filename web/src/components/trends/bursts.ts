import { modelColor } from '@/lib/families';
import { replaySpeed } from '@/components/replay/replayPlayer';
import { EASE } from '@/lib/tokens';

const BURST = { dots: 8, size: 5, reach: 12, ms: 900 }, LEAD_BURST = { dots: 14, size: 7, reach: 20, ms: 1600 };
const APART_MS = 300, MOST_AT_ONCE = 3, FRESH_MS = 400, STALE_MS = 2000;

type Point = { x: number; y: number };

function burst(layer: HTMLElement, { x, y }: Point, name: string, lead: boolean, done: () => void) {
  const { dots, size, reach, ms } = lead ? LEAD_BURST : BURST;
  const group = document.createElement('span');
  group.dataset.burst = name;
  group.style.cssText = `position:absolute;left:${x}px;top:${y}px`;
  layer.appendChild(group);
  for (let i = 0; i < dots; i++) {
    const angle = Math.PI / 2 + ((i + 0.2 + Math.random() * 0.6) / dots) * Math.PI, far = reach + Math.random() * reach * 0.8;
    const dot = document.createElement('span');
    dot.style.cssText = `position:absolute;left:${-size / 2}px;top:${-size / 2}px;width:${size}px;height:${size}px;border-radius:9999px;background:${modelColor(name)}`;
    group.appendChild(dot);
    dot.animate(
      [
        { transform: 'none', opacity: 1, easing: EASE },
        { transform: `translate(${Math.cos(angle) * far * 0.8}px, ${Math.sin(angle) * far * 0.8}px)`, opacity: 1, offset: 0.45 },
        { transform: `translate(${Math.cos(angle) * far}px, ${Math.sin(angle) * far}px) scale(0.4)`, opacity: 0 },
      ],
      { duration: ms / replaySpeed(), id: 'burst' },
    ).onfinish = () => { dot.remove(); if (!group.childElementCount) { group.remove(); done(); } };
  }
}

export function createBursts() {
  let waiting: { name: string; lead: boolean; at: number }[] = [], timer = 0, last = -Infinity;
  let layer: HTMLElement | null = null, tips = new Map<string, Point>();
  const shownAt = new Map<string, number>();

  const show = () => {
    clearTimeout(timer);
    const speed = replaySpeed(), now = performance.now();
    waiting = waiting.filter(w => now - w.at < STALE_MS / speed);
    if (!layer || !waiting.length || layer.childElementCount >= MOST_AT_ONCE) return;
    const wait = last + APART_MS / speed - now;
    if (wait > 0) { timer = window.setTimeout(show, wait); return; }
    const { name, lead } = waiting.shift()!, tip = tips.get(name);
    if (tip) {
      burst(layer, tip, name, lead, show);
      last = now;
      shownAt.set(name, now);
    }
    show();
  };
  const queue = (name: string, lead: boolean) => {
    const now = performance.now(), already = waiting.find(w => w.name === name);
    if (already) {
      already.at = now;
      if (lead && !already.lead) { already.lead = true; waiting = [already, ...waiting.filter(w => w !== already)]; }
    } else if (lead || now - (shownAt.get(name) ?? -Infinity) > FRESH_MS / replaySpeed()) {
      waiting[lead ? 'unshift' : 'push']({ name, lead, at: now });
    }
  };
  return {
    add(bursts: Map<string, boolean>) { bursts.forEach((lead, name) => queue(name, lead)); show(); },
    follow(to: HTMLElement | null, ends: Map<string, Point>) {
      [layer, tips] = [to, ends];
      layer?.querySelectorAll<HTMLElement>('[data-burst]').forEach(group => {
        const tip = tips.get(group.dataset.burst!);
        if (tip) Object.assign(group.style, { left: `${tip.x}px`, top: `${tip.y}px` });
      });
    },
    clear() { waiting = []; clearTimeout(timer); layer?.replaceChildren(); },
  };
}
