import { expect, it } from 'vitest';
import { ABOUT_ROOM, aboutSizes } from './sizes';

it('the heights and widths of About follow the window, the zoom and the page column', () => {
  expect(aboutSizes(ABOUT_ROOM)).toEqual({
    '--fade-ms': '300ms',
    '--about-room': 'calc(100svh / var(--k, 1) - 72px)',
    '--about-fw': 'calc((var(--about-room) - 212px) * 1.8691588785046729)',
    '--about-frame-w': 'min(var(--about-fw), var(--col-w, 1328px) / var(--k, 1) - 464px)',
    '--about-h': 'min(var(--about-room) - 32px, 180px + var(--about-frame-w) * 0.535)',
    '--about-why-h': 'min(var(--about-room), var(--about-h) + 68px)',
    '--about-panel-h': 'calc(var(--about-h) - 56px)',
  });
});
