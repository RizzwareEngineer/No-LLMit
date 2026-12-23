import { checkVisible } from "@/lib/visible";

export type Root = Pick<ParentNode, 'querySelectorAll'>;

export const rootOf = (anchor: React.RefObject<HTMLElement | null>): Root | null => anchor.current?.parentElement ?? null;

export function visibleRect(root: Root, selector: string): DOMRect | null {
  for (const el of root.querySelectorAll(selector)) {
    const r = el.getBoundingClientRect();
    if ((r.width > 0 || r.height > 0) && checkVisible(el, { visibilityProperty: true })) return r;
  }
  return null;
}

export function onScreen(root: Root | null) {
  const felt = !document.hidden && root ? visibleRect(root, '[data-felt]') : null;
  return !!felt && felt.bottom > 0 && felt.top < window.innerHeight;
}
