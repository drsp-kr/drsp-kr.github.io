// Run with `npm test`. The scan of the built site (scripts/check-dist.mjs) against small
// fixture dist/ folders written to temporary directories: one test per rule, each with the
// planted violation and the legitimate case beside it. Fake private values only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { makeContext } from './check-rules.mjs';
import { checkDist, cvAllowedStrings, jsImports, sha256 } from './check-dist.mjs';
import { FAKE, FAKE_TERMS } from './check-fixtures.mjs';
import { cvPython } from './check-python.mjs';

const ON = { showNationality: true, showMilitary: true, showAiTools: true };
const ctx = (extra = {}) => makeContext({ priv: FAKE, terms: FAKE_TERMS, flags: ON, flagRules: [], account: 'fakeuser', vaultNames: [], ...extra });

const page = (body, { head = '', lang = 'en' } = {}) =>
  `<!doctype html><html${lang ? ` lang="${lang}"` : ''}><head><meta charset="utf-8"><title>T</title>${head}</head><body><main id="main">${body}</main></body></html>`;
const PDF_LINK = '<a href="/cv/cv.pdf" aria-describedby="pdf-n">pdf</a><span id="pdf-n" class="visually-hidden">PDF, not tagged for screen readers.</span>';
const GOOD = page('<h1>Title</h1><h2>Section</h2><p>Text <a href="/">home</a> <a href="https://example.org/">out</a></p>');

function dist(files) {
  const dir = mkdtempSync(join(tmpdir(), 'check-dist-'));
  const all = { 'index.html': GOOD, ...files };
  for (const [name, content] of Object.entries(all)) {
    const path = join(dir, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }
  return dir;
}
const run = async (files, c = ctx(), opts = {}) => checkDist(dist(files), c, opts);
const rulesOf = (list, file) => list.filter((e) => !file || e.file === file).map((e) => e.rule);

test('a tool marker file (.sync-posts-owned) in the built site is an error', async () => {
  const r = await run({ 'about/index.html': GOOD, 'posts/.sync-posts-owned': 'owned\n' });
  assert.deepEqual(rulesOf(r.errors, 'posts/.sync-posts-owned'), ['tool-marker']);
});

test('a clean fixture passes', async () => {
  const r = await run({ 'about/index.html': GOOD });
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.warnings, []);
});

test('privacy text rules run on HTML text and attributes, JSON, XML and plain text', async () => {
  const r = await run({
    'a/index.html': page(`<h1>A</h1><p>Call ${FAKE.phone}</p>`),
    'b/index.html': page('<h1>B</h1><img src="/x.png" alt="our three sons">'), // privacy-check: allow (fixture)
    'feed.xml': '<rss><item>Polished the Zorblex</item></rss>',
    'data.json': '{"note": "see /Users/someone/x"}', // privacy-check: allow (fake fixture)
    'notes.txt': 'a house on Wuffle Lane',
    'c/index.html': page('<h1>C</h1><!-- written in Fakeville --><p>x</p>'),
    'x.png': Buffer.from([0x89, 0x50, 0x4e, 0x47]),
  });
  assert.deepEqual(rulesOf(r.errors, 'a/index.html'), ['phone']);
  assert.deepEqual(rulesOf(r.errors, 'b/index.html'), ['family']);
  assert.deepEqual(rulesOf(r.errors, 'feed.xml'), ['private-term']);
  assert.deepEqual(rulesOf(r.errors, 'c/index.html'), ['town'], 'HTML comments are scanned');
  assert.deepEqual(rulesOf(r.errors, 'data.json'), ['local-path']);
  assert.deepEqual(rulesOf(r.errors, 'notes.txt'), ['private-term']);
});

test('the town is fine only in an element marked as a cv.json place or org whose text is exactly that value', async () => {
  const cv = cvAllowedStrings({ experience: [{ title: 't', org: 'Some Bakery', place: 'Fakeville, Testland', bullets: ['Moved to Fakeville, Testland'] }] }); // privacy-check: allow (fixture)
  const entry = '<h1>CV</h1><ol><li><p class="entry__org"><span data-cv-field="org">Some Bakery</span>, <span data-cv-field="place">Fakeville, Testland</span></p><ul><li>Baked bread</li></ul></li></ol><dl><dd><span data-cv-field="place">Fakeville, Testland</span></dd></dl>';
  const ok = await run({ 'cv/index.html': page(entry) }, ctx(), { cv });
  assert.deepEqual(ok.errors, []);
  for (const bad of [
    '<ol><li><p><span data-cv-field="place">Fakeville, Testland</span></p><ul><li>Relocated to Fakeville, Testland</li></ul></li></ol>',
    '<p class="entry__org">Some Bakery, Fakeville, Testland</p>',
    '<p><span data-cv-field="place">Fakeville, Testland with friends</span></p>',
    '<div class="prose"><p><span data-cv-field="place">Fakeville, Testland</span></p></div>',
  ]) {
    const r = await run({ 'cv/index.html': page(`<h1>CV</h1>${bad}`) }, ctx(), { cv });
    assert.deepEqual(rulesOf(r.errors), ['town'], bad);
  }
  const meta = await run({ 'x/index.html': page('<h1>X</h1>', { head: '<meta name="description" content="Fakeville, Testland">' }) }, ctx(), { cv });
  assert.deepEqual(rulesOf(meta.errors), ['town']);
});

test('file names are scanned', async () => {
  const r = await run({ 'posts/fakeville-trip/index.txt': 'x' });
  assert.deepEqual(r.errors.map((e) => [e.rule, e.where]), [['town', 'file name']]);
});

test('an entry-scoped term counts in the whole entry, not one paragraph', async () => {
  const r = await run({ 'a/index.html': page('<h1>A</h1><ol><li><h2>Treasurer</h2><p>Snorrelby Kite Society</p><ul><li>Blue velvet tails</li></ul></li><li><p>Member</p><ul><li>blue velvet curtains</li></ul></li></ol>') });
  assert.deepEqual(r.errors.map((e) => e.rule), ['private-term']);
  assert.match(r.errors[0].excerpt, /«B/);
});

test('image metadata is scanned byte by byte', async () => {
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]), Buffer.from('tEXtComment\0taken at /Users/someone/Pictures'), Buffer.from([0, 1, 2])]); // privacy-check: allow (fake fixture)
  const r = await run({ 'posts/p/p-1.png': png });
  assert.deepEqual(rulesOf(r.errors, 'posts/p/p-1.png'), ['local-path']);
});

test('the PDF text and metadata are scanned', { skip: !cvPython().ok && 'no CV Python (pymupdf)' }, async () => {
  const dir = dist({});
  const pdf = join(dir, 'cv', 'cv.pdf');
  mkdirSync(dirname(pdf), { recursive: true });
  const code = `import fitz,sys\nd=fitz.open()\np=d.new_page()\np.insert_text((72,72),"Contact "+sys.argv[2])\nd.set_metadata({"title":"CV","author":"fakeuser"})\nd.save(sys.argv[1])`;
  const py = spawnSync(cvPython().path, ['-c', code, pdf, FAKE.phone]);
  assert.equal(py.status, 0, String(py.stderr));
  const r = await checkDist(dir, ctx(), {});
  assert.deepEqual([...new Set(rulesOf(r.errors, 'cv/cv.pdf'))].sort(), ['account-name', 'phone']);
});

test('exactly one h1', async () => {
  const r = await run({ 'a/index.html': page('<p>no heading</p>'), 'b/index.html': page('<h1>One</h1><h1>Two</h1>') });
  assert.deepEqual(rulesOf(r.errors, 'a/index.html'), ['one-h1']);
  assert.deepEqual(rulesOf(r.errors, 'b/index.html'), ['one-h1']);
});

test('lang on <html>', async () => {
  const r = await run({ 'a/index.html': page('<h1>A</h1>', { lang: '' }) });
  assert.deepEqual(rulesOf(r.errors, 'a/index.html'), ['html-lang']);
});

test('every img has alt (empty alt is fine for decoration)', async () => {
  const r = await run({ 'a/index.html': page('<h1>A</h1><img src="/x.png"><img src="/x.png" alt="">'), 'x.png': 'x' });
  assert.deepEqual(rulesOf(r.errors, 'a/index.html'), ['img-alt']);
});

test('no heading level skipped', async () => {
  const r = await run({ 'a/index.html': page('<h1>A</h1><h3>skip</h3>'), 'b/index.html': page('<h1>B</h1><h2>x</h2><h3>y</h3><h2>z</h2>') });
  assert.deepEqual(rulesOf(r.errors, 'a/index.html'), ['heading-order']);
  assert.deepEqual(rulesOf(r.errors, 'b/index.html'), []);
});

test('every id unique', async () => {
  const r = await run({ 'a/index.html': page('<h1 id="t">A</h1><p id="t">x</p>') });
  assert.deepEqual(rulesOf(r.errors, 'a/index.html'), ['duplicate-id']);
});

test('internal links and fragments resolve, the PDF link included', async () => {
  const r = await run({
    'a/index.html': page('<h1>A</h1><a href="/missing/">m</a><a href="/b/#nope">f</a><a href="/cv/cv.pdf">pdf</a><a href="#here">h</a><a href="https://example.org/x">ext</a>'),
    'b/index.html': page('<h1>B</h1><a href="/a/#here">ok</a><a href="/cv/cv.pdf">pdf</a><a href="../a/">rel</a>'),
    'a/here.txt': 'x',
  });
  const a = r.errors.filter((e) => e.file === 'a/index.html');
  assert.deepEqual(a.map((e) => e.rule).filter((r) => r !== 'pdf-note'), ['broken-link', 'broken-link', 'broken-link', 'broken-link']);
  assert.match(a.filter((e) => e.rule === 'broken-link').map((e) => e.excerpt).join(' '), /\/cv\/cv\.pdf/);
  const withPdf = await run({ 'b/index.html': page(`<h1 id="here">B</h1>${PDF_LINK}<a href="/b/#here">ok</a>`), 'cv/cv.pdf': '%PDF-1.4' }, ctx(), { pdf: false });
  assert.deepEqual(rulesOf(withPdf.errors), []);
});

test('every link to a PDF carries an aria-describedby note that the PDF is not tagged', async () => {
  const files = { 'cv/cv.pdf': '%PDF-1.4' };
  const bare = await run({ ...files, 'a/index.html': page('<h1>A</h1><a href="/cv/cv.pdf">pdf</a>') }, ctx(), { pdf: false });
  assert.deepEqual(rulesOf(bare.errors), ['pdf-note']);
  const wrong = await run({ ...files, 'a/index.html': page('<h1>A</h1><a href="/cv/cv.pdf" aria-describedby="n">pdf</a><span id="n">A PDF</span>') }, ctx(), { pdf: false });
  assert.deepEqual(rulesOf(wrong.errors), ['pdf-note']);
  const ok = await run({ ...files, 'a/index.html': page(`<h1>A</h1>${PDF_LINK}`) }, ctx(), { pdf: false });
  assert.deepEqual(rulesOf(ok.errors), []);
});

test('no requests to another origin; ordinary links to other sites are fine', async () => {
  for (const bad of [
    '<script src="https://cdn.example.org/x.js"></script>',
    '<link rel="stylesheet" href="https://fonts.example.org/css">',
    '<link rel="preload" href="//cdn.example.org/f.woff2" as="font">',
    '<style>@font-face{src:url(https://fonts.example.org/f.woff2)}</style>',
    '<style>@import "https://cdn.example.org/a.css";</style>',
  ]) {
    const r = await run({ 'a/index.html': page('<h1>A</h1>', { head: bad }) });
    assert.deepEqual(rulesOf(r.errors, 'a/index.html'), ['external-request'], bad);
  }
  for (const bad of ['<img src="https://img.example.org/x.png" alt="">', '<iframe src="https://example.org/"></iframe>', '<p style="background:url(https://example.org/x.png)">x</p>']) {
    const r = await run({ 'a/index.html': page(`<h1>A</h1>${bad}`) });
    assert.deepEqual(rulesOf(r.errors, 'a/index.html'), ['external-request'], bad);
  }
  const css = await run({ 'a/index.html': page('<h1>A</h1>', { head: '<link rel="stylesheet" href="/s.css">' }), 's.css': 'body{background:url("https://example.org/x.png")}' });
  assert.deepEqual(rulesOf(css.errors, 'a/index.html'), ['external-request']);
  const ok = await run({ 'a/index.html': page('<h1>A</h1><a href="https://example.org/">x</a>', { head: '<link rel="canonical" href="https://drsp-kr.github.io/a/">' }) });
  assert.deepEqual(rulesOf(ok.errors), []);
});

test('HTML + CSS + JS per page 200KB or less, JS 10KB or less', async () => {
  const big = await run({ 'a/index.html': page(`<h1>A</h1>`, { head: '<link rel="stylesheet" href="/s.css">' }), 's.css': `/*${'x'.repeat(205 * 1024)}*/` });
  assert.deepEqual(rulesOf(big.errors, 'a/index.html'), ['page-weight']);
  const js = await run({ 'a/index.html': page(`<h1>A</h1><script>${'1;'.repeat(5200)}</script>`) });
  assert.deepEqual(rulesOf(js.errors, 'a/index.html'), ['js-weight']);
  const ext = await run({ 'a/index.html': page('<h1>A</h1><script type="module" src="/m.js"></script>'), 'm.js': '1;'.repeat(5200) });
  assert.deepEqual(rulesOf(ext.errors, 'a/index.html'), ['js-weight']);
  const ok = await run({ 'a/index.html': page(`<h1>A</h1><script>${'1;'.repeat(4000)}</script>`) });
  assert.deepEqual(rulesOf(ok.errors), []);
});

test('no on* attributes and no javascript: URLs (src/lib/html-guard.ts)', async () => {
  const r = await run({ 'a/index.html': page('<h1 onclick="x()">A</h1><a href="javascript:void(0)">j</a>') });
  assert.deepEqual(rulesOf(r.errors, 'a/index.html'), ['script-handler', 'script-handler']);
});

test('an em dash in site prose is a warning; in a post under /writing/<slug>/ it is not', async () => {
  const r = await run({
    'about/index.html': page('<h1>About</h1><p>Work — and more</p>'),
    'writing/a-post/index.html': page('<h1>Post</h1><p>The client — as typed</p>'),
    'writing/index.html': page('<h1>Writing</h1><p>List</p>'),
  });
  assert.deepEqual(rulesOf(r.errors), []);
  assert.deepEqual(r.warnings.map((w) => [w.file, w.rule]), [['about/index.html', 'em-dash']]);
});

test('no .docx anywhere in the built site', async () => {
  const r = await run({ 'cv/x.docx': 'PK' });
  assert.deepEqual(rulesOf(r.errors, 'cv/x.docx'), ['docx']);
});

test('excerpts in the result are masked', async () => {
  const r = await run({ 'a/index.html': page(`<h1>A</h1><p>Call ${FAKE.phone} in Fakeville</p>`) });
  const text = JSON.stringify(r);
  assert.ok(!text.includes(FAKE.phone));
  assert.ok(!text.includes('Fakeville'));
  assert.ok(existsSync(join(tmpdir())));
});

/* ---------- JSON-LD, sitemap, canonical, robots, citation metadata ---------- */

const LD = (obj) => `<script type="application/ld+json">${typeof obj === 'string' ? obj : JSON.stringify(obj)}</script>`;

test('JSON-LD must parse and name @context and @type; its strings are scanned; it is not JavaScript', async () => {
  const good = LD({ '@context': 'https://schema.org', '@type': 'Person', name: 'A Person', description: 'x'.repeat(11000) });
  const ok = await run({ 'a/index.html': page('<h1>A</h1>', { head: good }) });
  assert.deepEqual(rulesOf(ok.errors), []);
  assert.ok(ok.weights['a/index.html'].js < 100, 'JSON-LD is not counted as JavaScript');
  assert.ok(ok.weights['a/index.html'].total > 11000, 'JSON-LD counts toward the page weight');
  const broken = await run({ 'a/index.html': page('<h1>A</h1>', { head: LD('{"@context": ') }) });
  assert.deepEqual(rulesOf(broken.errors), ['json-ld']);
  const untyped = await run({ 'a/index.html': page('<h1>A</h1>', { head: LD({ '@context': 'https://schema.org', name: 'x' }) }) });
  assert.deepEqual(rulesOf(untyped.errors), ['json-ld']);
  const priv = await run({ 'a/index.html': page('<h1>A</h1>', { head: LD({ '@context': 'https://schema.org', '@type': 'Person', homeLocation: 'Fakeville' }) }) });
  assert.deepEqual(rulesOf(priv.errors), ['town']);
});

const ORIGIN = 'https://drsp-kr.github.io';
const canon = (path) => `<link rel="canonical" href="${ORIGIN}${path}">`;
const sitemap = (paths) => `<?xml version="1.0"?><urlset>${paths.map((p) => `<url><loc>${ORIGIN}${p}</loc></url>`).join('')}</urlset>`;

test('sitemap.xml lists every page, each canonical URL is absolute under the site and equals it; robots.txt names the sitemap', async () => {
  const files = { 'index.html': page('<h1>H</h1>', { head: canon('/') }), 'a/index.html': page('<h1>A</h1>', { head: canon('/a/') }) };
  const ok = await run({ ...files, 'sitemap.xml': sitemap(['/', '/a/']), 'robots.txt': `User-agent: *\nAllow: /\nSitemap: ${ORIGIN}/sitemap.xml\n` });
  assert.deepEqual(rulesOf(ok.errors), []);
  const missing = await run({ ...files, 'sitemap.xml': sitemap(['/']) });
  assert.deepEqual(rulesOf(missing.errors), ['sitemap']);
  const wrong = await run({ ...files, 'a/index.html': page('<h1>A</h1>', { head: canon('/') }), 'sitemap.xml': sitemap(['/', '/a/']) });
  assert.deepEqual(rulesOf(wrong.errors), ['canonical']);
  const relative = await run({ ...files, 'a/index.html': page('<h1>A</h1>', { head: '<link rel="canonical" href="/a/">' }) });
  assert.deepEqual(rulesOf(relative.errors), ['canonical']);
  const robots = await run({ ...files, 'sitemap.xml': sitemap(['/', '/a/']), 'robots.txt': 'User-agent: *\nAllow: /\n' });
  assert.deepEqual(rulesOf(robots.errors), ['robots']);
  const index = await run({ ...files, 'sitemap-index.xml': `<sitemapindex><sitemap><loc>${ORIGIN}/sitemap-0.xml</loc></sitemap></sitemapindex>`, 'sitemap-0.xml': sitemap(['/', '/a/']) });
  assert.deepEqual(rulesOf(index.errors), []);
  const none = await run(files);
  assert.deepEqual(rulesOf(none.errors), [], 'the checks apply only when the files exist');
});

test('citation_* metadata is complete and its PDF is absolute, present and beside the page', async () => {
  const pdfLink = '<a href="/research/d/d.pdf" aria-describedby="n">PDF</a><span id="n">PDF, not tagged</span>';
  const meta = (extra) => `<meta name="citation_title" content="T"><meta name="citation_author" content="A"><meta name="citation_publication_date" content="2026">${extra}`;
  const base = { 'research/d/d.pdf': '%PDF-1.4' };
  const ok = await run({ ...base, 'research/d/index.html': page(`<h1>D</h1>${pdfLink}`, { head: meta(`<meta name="citation_pdf_url" content="${ORIGIN}/research/d/d.pdf">`) }) }, ctx(), { pdf: false });
  assert.deepEqual(rulesOf(ok.errors), []);
  for (const [extra, title] of [
    ['<meta name="citation_pdf_url" content="/research/d/d.pdf">', 'relative'],
    [`<meta name="citation_pdf_url" content="${ORIGIN}/research/d/x.pdf">`, 'missing file'],
    [`<meta name="citation_pdf_url" content="${ORIGIN}/cv/d.pdf">`, 'other directory'],
  ]) {
    const files = { ...base, 'cv/d.pdf': '%PDF-1.4', 'research/d/index.html': page(`<h1>D</h1>${pdfLink}`, { head: meta(extra) }) };
    const r = await run(files, ctx(), { pdf: false });
    assert.deepEqual(rulesOf(r.errors), ['citation-meta'], title);
  }
  const partial = await run({ 'a/index.html': page('<h1>A</h1>', { head: '<meta name="citation_title" content="T">' }) });
  assert.deepEqual(rulesOf(partial.errors), ['citation-meta', 'citation-meta']);
});

test('JavaScript weight follows static and dynamic imports; a linked PDF is not page weight', async () => {
  assert.deepEqual(jsImports('import a from "./a.js"; import "./b.js"; export { x } from \'./c.js\'; const m = await import("./d.js");').sort(), ['./a.js', './b.js', './c.js', './d.js']);
  const big = '1;'.repeat(3000);
  const r = await run({ 'a/index.html': page('<h1>A</h1><script type="module">import "/m1.js"; import("/m2.js");</script>'), 'm1.js': `${big}import "./m3.js";`, 'm2.js': big, 'm3.js': big });
  assert.deepEqual(rulesOf(r.errors, 'a/index.html'), ['js-weight']);
  const pdf = await run({ 'a/index.html': page(`<h1>A</h1>${PDF_LINK}`), 'cv/cv.pdf': Buffer.alloc(300 * 1024, 32) }, ctx(), { pdf: false });
  assert.deepEqual(rulesOf(pdf.errors), []);
});

/* ---------- approved documents ---------- */

function approvedPdf(dir, text, meta = {}) {
  const pdf = join(dir, 'research', 'dissertation', 'thesis.pdf');
  mkdirSync(dirname(pdf), { recursive: true });
  const code = `import fitz,sys,json\nd=fitz.open()\np=d.new_page()\np.insert_text((72,72),sys.argv[2])\nd.set_metadata(json.loads(sys.argv[3]))\nd.del_xml_metadata()\nd.save(sys.argv[1])`;
  const py = spawnSync(cvPython().path, ['-c', code, pdf, text, JSON.stringify({ title: 'Thesis', author: 'A Person', creator: '', producer: '', ...meta })]);
  assert.equal(py.status, 0, String(py.stderr));
  return pdf;
}
const entryFor = (file, extra = {}) => ({ path: 'public/research/dissertation/thesis.pdf', sha256: sha256(readFileSync(file)), reason: 'published in full by the author\'s decision', acknowledged: new Set(), ...extra });
const noPy = !cvPython().ok && 'no CV Python (pymupdf)';

test('an approved document is exempt from the generic patterns, not from private values', { skip: noPy }, async () => {
  const dir = dist({});
  const personal = 'I thank my husband and our three sons. I lived in Testland for years.'; // privacy-check: allow (fixture)
  let file = approvedPdf(dir, personal);
  let r = await checkDist(dir, ctx(), { approved: [entryFor(file)] });
  assert.deepEqual(rulesOf(r.errors), []);
  const unlisted = await checkDist(dir, ctx(), {});
  assert.ok(rulesOf(unlisted.errors).includes('family') && rulesOf(unlisted.errors).includes('residence'), 'without the entry the same text fails');
  for (const [value, rule] of [[FAKE.phone, 'phone'], ['someone@example.com', 'email'], ['/Users/someone/thesis', 'local-path'], ['typed by fakeuser', 'account-name'], ['Zorblex', 'private-term']]) { // privacy-check: allow (fake fixture)
    file = approvedPdf(dir, `${personal} ${value}`);
    r = await checkDist(dir, ctx(), { approved: [entryFor(file)] });
    assert.ok(rulesOf(r.errors).includes(rule), `${rule} must fail inside an approved document`);
  }
  file = approvedPdf(dir, `${personal} Write to someone@example.com.`);
  r = await checkDist(dir, ctx(), { approved: [entryFor(file, { acknowledged: new Set(['email']) })] });
  assert.deepEqual(rulesOf(r.errors), [], 'an acknowledged value kind is allowed, and only that kind');
  r = await checkDist(dir, ctx(), { approved: [entryFor(file, { acknowledged: new Set(['phone']) })] });
  assert.deepEqual(rulesOf(r.errors), ['email']);
});

test('an approved document: hash mismatch, size over 5MB and telling metadata are errors', { skip: noPy }, async () => {
  const dir = dist({});
  const file = approvedPdf(dir, 'Text.');
  const r = await checkDist(dir, ctx(), { approved: [entryFor(file, { sha256: '0'.repeat(64) })] });
  assert.deepEqual(r.errors.map((e) => [e.rule, e.file]), [['approved-hash', 'research/dissertation/thesis.pdf']]);
  const meta = approvedPdf(dir, 'Text.', { producer: 'macOS Version 14.5 (Build 23F79) Quartz PDFContext', creator: 'Microsoft Word 16.89' });
  const m = await checkDist(dir, ctx(), { approved: [entryFor(meta)] });
  assert.deepEqual([...new Set(rulesOf(m.errors))], ['approved-metadata']);
  const path = approvedPdf(dir, 'Text.', { subject: '/Users/someone/thesis.docx' }); // privacy-check: allow (fake fixture)
  const p = await checkDist(dir, ctx(), { approved: [entryFor(path)] });
  assert.ok(rulesOf(p.errors).includes('approved-metadata'));
  const big = approvedPdf(dir, 'Text.');
  writeFileSync(big, Buffer.concat([readFileSync(big), Buffer.alloc(5 * 1024 * 1024 + 1, 32)]));
  const s = await checkDist(dir, ctx(), { approved: [entryFor(big)], pdf: false });
  assert.deepEqual(rulesOf(s.errors), ['approved-size']);
});

test('a URL-encoded or entity-encoded value in an attribute is caught', async () => {
  const d = FAKE.phone.replace(/\D/g, '');
  const r = await run({ 'a/index.html': page(`<h1>A</h1><p><a href="mailto:x@example.org?subject=%2B${d}">call</a> <a href="/?q=Fake%76ille">q</a></p>`) });
  assert.deepEqual([...new Set(rulesOf(r.errors, 'a/index.html'))].sort(), ['phone', 'town']);
  assert.ok(!JSON.stringify(r.errors).includes(d.slice(3)));
});

test('a joined form of the town in a file name is caught', async () => {
  const r = await run({ 'posts/p/IMG_fakeville_01.txt': 'x' });
  assert.deepEqual(r.errors.map((e) => e.rule), ['town']);
});

test('site.approved-documents.json: an unknown acknowledged kind is an error naming the known ones', async () => {
  const { loadApproved } = await import('./check-dist.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'check-approved-'));
  const entry = { path: 'public/research/d/t.pdf', sha256: '0'.repeat(64), reason: 'r' };
  writeFileSync(join(dir, 'site.approved-documents.json'), JSON.stringify({ documents: [{ ...entry, acknowledged: ['phones'] }] }));
  const bad = loadApproved(dir);
  assert.equal(bad.list.length, 0);
  assert.match(bad.errors.join(' '), /unknown acknowledged kind "phones".*private-terms/);
  writeFileSync(join(dir, 'site.approved-documents.json'), JSON.stringify({ documents: [{ ...entry, acknowledged: ['private-terms', 'email'] }] }));
  assert.deepEqual(loadApproved(dir).errors, []);
});

/* ---------- PDF: everything a reader or a tool can get out of it ---------- */

/** A PDF made by pymupdf from a small Python body that acts on `d` (the document) and `p` (its page). */
function pdfFrom(dir, body, name = 'doc/x.pdf') {
  const file = join(dir, name);
  mkdirSync(dirname(file), { recursive: true });
  const code = `import fitz,sys\nd=fitz.open()\np=d.new_page()\np.insert_text((72,72),"Plain page text.")\n${body}\nd.save(sys.argv[1],deflate=True,garbage=3,use_objstms=1)`; // object streams: dictionaries compressed too
  const py = spawnSync(cvPython().path, ['-c', code, file]);
  assert.equal(py.status, 0, String(py.stderr));
  return file;
}
const pdfRules = async (dir) => [...new Set(rulesOf((await checkDist(dir, ctx(), {})).errors, 'doc/x.pdf'))].sort();

test('PDF: link URIs, annotations, bookmarks and form-field values are scanned', { skip: noPy }, async () => {
  const d = FAKE.phone.replace(/\D/g, '');
  for (const [body, rule] of [
    [`p.insert_link({"kind": fitz.LINK_URI, "from": fitz.Rect(72,80,200,95), "uri": "tel:+${d}"})`, 'phone'],
    ['p.add_text_annot((100,100), "a note about the Zorblex")', 'private-term'],
    ['d.set_toc([[1, "Life on Wuffle Lane", 1]])', 'private-term'],
    ['w=fitz.Widget()\nw.field_name="where"\nw.field_type=fitz.PDF_WIDGET_TYPE_TEXT\nw.field_value="Fakeville"\nw.rect=fitz.Rect(72,120,250,140)\np.add_widget(w)', 'town'],
  ]) {
    const dir = dist({});
    pdfFrom(dir, body);
    assert.deepEqual(await pdfRules(dir), [rule], body);
  }
});

test('PDF: an embedded file, or a file the library had to repair, fails closed', { skip: noPy }, async () => {
  const dir = dist({});
  pdfFrom(dir, 'd.embfile_add("notes.txt", b"anything")');
  assert.deepEqual(await pdfRules(dir), ['pdf-embedded']);
  const cut = dist({});
  const file = pdfFrom(cut, `p.insert_text((72,100), "Call ${FAKE.phone}")`);
  const buf = readFileSync(file);
  writeFileSync(file, buf.subarray(0, Math.floor(buf.length * 0.6)));
  assert.ok((await pdfRules(cut)).includes('pdf-unreadable'));
});

test('PDF: a value split by a line-end hyphen or a kerning gap is caught and masked in every excerpt', { skip: noPy }, async () => {
  for (const text of ['Fake-\\nville', 'Fake ville', 'Zor-\\nblex']) {
    const dir = dist({});
    pdfFrom(dir, `p.insert_text((72,100), "Call ${FAKE.phone} from ${text} today")`);
    const r = await checkDist(dir, ctx(), {});
    const rules = new Set(rulesOf(r.errors, 'doc/x.pdf'));
    assert.ok(rules.has('town') || rules.has('private-term'), `${text}: ${[...rules]}`);
    const printed = JSON.stringify(r.errors);
    assert.ok(!/ville|blex/i.test(printed), printed);
  }
});

test('a portrait with EXIF, GPS or XMP is an error; a clean one passes', async () => {
  const { skeletonJpeg, withMetadata } = await import('./image-fixtures.mjs');
  const bad = await run({ 'portrait.jpg': withMetadata(skeletonJpeg()) });
  assert.ok(rulesOf(bad.errors, 'portrait.jpg').includes('portrait-metadata'));
  const good = await run({ 'portrait.jpg': skeletonJpeg() });
  assert.deepEqual(rulesOf(good.errors, 'portrait.jpg'), []);
});
