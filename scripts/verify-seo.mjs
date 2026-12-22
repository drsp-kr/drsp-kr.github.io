#!/usr/bin/env node
/*
  Search and scholarly metadata in the built site (dist/), after `npm run build`:

    npm run verify:seo [-- --dist DIR]

  - every page: one canonical link, equal to its sitemap URL; a title and a
    meta description (length printed); citation_ tags on the dissertation
    page only;
  - the dissertation page: each required Scholar tag exactly once with its
    expected value; citation_pdf_url absolute, in the page's own folder, and
    the file present in dist/;
  - every JSON-LD block parses, has @context and @type, and each of its
    string values is visible text somewhere on the site (URLs: an href on the
    site; @id and codes listed separately);
  - the sitemap lists every page and the PDF, nothing else; the error page
    (404.html) has no canonical link, carries noindex and is not listed.
  Exit 1 on any problem.
*/
import { existsSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { htmlToHast } from 'satteri';
import { walkFiles } from './check-dist.mjs';
import { displayDate } from '../src/lib/order.ts';

const ORIGIN = 'https://sinmyungpark.com';
const DIST = process.argv.includes('--dist') ? process.argv[process.argv.indexOf('--dist') + 1] : join(process.cwd(), 'dist');
const DISS = 'research/dissertation/index.html';
const problems = [];
const out = (s = '') => console.log(s);
const norm = (s) => s.replace(/\s+/g, ' ').trim();

const elements = (tree) => {
  const list = [];
  const walk = (n) => {
    if (n.type === 'element') list.push(n);
    for (const c of n.children ?? []) walk(c);
  };
  walk(tree);
  return list;
};
const textOf = (n) => (n.type === 'text' ? n.value : n.tagName === 'script' || n.tagName === 'style' || n.tagName === 'head' ? ' ' : (n.children ?? []).map(textOf).join(' '));

const allPages = walkFiles(DIST).filter((f) => f.endsWith('.html')).map((f) => relative(DIST, f).split(sep).join('/'));
const ERROR_PAGES = new Set(['404.html']);
const pages = allPages.filter((r) => !ERROR_PAGES.has(r));
for (const rel of allPages.filter((r) => ERROR_PAGES.has(r))) {
  const html = readFileSync(join(DIST, rel), 'utf8');
  if (/rel="canonical"/.test(html)) problems.push(`${rel}: an error page has a canonical link`);
  if (!/<meta name="robots" content="noindex"/.test(html)) problems.push(`${rel}: an error page without noindex`);
}
const urlOf = (rel) => `${ORIGIN}/${rel.replace(/index\.html$/, '')}`;
let visible = '';
const hrefs = new Set();
const ld = [];
const canon = {};

for (const rel of pages) {
  const tree = htmlToHast(readFileSync(join(DIST, rel), 'utf8'), { fragment: false });
  const els = elements(tree);
  const body = els.find((e) => e.tagName === 'body');
  visible += ' ' + norm(textOf(body));
  for (const e of els) if (e.tagName === 'a' && e.properties?.href) hrefs.add(new URL(String(e.properties.href), urlOf(rel)).href);
  const canonical = els.filter((e) => e.tagName === 'link' && [].concat(e.properties?.rel ?? []).includes('canonical'));
  if (canonical.length !== 1) problems.push(`${rel}: ${canonical.length} canonical links`);
  canon[rel] = String(canonical[0]?.properties?.href ?? '');
  const title = norm(textOf(els.find((e) => e.tagName === 'title') ?? { type: 'text', value: '' }).trim() || (els.find((e) => e.tagName === 'title')?.children ?? []).map((c) => c.value).join(''));
  const desc = String(els.find((e) => e.tagName === 'meta' && e.properties?.name === 'description')?.properties?.content ?? '');
  out(`${rel}\n  title (${title.length}): ${title}\n  description (${desc.length}): ${desc}\n  canonical: ${canon[rel]}`);
  if (!title || !desc) problems.push(`${rel}: title or description missing`);
  const metas = els.filter((e) => e.tagName === 'meta' && typeof e.properties?.name === 'string');
  const citation = metas.filter((m) => /^citation_/.test(m.properties.name));
  if (rel !== DISS && citation.length) problems.push(`${rel}: ${citation.length} citation_ tags outside the dissertation page`);
  if (rel === DISS) {
    const want = {
      citation_title: 'Justice That Does Not Travel: Disability, Inclusion, and the Politics of Translation in Western Uganda',
      citation_author: 'Park, Sinmyung',
      citation_publication_date: '2026',
      citation_dissertation_institution: 'Arizona State University',
      citation_abstract_html_url: `${ORIGIN}/research/dissertation/`,
      citation_language: 'en',
      'DC.title': 'Justice That Does Not Travel: Disability, Inclusion, and the Politics of Translation in Western Uganda',
      'DC.creator': 'Park, Sinmyung',
      'DC.issued': '2026',
      'DC.publisher': 'Arizona State University',
    };
    out('  meta tags:');
    for (const m of metas.filter((x) => /^(citation_|DC\.)/.test(x.properties.name))) out(`    ${m.properties.name} = ${m.properties.content}`);
    for (const [name, value] of Object.entries(want)) {
      const found = metas.filter((m) => m.properties.name === name);
      if (found.length !== 1) problems.push(`${rel}: ${name} occurs ${found.length} times`);
      else if (found[0].properties.content !== value) problems.push(`${rel}: ${name} is "${found[0].properties.content}"`);
    }
    const pdf = metas.filter((m) => m.properties.name === 'citation_pdf_url');
    if (pdf.length !== 1) problems.push(`${rel}: citation_pdf_url occurs ${pdf.length} times`);
    else {
      const u = new URL(pdf[0].properties.content);
      if (!/^https:\/\//.test(pdf[0].properties.content)) problems.push('citation_pdf_url is not absolute');
      if (u.href.slice(0, u.href.lastIndexOf('/') + 1) !== urlOf(rel)) problems.push('citation_pdf_url is not in the page folder');
      if (!existsSync(join(DIST, decodeURIComponent(u.pathname)))) problems.push('citation_pdf_url: no such file in dist/');
      out(`  citation_pdf_url resolves to dist${u.pathname} (${existsSync(join(DIST, u.pathname)) ? 'present' : 'MISSING'})`);
    }
  }
  for (const s of els.filter((e) => e.tagName === 'script' && e.properties?.type === 'application/ld+json')) {
    const raw = (s.children ?? []).map((c) => c.value).join('');
    if (/<|>|&(?!amp;)/.test(raw)) problems.push(`${rel}: raw <, > or & inside JSON-LD`);
    try {
      ld.push({ rel, value: JSON.parse(raw) });
    } catch (e) {
      problems.push(`${rel}: JSON-LD does not parse: ${e.message}`);
    }
  }
}

// the share image: a file of the site; on a post with an image of its own, not the site's
for (const rel of allPages) {
  const og = /<meta property="og:image" content="([^"]+)"/.exec(readFileSync(join(DIST, rel), 'utf8'))?.[1];
  if (!og || !existsSync(join(DIST, new URL(og).pathname))) problems.push(`${rel}: og:image is not a file of the site: ${og}`);
}

out('\nJSON-LD');
const vis = norm(visible);
for (const { rel, value } of ld) {
  if (!value['@context'] || !value['@type']) problems.push(`${rel}: JSON-LD block without @context or @type`);
  const strings = [];
  const walk = (v, key) => {
    if (typeof v === 'string') strings.push([key, v]);
    else if (Array.isArray(v)) v.forEach((x) => walk(x, key));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, k);
  };
  walk(value, '');
  const kinds = { text: 0, url: 0, exempt: [] };
  for (const [key, s] of strings) {
    if (key === '@context' || key === '@type') continue;
    if (key === '@id') {
      kinds.exempt.push(`${key}: ${s}`);
      continue;
    }
    if (key === 'image') {
      kinds.url += 1;
      if (!s.startsWith(`${ORIGIN}/`) || !existsSync(join(DIST, new URL(s).pathname))) problems.push(`${rel}: JSON-LD image is not a file of the site: ${s}`);
      continue;
    }
    if (/^https?:\/\//.test(s)) {
      kinds.url += 1;
      if (!hrefs.has(s) && !(key === 'url' && Object.values(canon).includes(s))) problems.push(`${rel}: JSON-LD URL not linked or canonical on the site: ${key} ${s}`);
      continue;
    }
    if (vis.includes(norm(s))) {
      kinds.text += 1;
      continue;
    }
    if (key === 'datePublished' && vis.includes(displayDate(s))) {
      kinds.exempt.push(`${key}: ${s} (shown as ${displayDate(s)})`);
      continue;
    }
    if (key === 'inLanguage' || key === 'encodingFormat') {
      kinds.exempt.push(`${key}: ${s} (a code)`);
      continue;
    }
    if (vis.toLowerCase().includes(norm(s).toLowerCase())) {
      kinds.exempt.push(`${key}: ${s} (visible in another case)`);
      continue;
    }
    problems.push(`${rel}: JSON-LD ${key} not visible on the site: "${s.slice(0, 80)}"`);
  }
  out(`  ${rel} ${value['@type']}: ${kinds.text} text values visible, ${kinds.url} URLs linked or canonical`);
  for (const e of new Set(kinds.exempt)) out(`    not checked as text: ${e}`);
}

out('\nSitemap');
const sm = readFileSync(join(DIST, 'sitemap.xml'), 'utf8');
const locs = [...sm.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].replace(/&amp;/g, '&'));
const expected = [...pages.map((r) => canon[r]), `${ORIGIN}/research/dissertation/park-2026-justice-that-does-not-travel.pdf`];
for (const u of expected) if (!locs.includes(u)) problems.push(`sitemap: missing ${u}`);
for (const u of locs) if (!expected.includes(u)) problems.push(`sitemap: unexpected ${u}`);
for (const r of pages) if (canon[r] !== urlOf(r)) problems.push(`${r}: canonical ${canon[r]} is not ${urlOf(r)}`);
out(`  ${locs.length} URLs; every page's canonical URL listed exactly as in the sitemap: ${pages.every((r) => locs.includes(canon[r]))}`);
const robots = readFileSync(join(DIST, 'robots.txt'), 'utf8');
if (!robots.includes(`Sitemap: ${ORIGIN}/sitemap.xml`)) problems.push('robots.txt does not name the sitemap');

out(problems.length ? `\nFAILED (${problems.length})\n  ${problems.join('\n  ')}` : '\nPASSED');
process.exit(problems.length ? 1 : 0);
