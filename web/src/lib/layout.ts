import { CHROME, STAGE, stageScale } from './stageFit';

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
export type Fit = { max: number; gutter: number; sw: number; sh: number; chrome: number };
export const FIT: Fit = { max: COLUMN.max, gutter: COLUMN.gutter, sw: STAGE.w, sh: STAGE.h, chrome: CHROME };
export function stageBox(viewW: number, viewH: number, kp: number, bar: number, f: Fit, scale: typeof stageScale, column: typeof pageColumn) {
  const half = (v: number) => Math.round(v * 2) / 2, cap = column(viewW, kp, f.max, f.gutter);
  const [zoom, k] = scale(half(cap.width / kp), half(viewH / kp), f.chrome + bar, f.sw, f.sh);
  const width = Math.min(cap.width, f.sw * zoom * k * kp), left = (viewW - width) / 2;
  return { zoom, k, left, right: left + width, width };
}
export const stageOf = (viewW: number, viewH: number, kp: number, bar = 0) => stageBox(viewW, viewH, kp, bar, FIT, stageScale, pageColumn);
export const capOf = (viewW: number, k: number) => pageColumn(viewW, k, COLUMN.max, COLUMN.gutter);
export function columnOf(viewW: number, viewH: number, kp: number, phone = false, bar = 0) {
  const c = phone ? capOf(viewW, kp) : stageOf(viewW, viewH, kp, bar);
  return { left: c.left, right: c.right, width: c.width };
}
export function fitPicture(fine: string, phone: string, w: number, h: number, box: typeof stageBox, scale: typeof stageScale, column: typeof pageColumn, f: Fit) {
  const k = matchMedia(fine).matches ? Math.min(innerWidth / w, innerHeight / h) : 1, root = document.documentElement;
  if (root.style.getPropertyValue('--k') !== String(k)) root.style.setProperty('--k', String(k));
  const vw = root.getBoundingClientRect().width || innerWidth, vh = root.clientHeight || innerHeight;
  const c = `${matchMedia(phone).matches ? column(vw, k, f.max, f.gutter).width : box(vw, vh, k, 0, f, scale, column).width}px`;
  if (root.style.getPropertyValue('--col-w') !== c) root.style.setProperty('--col-w', c);
  return k;
}
export const PICTURE_ARGS = `${JSON.stringify(FINE)},${JSON.stringify(PHONE)},${PICTURE_W},${PICTURE_H},${stageBox},${stageScale},${pageColumn},${JSON.stringify(FIT)}`;
export const FIT_ARGS = `${JSON.stringify(PHONE)},${stageBox},${stageScale},${pageColumn},${JSON.stringify(FIT)}`;
export const PICTURE_SCRIPT = `(()=>{const f=${fitPicture};const g=()=>f(${PICTURE_ARGS});g();addEventListener('resize',g);matchMedia(${JSON.stringify(FINE)}).addEventListener('change',g)})()`;
export const pictureK = () => (typeof document === 'undefined' ? 1 : parseFloat(document.documentElement.style.getPropertyValue('--k')) || 1);
