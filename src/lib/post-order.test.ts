// Run with `npm test` (node:test; Node strips the types).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { postDate, sortPosts } from './post-order.ts';

const p = (slug: string, date: string) => ({ slug, date });

test('posts sort newest first', () => {
  const sorted = sortPosts([p('a', '2026-01-05'), p('b', '2026-11-27'), p('c', '2025-12-31')]);
  assert.deepEqual(sorted.map((x) => x.slug), ['b', 'a', 'c']);
});

test('two posts with the same date sort by slug, whatever the input order', () => {
  const one = sortPosts([p('beta', '2026-11-27'), p('alpha', '2026-11-27'), p('old', '2026-01-01')]);
  const two = sortPosts([p('alpha', '2026-11-27'), p('old', '2026-01-01'), p('beta', '2026-11-27')]);
  assert.deepEqual(one.map((x) => x.slug), ['alpha', 'beta', 'old']);
  assert.deepEqual(two.map((x) => x.slug), ['alpha', 'beta', 'old']);
});

test('sortPosts does not change its input', () => {
  const input = [p('a', '2026-01-01'), p('b', '2026-02-01')];
  sortPosts(input);
  assert.deepEqual(input.map((x) => x.slug), ['a', 'b']);
});

test('postDate gives the display text and the ISO value', () => {
  assert.deepEqual(postDate('2026-11-27'), { text: '27 Nov 2026', iso: '2026-11-27' });
});
