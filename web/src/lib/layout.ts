// The one switch between the desktop table and the phone layout (owner 2026-11-15, on browser zoom: "Only mobile views
// when we change things"). The desktop layout shows only where its table fits whole: the locked 1000px table and its
// 240px Profits & Losses column at the stage's 75% floor (page.tsx's fitStage) with the page's gutters and a scrollbar,
// with no sideways scroll (from DESK_MIN_W across), on a window taller than SHORT_H (a phone held sideways is not).
// Everywhere else (a phone, a phone held sideways, a laptop zoomed past about 145%) gets the phone layout.
// CSS takes the same numbers from globals.css's md and max-md variants (Tailwind's md, redefined); layout.test.mjs
// checks the two agree. Never test the window's width against a number of your own: use PHONE.
export const DESK_MIN_W = 992;
export const SHORT_H = 500;
// A desktop (its main pointer fine and able to hover: a mouse or a trackpad) keeps the desktop layout at every window
// size and browser zoom (owner, round 9: zoomed in, "the round phone table" is not what he wants): browser zoom changes the
// window's CSS width, never its pointer. Below the room the table needs it is drawn smaller as one picture (page.tsx's
// fitStage). A touch screen (a phone, a tablet) keeps the width rule above, unchanged.
export const FINE = '(hover: hover) and (pointer: fine)';
export const DESK = `((${FINE}) or ((min-width: ${DESK_MIN_W}px) and (min-height: ${SHORT_H + 1}px)))`;
export const PHONE = `not all and ${DESK}`;
// Tailwind's other width breakpoints (sm, lg, xl: globals.css redefines each as this) hold with a fine pointer at any
// window width: the desktop's picture (fitPicture, below) is at least PICTURE_W across in its own px.
export const AT_LEAST = (w: string) => `(${FINE}) or (min-width: ${w})`;
export const isPhone = () => window.matchMedia(PHONE).matches;
// Phone draft A (app/a): the desktop table on a phone, laid out 1,040px wide; the stats, About and drawer under it are the phone's.
export const isDraftA = () => typeof document !== 'undefined' && document.documentElement.classList.contains('phone-a');
export const onLayoutChange = (cb: () => void) => { const m = window.matchMedia(PHONE); m.addEventListener('change', cb); return () => m.removeEventListener('change', cb); };
// The desktop's one picture (owner, round 12: "at any zoom every control is drawn at the same scale as the table next to
// it"). With a fine pointer every screen (the table, the stats, About) is laid out on a window of at least PICTURE_W x
// PICTURE_H (the 13-inch Mac's window at 100%: nothing there changes) and drawn as one picture, `--k` on the root times
// its size, so browser zoom and the window's size change only the picture's size: a 1440x900 window at 100% and at 400%
// (a 360x225 one) draw the same picture, 4x smaller in CSS px, so the same size in device-independent px. Laid out
// px are the window's CSS px over k. Touch screens (the phone layout, a tablet's desktop layout) keep k 1.
// Self-contained (nothing from outside its body): layout.tsx runs its source inline before the first paint.
export const PICTURE_W = 1440, PICTURE_H = 790;
export function fitPicture(fine: string, w: number, h: number) {
  const k = matchMedia(fine).matches ? Math.min(innerWidth / w, innerHeight / h) : 1, root = document.documentElement;
  if (root.style.getPropertyValue('--k') !== String(k)) root.style.setProperty('--k', String(k));
  return k;
}
export const PICTURE_SCRIPT = `(()=>{const f=${fitPicture};const g=()=>f(${JSON.stringify(FINE)},${PICTURE_W},${PICTURE_H});g();addEventListener('resize',g);matchMedia(${JSON.stringify(FINE)}).addEventListener('change',g)})()`;
// The picture's scale now (1 where there is none).
export const pictureK = () => (typeof document === 'undefined' ? 1 : parseFloat(document.documentElement.style.getPropertyValue('--k')) || 1);
