// The type scale in code (lib/type.ts) is globals.css's, step for step.
// Run from web/: node --experimental-strip-types --test src/lib/type.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TYPE, stepAtMost } from './type.ts';

test('the steps in code are the CSS tokens', () => {
  const css = readFileSync(new URL('../app/globals.css', import.meta.url), 'utf8');
  const tokens = Object.fromEntries([...css.matchAll(/^\s*--text-([a-z]+):\s*([\d.]+)px;/gm)].map(m => [m[1], +m[2]]));
  assert.deepEqual(tokens, { ...TYPE });
});
test('a fitted size snaps down to a step, never under the smallest', () => {
  assert.equal(stepAtMost(13.9), 12);
  assert.equal(stepAtMost(14), 14);
  assert.equal(stepAtMost(9), 11);
  assert.equal(stepAtMost(100), 28);
});
