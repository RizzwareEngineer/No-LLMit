import { SLIDE_EASE, SLIDE_MS, UNIT_BOXES, type UnitBox, clipOf, pushOf, unitBoxAttr } from '@/lib/stageUnit';

export type Copy = { box: UnitBox; clip: HTMLElement; real: HTMLElement; copy: HTMLElement };

function copyOf(el: HTMLElement) {
  const copy = el.cloneNode(true) as HTMLElement;
  copy.classList.remove('stage-zoom');
  copy.querySelectorAll('[id]').forEach(e => e.removeAttribute('id'));
  copy.querySelectorAll('[data-desk-table]').forEach(e => e.removeAttribute('data-desk-table'));
  copy.querySelectorAll('[data-flight], [data-deck]').forEach(e => e.remove());
  copy.setAttribute('aria-hidden', 'true');
  copy.inert = true;
  Object.assign(copy.style, { gridArea: '1 / 1', pointerEvents: 'none' });
  return copy;
}

export function takeCopies(): Copy[] {
  return UNIT_BOXES.flatMap(box => {
    const clip = document.querySelector<HTMLElement>(`[${unitBoxAttr(box)}]`), real = clip?.firstElementChild;
    return clip && real instanceof HTMLElement ? [{ box, clip, real, copy: copyOf(real) }] : [];
  });
}

export function pushOut(copies: Copy[], direction: readonly [number, number]) {
  const timing = { duration: SLIDE_MS, easing: SLIDE_EASE };
  return copies.flatMap(({ box, clip, real, copy }) => {
    clip.style.clipPath = clipOf(box);
    clip.appendChild(copy);
    const push = pushOf(direction, box, real.offsetWidth, real.offsetHeight);
    return [
      copy.animate(push.out.map(transform => ({ transform })), { ...timing, fill: 'forwards' }),
      real.animate(push.in.map(transform => ({ transform })), timing),
    ];
  });
}

export function dropCopies(copies: Copy[]) {
  for (const { clip, copy } of copies) {
    copy.remove();
    clip.style.clipPath = '';
  }
}
