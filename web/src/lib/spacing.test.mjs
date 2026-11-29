import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SPACE } from './spacing.ts';
import { NAV_MIN, PILL_H } from './navPlace.ts';

const css = readFileSync(new URL('../app/globals.css', import.meta.url), 'utf8');

test('one spacing scale: the CSS tokens and the script\'s are the same steps', () => {
  assert.deepEqual(Object.values(SPACE), [4, 8, 12, 16, 24, 32, 48]);
  for (const [name, px] of Object.entries(SPACE)) assert.match(css, new RegExp(`--spacing-${name}: ${px}px;`), name);
});

test('the gaps round the pills are steps of the scale', () => {
  assert.equal(NAV_MIN, SPACE.s6, 'a neighbour pill from the table, the panels and the caption');
  assert.match(css, /--top: calc\(var\(--spacing-s6\)/, 'the top bar to the stats block');
  assert.match(css, /--below: calc\(\(var\(--spacing-s6\) \+ 40px \+ var\(--spacing-s4\)\)/, 'the stats block to "About", the pill, the window\'s edge');
  assert.equal(PILL_H, 40);
});
