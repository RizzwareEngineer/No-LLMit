import { useEffect } from 'react';
import { BOXES_BEFORE_PAINT } from '@/lib/boxes';
import { FIT, FIT_ARGS, PHONE, PICTURE_ARGS, fitPicture, pageColumn, stageBox } from '@/lib/layout';
import { stageScale } from '@/lib/stageFit';

function fitStage(phone: string, box: typeof stageBox, scale: typeof stageScale, column: typeof pageColumn, f: typeof FIT) {
  const stage = document.querySelector<HTMLElement>('.stage-zoom'), screen = stage?.closest('section');
  if (!stage || !screen) return;
  const root = document.documentElement;
  const kp = parseFloat(root.style.getPropertyValue('--k')) || 1;
  let k = 1;
  if (window.matchMedia(phone).matches) stage.style.zoom = '';
  else {
    const cs = getComputedStyle(screen), bar = Math.max(0, parseFloat(cs.paddingBottom) - parseFloat(cs.paddingTop));
    const fitted = box(root.getBoundingClientRect().width || innerWidth, root.clientHeight || innerHeight, kp, bar, f, scale, column);
    k = fitted.k;
    stage.style.zoom = String(fitted.zoom);
    const c = `${fitted.width}px`;
    if (root.style.getPropertyValue('--col-w') !== c) root.style.setProperty('--col-w', c);
    screen.style.setProperty('--col-in', `${fitted.width / (fitted.k * kp)}px`);
  }
  const K = k * kp;
  screen.style.zoom = K !== 1 ? String(K) : '';
  screen.style.minHeight = K !== 1 ? `calc(100svh / ${K})` : '';
  const w = parseFloat(root.style.getPropertyValue('--col-w')) || Math.min(stage.getBoundingClientRect().width, screen.getBoundingClientRect().width);
  root.style.setProperty('--sz', String(Math.floor((k < 1 ? w / kp / 1480 : Math.max(0.85, w / kp / 1480)) * kp * 10000) / 10000));
}

export const BEFORE_PAINT = `(${fitPicture})(${PICTURE_ARGS});(${fitStage})(${FIT_ARGS});${BOXES_BEFORE_PAINT}`;

const fit = () => fitStage(PHONE, stageBox, stageScale, pageColumn, FIT);

export function useWindowFit(stage: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = stage.current, screen = el?.closest('section');
    if (!el || !screen) return;
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    ro.observe(screen);
    window.addEventListener('resize', fit);
    return () => { ro.disconnect(); window.removeEventListener('resize', fit); };
  }, [stage]);
}
