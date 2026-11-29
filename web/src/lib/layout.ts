// The one switch between the desktop table and the phone layout (owner 2026-11-15, on browser zoom: "Only mobile views
// when we change things"). The desktop layout shows only where its table fits whole: the locked 1000px table and its
// 240px Profits & Losses column at the stage's 75% floor (page.tsx's fitStage) with the page's gutters and a scrollbar,
// with no sideways scroll (from DESK_MIN_W across), on a window taller than SHORT_H (a phone held sideways is not).
// Everywhere else (a phone, a phone held sideways, a laptop zoomed past about 145%) gets the phone layout.
// CSS takes the same numbers from globals.css's md and max-md variants (Tailwind's md, redefined); layout.test.mjs
// checks the two agree. Never test the window's width against a number of your own: use PHONE.
export const DESK_MIN_W = 992;
export const SHORT_H = 500;
export const FINE = '(hover: hover) and (pointer: fine)';
export const DESK = `((${FINE}) or ((min-width: ${DESK_MIN_W}px) and (min-height: ${SHORT_H + 1}px)))`;
export const PHONE = `not all and ${DESK}`;
export const AT_LEAST = (w: string) => `(${FINE}) or (min-width: ${w})`;
export const isPhone = () => window.matchMedia(PHONE).matches;
// Phone draft A (app/a): the desktop table on a phone, laid out 1,040px wide; the stats, About and drawer under it are the phone's.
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
