// Run with `npm test` (node:test; Node strips the types). The publication links:
// src/data/publication_urls.json (title -> url) reaches cv.json through scripts/export_cv.py.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isArchivedUrl } from './table.ts';

const read = (p: string) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const urls: Record<string, string> = read('../data/publication_urls.json');
const cv = read('../data/cv.json');
const items: { title: string; url: string | null }[] = cv.publications.flatMap((g: { items: unknown[] }) => g.items);

test('every linked title is a cv.json publication, and cv.json carries exactly the mapped url', () => {
  const byTitle = new Map(items.map((p) => [p.title, p.url]));
  for (const [title, url] of Object.entries(urls)) {
    assert.ok(byTitle.has(title), `no publication titled ${title}`);
    assert.equal(byTitle.get(title), url, title);
  }
  for (const p of items) if (!(p.title in urls)) assert.equal(p.url, null, `${p.title} has a url not in the map`);
});

test('the links: https only, no dead e-ir.info address (only inside an archive snapshot), the eighteen pieces counted', () => {
  assert.equal(Object.keys(urls).length, 18);
  for (const url of Object.values(urls)) {
    assert.match(url, /^https:\/\//);
    if (!isArchivedUrl(url)) assert.doesNotMatch(new URL(url).hostname, /e-ir\.info$/);
  }
  assert.equal(Object.values(urls).filter(isArchivedUrl).length, 3);
});

test('isArchivedUrl knows a Wayback Machine snapshot', () => {
  assert.equal(isArchivedUrl('https://web.archive.org/web/20210217131744/https://example.org/x'), true);
  assert.equal(isArchivedUrl('https://www.e-ir.org/p/x'), false);
  assert.equal(isArchivedUrl(undefined), false);
});
