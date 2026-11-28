// Run with `npm test` (node:test; Node strips the types).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countText, filterSearch, groupSlug, parseFilter } from './filter.ts';
import { isLong, LONG_TITLE } from './caps.ts';

const slugs = ['under-review', 'disability-development-and-africa', 'myanmar-and-southeast-asia'];

test('group titles become stable URL slugs', () => {
  assert.equal(groupSlug('Under review'), 'under-review');
  assert.equal(groupSlug('Disability, development and Africa'), 'disability-development-and-africa');
  assert.equal(groupSlug('Myanmar and Southeast Asia'), 'myanmar-and-southeast-asia');
  assert.equal(groupSlug('  Côte d’Ivoire & Co.  '), 'cote-d-ivoire-co');
});

test('parseFilter reads a known group and treats anything else as All', () => {
  assert.equal(parseFilter('?group=under-review', slugs), 'under-review');
  assert.equal(parseFilter('group=myanmar-and-southeast-asia', slugs), 'myanmar-and-southeast-asia');
  assert.equal(parseFilter('?x=1&group=under-review', slugs), 'under-review');
  assert.equal(parseFilter('', slugs), null);
  assert.equal(parseFilter('?group=', slugs), null);
  assert.equal(parseFilter('?group=poetry', slugs), null);
  assert.equal(parseFilter('?group=Under%20review', slugs), null, 'titles are not slugs');
});

test('filterSearch writes the state and keeps other parameters', () => {
  assert.equal(filterSearch('', 'under-review'), '?group=under-review');
  assert.equal(filterSearch('?group=under-review', 'myanmar-and-southeast-asia'), '?group=myanmar-and-southeast-asia');
  assert.equal(filterSearch('?group=under-review', null), '');
  assert.equal(filterSearch('?x=1&group=under-review', null), '?x=1');
  assert.equal(filterSearch('?x=1', 'under-review'), '?x=1&group=under-review');
});

test('serialised states parse back to themselves', () => {
  for (const s of [null, ...slugs]) assert.equal(parseFilter(filterSearch('?x=1', s), slugs), s);
});

test('countText announces the number shown', () => {
  assert.equal(countText(0), '0 publications shown');
  assert.equal(countText(1), '1 publication shown');
  assert.equal(countText(12), '12 publications shown');
});

test('titles over the threshold count as long', () => {
  assert.equal(LONG_TITLE, 20);
  assert.equal(isLong('Under review'), false);
  assert.equal(isLong('Teaching and fellowship'), true);
  assert.equal(isLong('x'.repeat(20)), false);
  assert.equal(isLong('x'.repeat(21)), true);
  assert.equal(isLong('Disability, development and Africa'), true);
});
