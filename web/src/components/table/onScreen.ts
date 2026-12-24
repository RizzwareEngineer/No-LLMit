import { checkVisible } from "@/lib/visible";

export type Point = { x: number; y: number };
export type Root = Pick<ParentNode, 'querySelectorAll'>;

export const rootOf = (anchor: React.RefObject<HTMLElement | null>): Root | null => anchor.current?.parentElement ?? null;

export function visibleRect(root: Root, selector: string): DOMRect | null {
  for (const el of root.querySelectorAll(selector)) {
    const r = el.getBoundingClientRect();
    if ((r.width > 0 || r.height > 0) && checkVisible(el, { visibilityProperty: true })) return r;
  }
  return null;
}

export const middleOf = ({ left, top, width, height }: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>): Point => ({ x: left + width / 2, y: top + height / 2 });

export function middleIn(root: Root, selector: string) {
  const r = visibleRect(root, selector);
  return r && middleOf(r);
}

export function onScreen(root: Root | null) {
  const felt = !document.hidden && root ? visibleRect(root, '[data-felt]') : null;
  return !!felt && felt.bottom > 0 && felt.top < window.innerHeight;
}
