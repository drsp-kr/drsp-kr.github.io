// Run with `npm test` (node:test; Node strips the types).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rssXml } from './rss.ts';

const SITE = 'https://drsp-kr.github.io';
const items = [
  { title: 'Rights on paper & in practice', path: '/writing/rights-on-paper/', date: '2026-12-03', summary: 'What <two> years taught me.', lang: 'en' as const },
  { title: '첫 글', path: '/writing/first/', date: '2026-11-30', summary: '한국어 요약', lang: 'ko' as const },
];

test('RSS 2.0 channel: site title, the Writing page, a self link', () => {
  const xml = rssXml(SITE, items);
  assert.match(xml, /^<\?xml version="1.0" encoding="UTF-8"\?>\n<rss version="2.0" xmlns:atom="http:\/\/www.w3.org\/2005\/Atom">/);
  assert.match(xml, /<channel>\s*<title>Sinmyung Park, PhD: Posts<\/title>/);
  assert.ok(xml.includes(`<link>${SITE}/writing/</link>`));
  assert.ok(xml.includes(`<atom:link href="${SITE}/rss.xml" rel="self" type="application/rss+xml" />`));
  assert.ok(xml.includes('<language>en-gb</language>'));
  assert.ok(!/lastBuildDate/.test(xml), 'no build time: it would say nothing true about a change');
});

test('items: absolute permalink, RFC 822 date, escaped title and summary, in the given order', () => {
  const xml = rssXml(SITE, items);
  const got = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => m[1]);
  assert.equal(got.length, 2);
  assert.ok(got[0].includes('<title>Rights on paper &amp; in practice</title>'));
  assert.ok(got[0].includes(`<link>${SITE}/writing/rights-on-paper/</link>`));
  assert.ok(got[0].includes(`<guid isPermaLink="true">${SITE}/writing/rights-on-paper/</guid>`));
  assert.ok(got[0].includes('<pubDate>Thu, 03 Dec 2026 00:00:00 GMT</pubDate>'));
  assert.ok(got[0].includes('<description>What &lt;two&gt; years taught me.</description>'));
  assert.ok(got[1].includes('<title>첫 글</title>'));
});

test('no posts: a valid channel with no items', () => {
  const xml = rssXml(SITE, []);
  assert.ok(xml.includes('<channel>') && xml.includes('</channel></rss>'));
  assert.ok(!xml.includes('<item>'));
});
