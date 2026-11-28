// Run with `npm test` (node:test; Node strips the types).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { robotsTxt, sitemapXml } from './sitemap.ts';

const SITE = 'https://drsp-kr.github.io';

test('the sitemap lists absolute URLs once each, sorted and escaped', () => {
  const xml = sitemapXml(SITE, ['/', '/research/', '/research/', '/a&b/', '/research/dissertation/x.pdf']);
  const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  assert.deepEqual(locs, [`${SITE}/`, `${SITE}/a&amp;b/`, `${SITE}/research/`, `${SITE}/research/dissertation/x.pdf`]);
  assert.match(xml, /^<\?xml version="1.0" encoding="UTF-8"\?>\n<urlset xmlns="http:\/\/www.sitemaps.org\/schemas\/sitemap\/0.9">/);
  assert.ok(!xml.includes('lastmod'));
});

test('robots.txt allows everything and names the sitemap', () => {
  assert.equal(robotsTxt(SITE), `User-agent: *\nAllow: /\n\nSitemap: ${SITE}/sitemap.xml\n`);
});
