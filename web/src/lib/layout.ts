export const DESK_MIN_W = 992;
export const SHORT_H = 500;
export const FINE = '(hover: hover) and (pointer: fine)';
export const DESK = `((${FINE}) or ((min-width: ${DESK_MIN_W}px) and (min-height: ${SHORT_H + 1}px)))`;
export const PHONE = `not all and ${DESK}`;
export const AT_LEAST = (w: string) => `(${FINE}) or (min-width: ${w})`;
export const isPhone = () => window.matchMedia(PHONE).matches;
export const isDraftA = () => typeof document !== 'undefined' && document.documentElement.classList.contains('phone-a');
export const onLayoutChange = (cb: () => void) => { const m = window.matchMedia(PHONE); m.addEventListener('change', cb); return () => m.removeEventListener('change', cb); };
export const PICTURE_W = 1440, PICTURE_H = 790;
export const COLUMN = { max: 1328, gutter: 16 } as const;
export function pageColumn(viewW: number, k: number, max: number, gutter: number) {
  const width = Math.max(0, Math.min(viewW - 2 * gutter * k, max * k)), left = (viewW - width) / 2;
  return { left, right: left + width, width };
}
export const columnOf = (viewW: number, k: number) => pageColumn(viewW, k, COLUMN.max, COLUMN.gutter);
export function fitPicture(fine: string, w: number, h: number, column: typeof pageColumn, max: number, gutter: number) {
  const k = matchMedia(fine).matches ? Math.min(innerWidth / w, innerHeight / h) : 1, root = document.documentElement;
  if (root.style.getPropertyValue('--k') !== String(k)) root.style.setProperty('--k', String(k));
  const c = `${column(root.getBoundingClientRect().width || innerWidth, k, max, gutter).width}px`;
  if (root.style.getPropertyValue('--col-w') !== c) root.style.setProperty('--col-w', c);
  return k;
}
export const PICTURE_ARGS = `${JSON.stringify(FINE)},${PICTURE_W},${PICTURE_H},${pageColumn},${COLUMN.max},${COLUMN.gutter}`;
export const PICTURE_SCRIPT = `(()=>{const f=${fitPicture};const g=()=>f(${PICTURE_ARGS});g();addEventListener('resize',g);matchMedia(${JSON.stringify(FINE)}).addEventListener('change',g)})()`;
export const pictureK = () => (typeof document === 'undefined' ? 1 : parseFloat(document.documentElement.style.getPropertyValue('--k')) || 1);
