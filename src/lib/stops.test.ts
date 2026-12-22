// Run with `npm test` (node:test; Node strips the types).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { concepts } from '../data/concepts.ts';
import { levels } from '../data/stops.ts';

test('the three levels run from international to community, each with a stop and a repair', () => {
  assert.deepEqual(levels.map((l) => l.level), ['International', 'National', 'Community']);
  for (const l of levels) for (const s of [l.stops, l.carries]) assert.ok(s.title && s.text.endsWith('.'), l.level);
});

test('a term shown with its definition carries the author’s wording from concepts.ts', () => {
  const def = (term: string) => concepts.find((c) => c.term === term)!.definition.toLowerCase();
  for (const s of [levels[0].stops, levels[0].carries, levels[1].stops]) assert.equal(s.text.toLowerCase(), def(s.title));
});

test('the Skills Trap stays off the home page', () => {
  assert.doesNotMatch(JSON.stringify(levels), /skills trap/i);
});
