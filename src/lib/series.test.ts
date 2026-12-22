// Run with `npm test` (node:test; Node strips the types).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inSeries, postNav, sharedSeries } from './series.ts';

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

/* newest first, as recentPosts gives them; part 3 was published before part 2 */
const nav = [
  { href: '/2/', summary: 'S, part 2. b' },
  { href: '/x/', summary: 'Plain.' },
  { href: '/3/', summary: 'S, part 3. c' },
  { href: '/1/', summary: 'S, part 1. a' },
  { href: '/old/', summary: 'Older and plain.' },
];

test('a post in a series: the parts in order, and its neighbours by part, not by date', () => {
  const n = postNav(nav, '/2/');
  assert.equal(n.series, 'S');
  assert.equal(n.part, 2);
  assert.deepEqual(n.parts.map((p) => [p.part, p.href]), [[1, '/1/'], [2, '/2/'], [3, '/3/']]);
  assert.equal(n.previous?.href, '/1/');
  assert.equal(n.next?.href, '/3/');
  assert.equal(postNav(nav, '/1/').previous, undefined);
  assert.equal(postNav(nav, '/3/').next, undefined);
});

test('any other post: no parts, and its neighbours by date', () => {
  const n = postNav(nav, '/x/');
  assert.equal(n.series, undefined);
  assert.deepEqual(n.parts, []);
  assert.equal(n.previous?.href, '/3/');
  assert.equal(n.next?.href, '/2/');
  assert.equal(postNav(nav, '/old/').previous, undefined);
  assert.equal(postNav(nav, '/old/').next?.href, '/1/');
  assert.throws(() => postNav(nav, '/none/'), /none/);
});
