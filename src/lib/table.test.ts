// Run with `npm test` (node:test; Node strips the types).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HONOUR_COLUMNS, NOT_STATED, unstated } from './table.ts';

test('an empty meta cell (an honour with no awarding body) is unstated; other cells are not', () => {
  const [, by, year] = HONOUR_COLUMNS;
  assert.equal(unstated({ text: '' }, by), true);
  assert.equal(unstated({ text: '  ' }, by), true, 'whitespace only');
  assert.equal(unstated({ text: 'KOICA' }, by), false);
  assert.equal(unstated({ text: '' }, year), false, 'not a meta column');
  assert.equal(unstated({ text: '' }, undefined), false);
  assert.equal(NOT_STATED, 'not stated');
});
