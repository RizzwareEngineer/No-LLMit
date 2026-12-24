const desk = { width: 1440, height: 900 }, phone = { width: 390, height: 844, scale: 2, phone: true };
const click = (at, css, text, nth) => ({ at, kind: 'click', css, text, nth });
const point = (at, css, text, nth) => ({ at, kind: 'point', css, text, nth });
const key = (at, key) => ({ at, kind: 'key', key });

export const scenes = {
  'table-start': { size: desk, stream: 0, length: 30_000, acts: [] },
  'try-stats': {
    size: desk, stream: 1, length: 16_000, acts: [
      click(3000, '[data-stats-button]'),
      click(6000, '#race-panel h2'),
      key(9000, 'Escape'),
      click(11_000, '[data-desk-bar] [data-bar-item="table"]'),
    ],
  },
  'try-phone': {
    size: phone, stream: 1, length: 12_000, acts: [
      click(3000, '[data-tab-bar] *', '^Stats$'),
      click(7000, '[data-tab-bar] *', '^Table$'),
    ],
  },
};
