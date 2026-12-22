// Run with `npm test` (node:test; Node strips the types).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inSeries, sharedSeries } from './series.ts';

test('a series opening is split from the summary', () => {
  assert.deepEqual(inSeries('Reading theory from the field, part 12. Someone’s idea, read against Uganda.'), {
    series: 'Reading theory from the field',
    part: 12,
    text: 'Someone’s idea, read against Uganda.',
  });
});

test('any other summary is left whole', () => {
  for (const s of ['Phase Zero, part of a design process. More.', 'A plain summary.', 'Reading theory, part 2.', '']) {
    assert.deepEqual(inSeries(s), { text: s });
  }
});

test('a shared series is named only when every post is in it', () => {
  const a = inSeries('S, part 1. x'), b = inSeries('S, part 2. y'), c = inSeries('other');
  assert.equal(sharedSeries([a, b]), 'S');
  assert.equal(sharedSeries([a, c]), undefined);
  assert.equal(sharedSeries([c, a]), undefined);
  assert.equal(sharedSeries([]), undefined);
});
