// Run with `npm test` (node:test; Node strips the types).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { effective, flip, parseStored } from './theme.ts';

test('a stored choice is only "light" or "dark"', () => {
  assert.equal(parseStored('light'), 'light');
  assert.equal(parseStored('dark'), 'dark');
  for (const v of [null, undefined, '', 'auto', 'Dark', 1]) assert.equal(parseStored(v), null);
});

test('the stored choice wins; without one the system setting decides', () => {
  assert.equal(effective('light', true), 'light');
  assert.equal(effective('dark', false), 'dark');
  assert.equal(effective(null, true), 'dark');
  assert.equal(effective(null, false), 'light');
});

test('the button flips the theme in effect', () => {
  assert.equal(flip('light'), 'dark');
  assert.equal(flip('dark'), 'light');
});
