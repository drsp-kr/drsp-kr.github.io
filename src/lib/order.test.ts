// Run with `npm test` (node:test; Node strips the types).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { displayDate, newestFirst } from './order.ts';

test('newestFirst orders by the last year, newest first, keeping source order for equal years', () => {
  const list = [
    { award: 'a', year: '2025' },
    { award: 'b', year: '2026' },
    { award: 'c', year: '2026' },
    { award: 'd', year: '2025' },
    { award: 'e', year: '2021–2024' },
    { award: 'f', year: '2027' },
  ];
  assert.deepEqual(newestFirst(list).map((h) => h.award), ['f', 'b', 'c', 'a', 'd', 'e']);
  assert.deepEqual(list.map((h) => h.award), ['a', 'b', 'c', 'd', 'e', 'f'], 'the input is not changed');
});

test('displayDate: one format for entries, tables and posts (month abbreviated, British day first)', () => {
  assert.equal(displayDate('2026-07'), 'Jul 2026');
  assert.equal(displayDate('2025-09'), 'Sep 2025');
  assert.equal(displayDate('2026-11-27'), '27 Nov 2026');
  assert.equal(displayDate('2026-01-05'), '5 Jan 2026');
  assert.equal(displayDate('2026'), '2026');
});
