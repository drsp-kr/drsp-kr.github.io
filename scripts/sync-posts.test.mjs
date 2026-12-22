// Run with `npm test` (node:test). Each test builds a fake vault in a
// temporary folder: a posts folder, an attachments folder, and the two
// site folders the script owns (outDir for Markdown, publicDir for images).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';
import { markdownToHtml } from 'satteri';
import { syncPosts, imageInfo, postHint, sortSkipped } from './sync-posts.mjs';
import { unsafeHtml } from '../src/lib/html-guard.ts';

const SCRIPT = fileURLToPath(new URL('./sync-posts.mjs', import.meta.url));
const MARKER = '.sync-posts-owned';

/* ---------- image fixtures, built byte by byte ---------- */

const u32 = (n) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
};
const pngChunk = (type, data) => Buffer.concat([u32(data.length), Buffer.from(type, 'latin1'), data, u32(crc32(Buffer.concat([Buffer.from(type, 'latin1'), data])))]);
/** A real w x h PNG (one grey pixel row repeated), with optional extra chunks before IDAT. */
function png(w = 4, h = 2, extra = []) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // greyscale
  const raw = Buffer.alloc((w + 1) * h, 0x80);
  for (let y = 0; y < h; y++) raw[y * (w + 1)] = 0;
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    pngChunk('IHDR', ihdr),
    ...extra.map(([t, d]) => pngChunk(t, Buffer.from(d, 'latin1'))),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}
const PNG = png();

/** A 16 x 8 JPEG made by macOS sips (JFIF APP0, a small Exif APP1 without location). */
const JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQAASABIAAD/4QBMRXhpZgAATU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQAAAABAAAAEKADAAQAAAABAAAACAAAAAD/wAARCAAIABADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9sAQwAEBAQEBAQGBAQGCQYGBgkMCQkJCQwPDAwMDAwPEg8PDw8PDxISEhISEhISFRUVFRUVGRkZGRkcHBwcHBwcHBwc/9sAQwEEBQUHBwcMBwcMHRQQFB0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0d/90ABAAB/9oADAMBAAIRAxEAPwD3fW/ifrWmfFqx8AQ2ts1jdPbq0rB/NHmruOCGC8duK2NK8Ra1cfEe70Sa6LWMbTBYsLgbVyOcZ4+teO+Lf+TlNH/66Wf/AKLNej6J/wAlcvv9+f8A9ArjzX3HhuTS7V/M68IlJVb9Ez//2Q==',
  'base64',
);
const GPS_TAG = 'GPSLatitude-N-0-19-27';
/** The JPEG with an Exif APP1 carrying a GPS IFD, an XMP APP1 and a comment, spliced in after SOI. */
function jpegWithGps() {
  // TIFF, big-endian: IFD0 with one entry, GPSInfo (0x8825) -> GPS IFD with GPSLatitudeRef 'N'
  const tiff = Buffer.alloc(8 + 2 + 12 + 4 + 2 + 12 + 4);
  tiff.write('MM', 0, 'latin1');
  tiff.writeUInt16BE(42, 2);
  tiff.writeUInt32BE(8, 4);
  tiff.writeUInt16BE(1, 8);
  tiff.writeUInt16BE(0x8825, 10);
  tiff.writeUInt16BE(4, 12);
  tiff.writeUInt32BE(1, 14);
  tiff.writeUInt32BE(26, 18);
  tiff.writeUInt32BE(0, 22);
  tiff.writeUInt16BE(1, 26);
  tiff.writeUInt16BE(1, 28); // GPSLatitudeRef
  tiff.writeUInt16BE(2, 30); // ASCII
  tiff.writeUInt32BE(2, 32);
  tiff.write('N\0', 36, 'latin1');
  const exif = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff, Buffer.from(GPS_TAG, 'latin1')]);
  const seg = (marker, data) => {
    const len = Buffer.alloc(2);
    len.writeUInt16BE(data.length + 2);
    return Buffer.concat([Buffer.from([0xff, marker]), len, data]);
  };
  const xmp = Buffer.from('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>exif:GPSLatitude 0.3</x:xmpmeta>', 'latin1');
  return Buffer.concat([JPEG.subarray(0, 2), seg(0xe1, exif), seg(0xe1, xmp), seg(0xfe, Buffer.from('Taken at home', 'latin1')), JPEG.subarray(2)]);
}

/** A 1 x 1 lossless WebP (VP8L) wrapped in VP8X with EXIF and XMP chunks. */
const VP8L = Buffer.from('UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==', 'base64').subarray(12);
function webpWithMeta() {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32LE(data.length);
    return Buffer.concat([Buffer.from(type, 'latin1'), len, data, data.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0)]);
  };
  const vp8x = Buffer.alloc(10);
  vp8x[0] = 0x08 | 0x04; // EXIF and XMP flags
  const body = Buffer.concat([Buffer.from('WEBP', 'latin1'), chunk('VP8X', vp8x), VP8L, chunk('EXIF', Buffer.from(`MM${GPS_TAG}`, 'latin1')), chunk('XMP ', Buffer.from(`<x>${GPS_TAG}</x>`, 'latin1'))]);
  const size = Buffer.alloc(4);
  size.writeUInt32LE(body.length);
  return Buffer.concat([Buffer.from('RIFF', 'latin1'), size, body]);
}
const GIF = Buffer.from('R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==', 'base64');
const sips = (file) => {
  const r = spawnSync('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', file], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.match(/pixelWidth: (\d+)[\s\S]*pixelHeight: (\d+)/)?.slice(1).map(Number) : undefined;
};

function vault() {
  const root = mkdtempSync(join(tmpdir(), 'sync-posts-'));
  const dirs = {
    postsDir: join(root, 'notes', 'posts'),
    attachDir: join(root, 'notes', 'files'),
    outDir: join(root, 'site', 'src', 'content', 'posts'),
    publicDir: join(root, 'site', 'public', 'posts'),
  };
  for (const d of Object.values(dirs)) mkdirSync(d, { recursive: true });
  for (const d of [dirs.outDir, dirs.publicDir]) writeFileSync(join(d, MARKER), 'owned by sync-posts\n');
  return { root, ...dirs };
}
const listing = (d) => readdirSync(d).filter((n) => !n.startsWith('.')).sort();
/** Render an output post the way the site does (satteri, GFM) and run the build's HTML check. */
const rendered = (text) => markdownToHtml(text.replace(/^---\n[\s\S]*?\n---\n/, ''), { features: { gfm: true } }).html;
const img = (slug, n, w, h, alt, ext = 'png') => `<img src="/posts/${slug}/${slug}-${n}.${ext}" alt="${alt}" width="${w}" height="${h}" loading="lazy" decoding="async">`;

/**
  A post with valid public frontmatter, overridable field by field (null drops
  a field). Strings are quoted, except dates and values starting with [ or ",
  which are written as typed (so `date: 2026-11-27` is unquoted, as in Obsidian).
*/
function post(fields = {}, body = 'Body text.') {
  const all = { title: 'A post', date: '2026-11-27', summary: 'A short summary.', draft: false, ...fields };
  const raw = (v) => typeof v !== 'string' || /^[\["]|^\d{4}-\d{2}-\d{2}/.test(v);
  const lines = Object.entries(all)
    .filter(([, v]) => v !== null)
    .map(([k, v]) => `${k}: ${raw(v) ? v : JSON.stringify(v)}`);
  return `---\n${lines.join('\n')}\n---\n\n${body}\n`;
}

const write = (dir, name, text) => writeFileSync(join(dir, name), text);
const out = (v, slug) => readFileSync(join(v.outDir, `${slug}.md`), 'utf8');
const reasonFor = (r, file) => r.skipped.find((s) => s.file === file)?.reason ?? '';

/* ---------- draft and required fields ---------- */

test('a post without draft stays private; draft: false publishes', async () => {
  const v = vault();
  write(v.postsDir, 'hidden.md', post({ draft: null }));
  write(v.postsDir, 'shown.md', post());
  const r = await syncPosts(v);
  assert.match(reasonFor(r, 'hidden.md'), /draft/);
  assert.deepEqual(r.published, ['shown']);
  assert.ok(!existsSync(join(v.outDir, 'hidden.md')));
});

test('only the boolean false publishes: draft: true, "false" and no stay private', async () => {
  const v = vault();
  write(v.postsDir, 'a.md', post({ draft: true }));
  write(v.postsDir, 'b.md', post({ draft: '"false"' }));
  write(v.postsDir, 'c.md', post({ draft: 'no' }));
  const r = await syncPosts(v);
  assert.deepEqual(r.published, []);
  for (const f of ['a.md', 'b.md', 'c.md']) assert.match(reasonFor(r, f), /draft/);
});

test('draft: true is a counted draft; a missing or non-boolean draft is named with a Korean hint', async () => {
  const v = vault();
  write(v.postsDir, 'a.md', post({ draft: true }));
  write(v.postsDir, 'b.md', post({ draft: '"false"' }));
  write(v.postsDir, 'c.md', post({ draft: null }));
  write(v.postsDir, 'd.md', post({ date: '27/11/2026' }));
  const r = await syncPosts(v);
  const g = sortSkipped(r.skipped);
  assert.deepEqual(g.drafts.map((s) => s.file), ['a.md']);
  assert.deepEqual(g.unclear.map((s) => s.file), ['b.md', 'c.md']);
  assert.deepEqual(g.errors.map((s) => s.file), ['d.md']);
  for (const u of g.unclear) assert.match(postHint(u), /`draft: false`라고 적어야 올라갑니다/);
  assert.equal(reasonFor(r, 'b.md'), 'draft: "false" is not the plain false, so it stays private');
  assert.match(postHint(g.errors[0]), /date: 2026-11-28/);
  const c = cli(v);
  assert.match(c.stdout, /b\.md: `draft: false`라고 적어야 올라갑니다/);
});

test("a date like '27/11/2026' is skipped with a date reason; a missing title is skipped", async () => {
  const v = vault();
  write(v.postsDir, 'bad-date.md', post({ date: '27/11/2026' }));
  write(v.postsDir, 'no-date-day.md', post({ date: '2026-02-30' }));
  write(v.postsDir, 'no-title.md', post({ title: null }));
  const r = await syncPosts(v);
  assert.match(reasonFor(r, 'bad-date.md'), /date/);
  assert.match(reasonFor(r, 'no-date-day.md'), /date/);
  assert.match(reasonFor(r, 'no-title.md'), /title/);
  assert.deepEqual(r.published, []);
});

test('cite: dissertation reaches the site; any other cite value is skipped', async () => {
  const v = vault();
  write(v.postsDir, 'cited.md', post({ cite: 'dissertation' }));
  write(v.postsDir, 'plain.md', post());
  write(v.postsDir, 'odd.md', post({ cite: 'book' }));
  const r = await syncPosts(v);
  assert.deepEqual(r.published.sort(), ['cited', 'plain']);
  assert.match(out(v, 'cited'), /^cite: dissertation$/m);
  assert.doesNotMatch(out(v, 'plain'), /^cite:/m);
  assert.match(reasonFor(r, 'odd.md'), /cite/);
});

test('a missing or long summary and an unknown lang are skipped', async () => {
  const v = vault();
  write(v.postsDir, 'no-summary.md', post({ summary: null }));
  write(v.postsDir, 'long-summary.md', post({ summary: 'x'.repeat(201) }));
  write(v.postsDir, 'french.md', post({ lang: 'fr' }));
  write(v.postsDir, 'korean.md', post({ lang: 'ko', summary: '가'.repeat(200) }));
  const r = await syncPosts(v);
  assert.match(reasonFor(r, 'no-summary.md'), /summary/);
  assert.match(reasonFor(r, 'long-summary.md'), /summary/);
  assert.match(reasonFor(r, 'french.md'), /lang/);
  assert.deepEqual(r.published, ['korean'], '200 Hangul characters are within the limit');
});

test('missing or malformed frontmatter is skipped with a frontmatter reason', async () => {
  const v = vault();
  write(v.postsDir, 'none.md', 'Just text, no frontmatter.\n');
  write(v.postsDir, 'broken.md', '---\ntitle: "unclosed\ndraft: false\n---\n\nText\n');
  write(v.postsDir, 'unclosed.md', '---\ntitle: A\ndraft: false\n\nText with no closing fence\n');
  write(v.postsDir, 'list.md', '---\n- a\n- b\n---\n\nText\n');
  const r = await syncPosts(v);
  for (const f of ['none.md', 'broken.md', 'unclosed.md', 'list.md']) assert.match(reasonFor(r, f), /frontmatter/, f);
  assert.deepEqual(r.published, []);
});

test('files starting with _ (the how-to, the sample) and non-Markdown files are ignored', async () => {
  const v = vault();
  write(v.postsDir, '_글쓰기 안내.md', post());
  write(v.postsDir, '_시험 글.md', post());
  write(v.postsDir, 'notes.txt', 'x');
  const r = await syncPosts(v);
  assert.deepEqual(r, { published: [], skipped: [], warnings: [], removed: [] });
});

/* ---------- slugs ---------- */

test("'첫 글.md' needs a slug; slug: first-post writes first-post.md", async () => {
  const v = vault();
  write(v.postsDir, '첫 글.md', post());
  let r = await syncPosts(v);
  assert.match(reasonFor(r, '첫 글.md'), /slug/);
  write(v.postsDir, '첫 글.md', post({ slug: 'first-post' }));
  r = await syncPosts(v);
  assert.deepEqual(r.published, ['first-post']);
  assert.ok(existsSync(join(v.outDir, 'first-post.md')));
});

test('an ASCII file name gives the slug; a bad slug is skipped', async () => {
  const v = vault();
  write(v.postsDir, 'Notes From Gulu.md', post());
  write(v.postsDir, 'bad.md', post({ slug: 'Bad Slug' }));
  const r = await syncPosts(v);
  assert.deepEqual(r.published, ['notes-from-gulu']);
  assert.match(reasonFor(r, 'bad.md'), /slug/);
});

test('a slug taken by a site page (subscribe) is skipped', async () => {
  const v = vault();
  write(v.postsDir, 'a.md', post({ slug: 'subscribe' }));
  const r = await syncPosts(v);
  assert.deepEqual(r.published, []);
  assert.match(reasonFor(r, 'a.md'), /taken by a page/);
});

test('a duplicate slug skips the second file', async () => {
  const v = vault();
  write(v.postsDir, 'a.md', post({ slug: 'same' }));
  write(v.postsDir, 'b.md', post({ slug: 'same' }));
  const r = await syncPosts(v);
  assert.deepEqual(r.published, ['same']);
  assert.match(reasonFor(r, 'b.md'), /slug/);
});

/* ---------- images ---------- */

test('![[fig.png|A bar chart]] is copied as <slug>-1.png and becomes an img with its size', async () => {
  const v = vault();
  write(v.attachDir, 'fig.png', PNG);
  write(v.postsDir, 'p.md', post({}, 'Before.\n\n![[fig.png|A bar chart]]\n\nAfter.'));
  const r = await syncPosts(v);
  assert.deepEqual(r.published, ['p']);
  assert.deepEqual(readFileSync(join(v.publicDir, 'p', 'p-1.png')), PNG);
  assert.ok(out(v, 'p').includes(img('p', 1, 4, 2, 'A bar chart')));
  assert.deepEqual(r.warnings, []);
});

test('an image beside the post, a width suffix and a file name with spaces', async () => {
  const v = vault();
  write(v.postsDir, 'my chart.png', PNG);
  write(v.postsDir, 'p.md', post({}, '![[my chart.png|Enrolment by year|400]]'));
  const r = await syncPosts(v);
  assert.deepEqual(r.published, ['p']);
  assert.deepEqual(listing(join(v.publicDir, 'p')), ['p-1.png']);
  assert.ok(out(v, 'p').includes(img('p', 1, 4, 2, 'Enrolment by year')));
});

test('![[fig.png]] without alt text publishes with an alt warning', async () => {
  const v = vault();
  write(v.attachDir, 'fig.png', PNG);
  write(v.postsDir, 'p.md', post({}, '![[fig.png]]'));
  const r = await syncPosts(v);
  assert.deepEqual(r.published, ['p']);
  assert.equal(r.warnings.length, 1);
  assert.equal(r.warnings[0].file, 'p.md');
  assert.match(r.warnings[0].message, /alt/);
});

test('a missing image skips the post, naming the file', async () => {
  const v = vault();
  write(v.postsDir, 'p.md', post({}, '![[없는.png|Missing]]'));
  const r = await syncPosts(v);
  assert.deepEqual(r.published, []);
  assert.match(reasonFor(r, 'p.md'), /없는\.png/);
});

test('an embed reaching outside the post folder or the attachments folder is rejected and nothing is copied', async () => {
  const v = vault();
  write(v.root, 'secret.png', PNG);
  write(v.postsDir, 'up.md', post({}, '![[../../../secret.png|Secret]]'));
  write(v.postsDir, 'abs.md', post({}, `![[${join(v.root, 'secret.png')}|Secret]]`));
  write(v.postsDir, 'md-up.md', post({}, '![Secret](../../../secret.png)'));
  const r = await syncPosts(v);
  assert.deepEqual(r.published, []);
  for (const f of ['up.md', 'abs.md', 'md-up.md']) assert.match(reasonFor(r, f), /path/, f);
  assert.deepEqual(listing(v.publicDir), []);
});

test('an embed of a note or a PDF is not copied, is dropped from the text and is reported', async () => {
  const v = vault();
  write(v.attachDir, 'paper.pdf', 'pdf');
  write(v.postsDir, 'other note.md', 'private');
  write(v.postsDir, 'p.md', post({}, 'A.\n\n![[other note]]\n\n![[other note.md]]\n\n![[paper.pdf]]\n\nB.'));
  const r = await syncPosts(v);
  assert.deepEqual(r.published, ['p']);
  assert.ok(!existsSync(join(v.publicDir, 'p')), 'no image folder');
  assert.equal(r.warnings.length, 3);
  assert.ok(r.warnings.every((w) => /not an image/.test(w.message)));
  assert.doesNotMatch(out(v, 'p'), /other note|paper|private/);
});

test('an SVG embed is not copied (it could carry script)', async () => {
  const v = vault();
  write(v.attachDir, 'x.svg', '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  write(v.postsDir, 'p.md', post({}, '![[x.svg|X]]'));
  const r = await syncPosts(v);
  assert.ok(!existsSync(join(v.publicDir, 'p', 'x.svg')));
  assert.match(r.warnings[0]?.message ?? '', /not an image/);
});

test('a remote image is refused (no external requests)', async () => {
  const v = vault();
  write(v.postsDir, 'p.md', post({}, '![A chart](https://example.org/chart.png)'));
  const r = await syncPosts(v);
  assert.match(reasonFor(r, 'p.md'), /remote/);
});

test('an image followed by an italic line becomes a figure with a caption', async () => {
  const v = vault();
  write(v.attachDir, 'fig.png', PNG);
  write(v.postsDir, 'p.md', post({}, '![[fig.png|A bar chart]]\n*Figure 1. Enrolment, 2020 to 2025 & <after>*'));
  await syncPosts(v);
  const text = out(v, 'p');
  assert.ok(text.includes(`<figure>\n${img('p', 1, 4, 2, 'A bar chart')}\n<figcaption>Figure 1. Enrolment, 2020 to 2025 &amp; &lt;after&gt;</figcaption>\n</figure>`), text);
});

/* ---------- Obsidian syntax ---------- */

test('wikilinks become their visible text', async () => {
  const v = vault();
  write(v.postsDir, 'p.md', post({}, 'See [[다른 노트|보이는 글]] and [[다른 노트]] and [[Note#Part]].'));
  await syncPosts(v);
  const text = out(v, 'p');
  assert.match(text, /See 보이는 글 and 다른 노트 and Note\./);
  assert.doesNotMatch(text, /\[\[/);
});

test('a callout becomes a plain blockquote', async () => {
  const v = vault();
  write(v.postsDir, 'p.md', post({}, '> [!note] 제목\n> Inside the callout.\n\n> [!warning]-\n> Folded.'));
  await syncPosts(v);
  const text = out(v, 'p');
  assert.doesNotMatch(text, /\[!/);
  assert.match(text, /> \*\*제목\*\*\n>\n> Inside the callout\./, 'the title is a paragraph of its own');
  assert.match(text, /> Folded\./);
});

test('a # heading becomes ## (the page has one h1, the post title); code keeps its #', async () => {
  const v = vault();
  write(v.postsDir, 'p.md', post({}, '# Top\n\n## Second\n\n```sh\n# a shell comment\n```'));
  await syncPosts(v);
  const text = out(v, 'p');
  assert.match(text, /^## Top$/m);
  assert.match(text, /^## Second$/m);
  assert.match(text, /^# a shell comment$/m);
});

test('%% comments %% are removed, inline and across lines', async () => {
  const v = vault();
  write(v.postsDir, 'p.md', post({}, 'Kept %%private aside%% text.\n\n%%\nwhole private block\n%%\n\nEnd.'));
  await syncPosts(v);
  const text = out(v, 'p');
  assert.doesNotMatch(text, /private/);
  assert.match(text, /Kept\s+text\./);
});

test('raw HTML is escaped, so <script> is shown as text; code keeps it verbatim', async () => {
  const v = vault();
  const body = [
    'Hello <script>alert(1)</script> and <img src=x onerror=alert(1)>.',
    '',
    '<div onclick="x()">block</div>',
    '',
    'Inline `<b>code</b>` stays. A link: <https://example.org>.',
    '',
    '```html',
    '<script>shown()</script>',
    '```',
  ].join('\n');
  write(v.postsDir, 'p.md', post({}, body));
  const r = await syncPosts(v);
  const text = out(v, 'p');
  const prose = text.split('```')[0];
  assert.doesNotMatch(prose.replace(/`[^`]*`/g, ''), /<(script|img|div)/);
  assert.match(text, /&lt;script>alert\(1\)&lt;\/script>/);
  assert.equal(unsafeHtml(rendered(text)), null);
  assert.match(text, /`<b>code<\/b>`/);
  assert.match(text, /<https:\/\/example\.org>/, 'autolinks are Markdown, not HTML');
  assert.match(text, /```html\n<script>shown\(\)<\/script>\n```/);
  assert.match(rendered(text), /<code class="language-html">&lt;script&gt;shown\(\)&lt;\/script&gt;/);
  assert.ok(r.warnings.some((w) => /HTML/.test(w.message)));
});

test('a javascript: link skips the post', async () => {
  const v = vault();
  write(v.postsDir, 'p.md', post({}, '[click](javascript:alert(1))'));
  const r = await syncPosts(v);
  assert.match(reasonFor(r, 'p.md'), /link/);
});

/* ---------- output and sync ---------- */

test('vault-only frontmatter (tags, created, updated, status, agent) is not in the output', async () => {
  const v = vault();
  write(
    v.postsDir,
    'p.md',
    post({ tags: '[site, post]', created: '2026-11-27T08:00:00+03:00', updated: '2026-11-28T08:00:00+03:00', status: 'done', agent: 'x' }),
  );
  await syncPosts(v);
  const text = out(v, 'p');
  const fm = text.split('---')[1];
  assert.doesNotMatch(fm, /tags|created|updated|status|agent|draft|slug/);
  assert.match(fm, /title: A post/);
  assert.match(fm, /date: "?2026-11-27"?/);
  assert.match(fm, /lang: en/);
  assert.match(fm, /summary: A short summary\./);
});

test('a published post switched back to draft: true is removed with its images', async () => {
  const v = vault();
  write(v.attachDir, 'fig.png', PNG);
  write(v.postsDir, 'p.md', post({}, '![[fig.png|A chart]]'));
  write(v.postsDir, 'q.md', post());
  await syncPosts(v);
  assert.ok(existsSync(join(v.publicDir, 'p', 'p-1.png')));
  write(v.postsDir, 'p.md', post({ draft: true }, '![[fig.png|A chart]]'));
  const r = await syncPosts(v);
  assert.deepEqual(r.removed, ['p']);
  assert.deepEqual(r.published, ['q']);
  assert.ok(!existsSync(join(v.outDir, 'p.md')));
  assert.ok(!existsSync(join(v.publicDir, 'p')));
  assert.ok(existsSync(join(v.outDir, 'q.md')));
});

test('a deleted post, a renamed slug and a dropped image are cleaned up; .gitkeep stays', async () => {
  const v = vault();
  write(v.outDir, '.gitkeep', '');
  write(v.attachDir, 'a.png', PNG);
  write(v.attachDir, 'b.png', PNG);
  write(v.postsDir, 'p.md', post({}, '![[a.png|A]] ![[b.png|B]]'));
  write(v.postsDir, 'gone.md', post());
  await syncPosts(v);
  write(v.postsDir, 'p.md', post({ slug: 'renamed' }, '![[a.png|A]]'));
  write(v.postsDir, 'gone.md', 'deleted below');
  execFileSync('rm', [join(v.postsDir, 'gone.md')]);
  const r = await syncPosts(v);
  assert.deepEqual(r.removed, ['gone', 'p']);
  assert.deepEqual(readdirSync(v.outDir).sort(), ['.gitkeep', MARKER, 'renamed.md']);
  assert.deepEqual(listing(v.publicDir), ['renamed']);
  assert.deepEqual(listing(join(v.publicDir, 'renamed')), ['renamed-1.png']);
  assert.ok(existsSync(join(v.publicDir, MARKER)), 'the marker stays');
});

test('a post that becomes invalid is taken down too', async () => {
  const v = vault();
  write(v.postsDir, 'p.md', post());
  await syncPosts(v);
  write(v.postsDir, 'p.md', post({ date: 'soon' }));
  const r = await syncPosts(v);
  assert.deepEqual(r.removed, ['p']);
  assert.ok(!existsSync(join(v.outDir, 'p.md')));
});

test('a second run with nothing changed changes nothing', async () => {
  const v = vault();
  write(v.attachDir, 'fig.png', PNG);
  write(v.postsDir, 'p.md', post({}, '![[fig.png|A chart]]'));
  await syncPosts(v);
  const before = out(v, 'p');
  const r = await syncPosts(v);
  assert.deepEqual(r, { published: ['p'], skipped: [], warnings: [], removed: [] });
  assert.equal(out(v, 'p'), before);
});

test('the script never writes into the vault', async () => {
  const v = vault();
  write(v.attachDir, 'fig.png', PNG);
  write(v.postsDir, 'p.md', post({}, '![[fig.png|A chart]]'));
  write(v.postsDir, 'draft.md', post({ draft: true }));
  const list = () => [readdirSync(v.postsDir).sort(), readdirSync(v.attachDir).sort()];
  const before = list();
  await syncPosts(v);
  assert.deepEqual(list(), before);
});

/* ---------- the command ---------- */

function cli(v) {
  return spawnSync(process.execPath, [SCRIPT], {
    env: { ...process.env, POSTS_DIR: v.postsDir, ATTACH_DIR: v.attachDir, OUT_DIR: v.outDir, PUBLIC_DIR: v.publicDir },
    encoding: 'utf8',
  });
}

test('the command exits 0 with only warnings and drafts, 1 with an error', () => {
  const v = vault();
  write(v.attachDir, 'fig.png', PNG);
  write(v.postsDir, 'p.md', post({}, '![[fig.png]]'));
  write(v.postsDir, 'd.md', post({ draft: true }));
  let r = cli(v);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout + r.stderr, /alt/);
  write(v.postsDir, 'bad.md', post({ date: '27/11/2026' }));
  r = cli(v);
  assert.equal(r.status, 1);
  assert.match(r.stdout + r.stderr, /bad\.md/);
});

/* ---------- Markdown parsed, not matched by regex ---------- */

const STRAY = (middle) => `One stray \` here.\n\n${middle}\n\nAnother \` there.`;

test('raw HTML between two stray backticks is still escaped (a javascript: link cannot hide there)', async () => {
  const v = vault();
  write(v.postsDir, 'p.md', post({}, STRAY('<a href="&#106;avascript:alert(1)">click</a>')));
  const r = await syncPosts(v);
  assert.deepEqual(r.published, ['p']);
  const html = rendered(out(v, 'p'));
  assert.equal(unsafeHtml(html), null, html);
  assert.doesNotMatch(html, /<a href/);
});

test('%% comments %% and [[links]] between two stray backticks are still converted', async () => {
  const v = vault();
  write(v.postsDir, 'p.md', post({}, STRAY('Kept %%private notes%% and [[Some note|shown]].')));
  await syncPosts(v);
  const text = out(v, 'p');
  assert.doesNotMatch(text, /private|\[\[/);
  assert.match(text, /Kept\s+and shown\./);
});

test('<img src=x/onerror=...> with no space before the handler is escaped', async () => {
  const v = vault();
  write(v.postsDir, 'p.md', post({}, 'A <img src=x/onerror=alert(1)> b'));
  await syncPosts(v);
  assert.doesNotMatch(rendered(out(v, 'p')), /<img/);
});

test('entity- and tab-encoded javascript: in links, autolinks and definitions skips the post', async () => {
  const v = vault();
  const cases = {
    'entity.md': '[x](&#106;avascript:alert(1))',
    'tab.md': '[x](java&#x09;script:alert(1))',
    'upper.md': '[x](JavaScript:alert(1))',
    'auto.md': '<javascript:alert(1)>',
    'def.md': '[x][r]\n\n[r]: &#106;avascript:alert(1)',
    'def-tab.md': '[x]\n\n[x]: java&#x09;script:alert(1)',
    'data.md': '[x](data:text/html,hi)',
    'other.md': '[x](ftp://example.org/f)',
  };
  for (const [f, body] of Object.entries(cases)) write(v.postsDir, f, post({ slug: f.slice(0, -3) }, body));
  write(v.postsDir, 'ok.md', post({}, '[a](https://example.org) [b](/writing/) [c](#notes) [d](mailto:a@b.org) [e](notes.html)'));
  const r = await syncPosts(v);
  for (const f of Object.keys(cases)) assert.match(reasonFor(r, f), /link/, f);
  assert.deepEqual(r.published, ['ok']);
  assert.deepEqual(listing(v.outDir), ['ok.md']);
});

test('an indented code block keeps its indentation and its < (it is code)', async () => {
  const v = vault();
  write(v.postsDir, 'p.md', post({}, '    <b>indented code</b>\n\nText.'));
  await syncPosts(v);
  const text = out(v, 'p');
  assert.match(text, /\n\n {4}<b>indented code<\/b>\n/);
  assert.match(rendered(text), /<pre><code>&lt;b&gt;indented code/);
});

test('a setext (===) heading becomes a level-two heading', async () => {
  const v = vault();
  write(v.postsDir, 'p.md', post({}, 'Top\n===\n\nText.'));
  await syncPosts(v);
  assert.match(rendered(out(v, 'p')), /<h2[^>]*>Top<\/h2>/);
});

test('a fenced code block is never changed, blank lines included', async () => {
  const v = vault();
  const code = '```\n%%not a comment%% [[not a link]] ==x==\n\n\n\n<b>\n```';
  write(v.postsDir, 'p.md', post({}, code));
  await syncPosts(v);
  assert.ok(out(v, 'p').includes(code));
});

/* ---------- robust sync ---------- */

test('an unreadable file does not stop the run: a post switched to draft is still taken down', async () => {
  const v = vault();
  write(v.postsDir, 'p.md', post());
  write(v.postsDir, 'locked.md', post());
  await syncPosts(v);
  write(v.postsDir, 'p.md', post({ draft: true }));
  chmodSync(join(v.postsDir, 'locked.md'), 0o000);
  try {
    const r = await syncPosts(v);
    assert.ok(r.removed.includes('p'));
    assert.ok(!existsSync(join(v.outDir, 'p.md')));
    assert.match(reasonFor(r, 'locked.md'), /read/);
    assert.ok(r.removed.includes('locked'), 'an unreadable post is not kept either');
  } finally {
    chmodSync(join(v.postsDir, 'locked.md'), 0o644);
  }
});

test('a failed image write takes down only its own post', async () => {
  const v = vault();
  write(v.attachDir, 'fig.png', PNG);
  write(v.postsDir, 'p.md', post({}, '![[fig.png|A]]'));
  write(v.postsDir, 'q.md', post());
  write(v.publicDir, 'p', 'a file where the image folder should be');
  chmodSync(join(v.publicDir, 'p'), 0o444);
  chmodSync(v.publicDir, 0o555);
  try {
    const r = await syncPosts(v);
    assert.deepEqual(r.published, ['q']);
    assert.match(reasonFor(r, 'p.md'), /image/);
    assert.ok(!existsSync(join(v.outDir, 'p.md')));
  } finally {
    chmodSync(v.publicDir, 0o755);
  }
});

test('a folder without the .sync-posts-owned marker is refused and nothing is deleted', async () => {
  const v = vault();
  const prose = join(v.root, 'site', 'src', 'content');
  write(prose, 'about.md', 'prose');
  write(v.postsDir, 'p.md', post());
  await assert.rejects(syncPosts({ ...v, outDir: prose }), /\.sync-posts-owned/);
  const pub = join(v.root, 'site', 'public');
  write(pub, 'favicon.svg', 'svg');
  await assert.rejects(syncPosts({ ...v, publicDir: pub }), /\.sync-posts-owned/);
  assert.ok(existsSync(join(prose, 'about.md')));
  assert.ok(existsSync(join(pub, 'favicon.svg')));
});

/* ---------- images ---------- */

test('JPEG: Exif (with GPS), XMP and comments are removed; the image still decodes at 16 x 8', async () => {
  const v = vault();
  write(v.attachDir, 'photo.jpg', jpegWithGps());
  write(v.postsDir, 'p.md', post({}, '![[photo.jpg|A photo]]'));
  const r = await syncPosts(v);
  assert.deepEqual(r.published, ['p']);
  const file = join(v.publicDir, 'p', 'p-1.jpg');
  const bytes = readFileSync(file);
  assert.equal(bytes.indexOf('Exif'), -1);
  assert.equal(bytes.indexOf(GPS_TAG), -1);
  assert.equal(bytes.indexOf('xmpmeta'), -1);
  assert.equal(bytes.indexOf('Taken at home'), -1);
  assert.ok(bytes.includes(Buffer.from('JFIF')), 'JFIF APP0 is kept');
  assert.deepEqual(imageInfo(bytes), { ext: 'jpg', width: 16, height: 8, orientation: 1 });
  const s = sips(file);
  if (s) assert.deepEqual(s, [16, 8]);
  assert.ok(out(v, 'p').includes(img('p', 1, 16, 8, 'A photo', 'jpg')));
});

test('JPEG: a phone photo keeps its orientation (a new Exif with only that tag); width and height follow it', async () => {
  const v = vault();
  // Exif IFD0: Orientation 6 (rotate 90) and a GPSInfo pointer, little-endian this time
  const tiff = Buffer.alloc(8 + 2 + 24 + 4 + 2 + 12 + 4);
  tiff.write('II', 0, 'latin1');
  tiff.writeUInt16LE(42, 2);
  tiff.writeUInt32LE(8, 4);
  tiff.writeUInt16LE(2, 8);
  tiff.writeUInt16LE(0x0112, 10);
  tiff.writeUInt16LE(3, 12);
  tiff.writeUInt32LE(1, 14);
  tiff.writeUInt16LE(6, 18);
  tiff.writeUInt16LE(0x8825, 22);
  tiff.writeUInt16LE(4, 24);
  tiff.writeUInt32LE(1, 26);
  tiff.writeUInt32LE(38, 30);
  tiff.writeUInt32LE(0, 34);
  tiff.writeUInt16LE(1, 38);
  tiff.writeUInt16LE(1, 40);
  tiff.writeUInt16LE(2, 42);
  tiff.writeUInt32LE(2, 44);
  tiff.write('N\0', 48, 'latin1');
  const exif = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff, Buffer.from(GPS_TAG, 'latin1')]);
  const len = Buffer.alloc(2);
  len.writeUInt16BE(exif.length + 2);
  write(v.attachDir, 'phone.jpg', Buffer.concat([JPEG.subarray(0, 2), Buffer.from([0xff, 0xe1]), len, exif, JPEG.subarray(2)]));
  write(v.postsDir, 'p.md', post({}, '![[phone.jpg|A photo]]'));
  await syncPosts(v);
  const bytes = readFileSync(join(v.publicDir, 'p', 'p-1.jpg'));
  assert.equal(bytes.indexOf(GPS_TAG), -1);
  assert.equal(bytes.indexOf(Buffer.from([0x88, 0x25])), -1, 'no GPSInfo tag');
  assert.equal(imageInfo(bytes).orientation, 6);
  assert.ok(out(v, 'p').includes('width="8" height="16"'), 'rotated size');
});

test('PNG: eXIf, tEXt, iTXt, zTXt and tIME chunks are removed; the rest is untouched', async () => {
  const v = vault();
  const meta = [['eXIf', `MM${GPS_TAG}`], ['tEXt', `Comment\0${GPS_TAG}`], ['iTXt', `XML\0\0\0\0\0${GPS_TAG}`], ['zTXt', `C\0\0x`], ['tIME', '\x07\xea\x0b\x1c\x08\x00\x00']];
  write(v.attachDir, 'chart.png', png(5, 3, meta));
  write(v.postsDir, 'p.md', post({}, '![[chart.png|A chart]]'));
  await syncPosts(v);
  const file = join(v.publicDir, 'p', 'p-1.png');
  const bytes = readFileSync(file);
  assert.deepEqual(bytes, png(5, 3));
  for (const t of ['eXIf', 'tEXt', 'iTXt', 'zTXt', 'tIME', GPS_TAG]) assert.equal(bytes.indexOf(t), -1, t);
  const s = sips(file);
  if (s) assert.deepEqual(s, [5, 3]);
});

test('WebP: EXIF and XMP chunks are removed and the VP8X flags cleared; the image still decodes', async () => {
  const v = vault();
  write(v.attachDir, 'w.webp', webpWithMeta());
  write(v.postsDir, 'p.md', post({}, '![[w.webp|W]]'));
  await syncPosts(v);
  const file = join(v.publicDir, 'p', 'p-1.webp');
  const bytes = readFileSync(file);
  assert.equal(bytes.indexOf(GPS_TAG), -1);
  assert.equal(bytes.indexOf('EXIF'), -1);
  assert.equal(bytes.indexOf('XMP '), -1);
  assert.equal(bytes.readUInt32LE(4), bytes.length - 8, 'RIFF size');
  assert.equal(bytes[20] & 0x0c, 0, 'VP8X flags');
  assert.deepEqual(imageInfo(bytes), { ext: 'webp', width: 1, height: 1, orientation: 1 });
  const s = sips(file);
  if (s) assert.deepEqual(s, [1, 1]);
});

test('GIF passes unchanged with its size; AVIF is refused', async () => {
  const v = vault();
  write(v.attachDir, 'g.gif', GIF);
  write(v.attachDir, 'a.avif', Buffer.from('000000206674797061766966', 'hex'));
  write(v.postsDir, 'g.md', post({}, '![[g.gif|G]]'));
  write(v.postsDir, 'a.md', post({}, '![[a.avif|A]]'));
  const r = await syncPosts(v);
  assert.deepEqual(r.published, ['g']);
  assert.deepEqual(readFileSync(join(v.publicDir, 'g', 'g-1.gif')), GIF);
  assert.ok(out(v, 'g').includes(img('g', 1, 1, 1, 'G', 'gif')));
  assert.match(reasonFor(r, 'a.md'), /AVIF|avif/);
});

test('a file whose bytes are not the image its name says is refused', async () => {
  const v = vault();
  write(v.attachDir, 'fake.png', 'not a png at all');
  write(v.postsDir, 'p.md', post({}, '![[fake.png|F]]'));
  const r = await syncPosts(v);
  assert.match(reasonFor(r, 'p.md'), /fake\.png/);
});

test('images are renamed <slug>-1, <slug>-2 in order of appearance; the same image keeps one name', async () => {
  const v = vault();
  write(v.attachDir, 'Scan of passport.png', png(2, 2));
  write(v.attachDir, 'b.png', png(3, 3));
  write(v.postsDir, 'p.md', post({}, '![[b.png|B]]\n\n![[Scan of passport.png|S]]\n\n![[b.png|B again]]'));
  await syncPosts(v);
  assert.deepEqual(listing(join(v.publicDir, 'p')), ['p-1.png', 'p-2.png']);
  const text = out(v, 'p');
  assert.doesNotMatch(text, /Scan|passport|b\.png/);
  assert.ok(text.includes(img('p', 1, 3, 3, 'B')) && text.includes(img('p', 2, 2, 2, 'S')) && text.includes(img('p', 1, 3, 3, 'B again')));
});

test('two embeds whose names differ only in case are refused', async () => {
  const v = vault();
  write(v.postsDir, 'Fig.png', PNG);
  write(v.attachDir, 'fig.png', png(3, 3));
  write(v.postsDir, 'p.md', post({}, '![[Fig.png|A]] ![[fig.png|B]]'));
  const r = await syncPosts(v);
  assert.match(reasonFor(r, 'p.md'), /case/);
});

test('a symlink in the attachments folder pointing outside it is refused', async () => {
  const v = vault();
  write(v.root, 'secret.png', PNG);
  symlinkSync(join(v.root, 'secret.png'), join(v.attachDir, 'link.png'));
  write(v.postsDir, 'p.md', post({}, '![[link.png|L]]'));
  const r = await syncPosts(v);
  assert.match(reasonFor(r, 'p.md'), /path/);
  assert.deepEqual(listing(v.publicDir), []);
});

/* ---------- frontmatter details ---------- */

test('a BOM and CRLF line endings are accepted', async () => {
  const v = vault();
  write(v.postsDir, 'p.md', '\uFEFF' + post().replace(/\n/g, '\r\n'));
  const r = await syncPosts(v);
  assert.deepEqual(r.published, ['p']);
});

test('slug: ../../x is refused', async () => {
  const v = vault();
  write(v.postsDir, 'p.md', post({ slug: '../../x' }));
  const r = await syncPosts(v);
  assert.match(reasonFor(r, 'p.md'), /slug/);
  assert.deepEqual(listing(v.outDir), []);
});

/* ---------- local configuration ---------- */

test('with no POSTS_DIR and no site.local.json the command stops and names the file', () => {
  const v = vault();
  const r = spawnSync(process.execPath, [SCRIPT], {
    env: { ...process.env, POSTS_DIR: '', ATTACH_DIR: '', SITE_LOCAL_CONFIG: join(v.root, 'site.local.json'), OUT_DIR: v.outDir, PUBLIC_DIR: v.publicDir },
    encoding: 'utf8',
  });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /site\.local\.json/);
});

test('postsDir and attachDir are read from site.local.json', () => {
  const v = vault();
  write(v.postsDir, 'p.md', post());
  const config = join(v.root, 'site.local.json');
  writeFileSync(config, JSON.stringify({ postsDir: v.postsDir, attachDir: v.attachDir }));
  const r = spawnSync(process.execPath, [SCRIPT], {
    env: { ...process.env, POSTS_DIR: '', ATTACH_DIR: '', SITE_LOCAL_CONFIG: config, OUT_DIR: v.outDir, PUBLIC_DIR: v.publicDir },
    encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(join(v.outDir, 'p.md')));
});


/* ---------- more cases ---------- */

/** A 16 x 8 progressive JPEG (10 scans) made with macOS ImageIO; carries JFIF, Exif and Photoshop APP13. */
const PROGRESSIVE = Buffer.from('/9j/4AAQSkZJRgABAQAASABIAAD/4QBMRXhpZgAATU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQAAAABAAAAEKADAAQAAAABAAAACAAAAAD/7QA4UGhvdG9zaG9wIDMuMAA4QklNBAQAAAAAAAA4QklNBCUAAAAAABDUHYzZjwCyBOmACZjs+EJ+/8IAEQgACAAQAwEiAAIRAQMRAf/EAB8AAAEFAQEBAQEBAAAAAAAAAAMCBAEFAAYHCAkKC//EAMMQAAEDAwIEAwQGBAcGBAgGcwECAAMRBBIhBTETIhAGQVEyFGFxIweBIJFCFaFSM7EkYjAWwXLRQ5I0ggjhU0AlYxc18JNzolBEsoPxJlQ2ZJR0wmDShKMYcOInRTdls1V1pJXDhfLTRnaA40dWZrQJChkaKCkqODk6SElKV1hZWmdoaWp3eHl6hoeIiYqQlpeYmZqgpaanqKmqsLW2t7i5usDExcbHyMnK0NTV1tfY2drg5OXm5+jp6vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAQIAAwQFBgcICQoL/8QAwxEAAgIBAwMDAgMFAgUCBASHAQACEQMQEiEEIDFBEwUwIjJRFEAGMyNhQhVxUjSBUCSRoUOxFgdiNVPw0SVgwUThcvEXgmM2cCZFVJInotIICQoYGRooKSo3ODk6RkdISUpVVldYWVpkZWZnaGlqc3R1dnd4eXqAg4SFhoeIiYqQk5SVlpeYmZqgo6SlpqeoqaqwsrO0tba3uLm6wMLDxMXGx8jJytDT1NXW19jZ2uDi4+Tl5ufo6ery8/T19vf4+fr/2wBDAAYGBgYGBgoGBgoOCgoKDhIODg4OEhcSEhISEhccFxcXFxcXHBwcHBwcHBwiIiIiIiInJycnJywsLCwsLCwsLCz/2wBDAQcHBwsKCxMKChMuHxofLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi7/2gAMAwEAAhEDEQAAAencc/b5v//aAAgBAQABBQKS9kRfolkN3//aAAgBAxEBPwHH6v8A/9oACAECEQE/Ac/Gyn//2gAIAQEABj8CTagDE0ZjJ6dX/8QAMxABAAMAAgICAgIDAQEAAAILAREAITFBUWFxgZGhscHw0RDh8SAwQFBgcICQoLDA0OD/2gAIAQEAAT8hmC3WztzOuF//2gAMAwEAAhEDEQAAENv/xAAzEQEBAQADAAECBQUBAQABAQkBABEhMRBBUWEgcfCRgaGx0cHh8TBAUGBwgJCgsMDQ4P/aAAgBAxEBPxAab+l//9oACAECEQE/EObo3L//2gAIAQEAAT8QXQBWQxljY/VXgpCJBBmxN//Z', 'base64');
const jseg = (marker, data) => {
  const len = Buffer.alloc(2);
  len.writeUInt16BE(data.length + 2);
  return Buffer.concat([Buffer.from([0xff, marker]), len, Buffer.from(data)]);
};
/** Offsets of every SOS marker (FF DA) in a JPEG's bytes. */
const sosAt = (b) => [...b.keys()].filter((i) => b[i] === 0xff && b[i + 1] === 0xda);
const decodes = (file, w, h) => {
  const s = sips(file);
  if (s) assert.deepEqual(s, [w, h], 'sips decodes it at the same size');
};

test('JPEG: data after EOI (a motion-photo trailer) is dropped', async () => {
  const v = vault();
  write(v.attachDir, 'm.jpg', Buffer.concat([JPEG, Buffer.from('MOTION-PHOTO-MP4-TRAILER with Exif GPS', 'latin1')]));
  write(v.postsDir, 'p.md', post({}, '![[m.jpg|M]]'));
  await syncPosts(v);
  const file = join(v.publicDir, 'p', 'p-1.jpg');
  const bytes = readFileSync(file);
  assert.equal(bytes.indexOf('MOTION'), -1);
  assert.deepEqual([...bytes.subarray(-2)], [0xff, 0xd9], 'ends at EOI');
  decodes(file, 16, 8);
});

test('JPEG: COM and APPn segments between scans and before EOI are dropped; a progressive JPEG still decodes', async () => {
  const v = vault();
  const [first, second] = sosAt(PROGRESSIVE);
  const eoi = PROGRESSIVE.length - 2;
  const tampered = Buffer.concat([
    PROGRESSIVE.subarray(0, second),
    jseg(0xfe, 'BETWEEN-SCANS-COMMENT'),
    jseg(0xe1, 'Exif\0\0BETWEEN-SCANS-EXIF'),
    PROGRESSIVE.subarray(second, eoi),
    jseg(0xfe, 'BEFORE-EOI-COMMENT'),
    PROGRESSIVE.subarray(eoi),
  ]);
  assert.ok(first < second);
  write(v.attachDir, 'prog.jpg', tampered);
  write(v.postsDir, 'p.md', post({}, '![[prog.jpg|P]]'));
  const r = await syncPosts(v);
  assert.deepEqual(r.published, ['p']);
  const file = join(v.publicDir, 'p', 'p-1.jpg');
  const bytes = readFileSync(file);
  for (const t of ['BETWEEN-SCANS', 'BEFORE-EOI', 'Exif', 'Photoshop']) assert.equal(bytes.indexOf(t), -1, t);
  assert.equal(sosAt(bytes).length, sosAt(PROGRESSIVE).length, 'every scan kept');
  assert.deepEqual(imageInfo(bytes), { ext: 'jpg', width: 16, height: 8, orientation: 1 });
  decodes(file, 16, 8);
});

test('JPEG: only allowlisted segments are kept before the scan; Adobe APP14 is cut to its 12 standard bytes', async () => {
  const v = vault();
  const adobe = Buffer.concat([Buffer.from('Adobe\0\x64\0\0\0\0\x01', 'latin1'), Buffer.from('ADOBE-EXTRA-PRIVATE', 'latin1')]);
  write(v.attachDir, 'a.jpg', Buffer.concat([JPEG.subarray(0, 2), jseg(0xee, adobe), jseg(0xe3, 'APP3-PRIVATE'), jseg(0xe2, 'NOT-ICC-PRIVATE'), JPEG.subarray(2)]));
  write(v.postsDir, 'p.md', post({}, '![[a.jpg|A]]'));
  await syncPosts(v);
  const file = join(v.publicDir, 'p', 'p-1.jpg');
  const bytes = readFileSync(file);
  for (const t of ['ADOBE-EXTRA', 'APP3-PRIVATE', 'NOT-ICC']) assert.equal(bytes.indexOf(t), -1, t);
  const at = bytes.indexOf('Adobe');
  assert.ok(at > 0, 'Adobe APP14 kept');
  assert.equal(bytes.readUInt16BE(at - 2), 14, 'APP14 length: 12 bytes of data');
  decodes(file, 16, 8);
});

test('PNG: a private chunk is dropped (allowlist)', async () => {
  const v = vault();
  write(v.attachDir, 'c.png', png(5, 3, [['prVt', `PRIVATE-${GPS_TAG}`], ['pHYs', '\0\0\x0b\x13\0\0\x0b\x13\x01']]));
  write(v.postsDir, 'p.md', post({}, '![[c.png|C]]'));
  await syncPosts(v);
  const bytes = readFileSync(join(v.publicDir, 'p', 'p-1.png'));
  assert.equal(bytes.indexOf('prVt'), -1);
  assert.ok(bytes.includes(Buffer.from('pHYs')), 'pHYs is allowed');
  decodes(join(v.publicDir, 'p', 'p-1.png'), 5, 3);
});

test('WebP: an unknown chunk is dropped (allowlist)', async () => {
  const v = vault();
  const w = webpWithMeta();
  const extra = Buffer.concat([Buffer.from('XYZW', 'latin1'), Buffer.from([8, 0, 0, 0]), Buffer.from('PRIVATE!', 'latin1')]);
  const body = Buffer.concat([w.subarray(8), extra]);
  const size = Buffer.alloc(4);
  size.writeUInt32LE(body.length);
  write(v.attachDir, 'w.webp', Buffer.concat([Buffer.from('RIFF'), size, body]));
  write(v.postsDir, 'p.md', post({}, '![[w.webp|W]]'));
  await syncPosts(v);
  const bytes = readFileSync(join(v.publicDir, 'p', 'p-1.webp'));
  assert.equal(bytes.indexOf('XYZW'), -1);
  assert.equal(bytes.readUInt32LE(4), bytes.length - 8);
  decodes(join(v.publicDir, 'p', 'p-1.webp'), 1, 1);
});

test('GIF: comment and XMP application extensions are dropped; the NETSCAPE loop is kept', async () => {
  const v = vault();
  const sub = (s) => Buffer.concat([Buffer.from([s.length]), Buffer.from(s, 'latin1')]);
  const netscape = Buffer.concat([Buffer.from([0x21, 0xff]), sub('NETSCAPE2.0'), Buffer.from([3, 1, 0, 0, 0])]);
  const comment = Buffer.concat([Buffer.from([0x21, 0xfe]), sub(`GIF-COMMENT-${GPS_TAG}`), Buffer.from([0])]);
  const xmp = Buffer.concat([Buffer.from([0x21, 0xff]), sub('XMP DataXMP'), sub('<x:xmpmeta>GIF-XMP</x:xmpmeta>'), Buffer.from([0])]);
  const gif = Buffer.concat([GIF.subarray(0, 19), netscape, comment, xmp, GIF.subarray(19), Buffer.from('AFTER-TRAILER', 'latin1')]);
  write(v.attachDir, 'g.gif', gif);
  write(v.postsDir, 'p.md', post({}, '![[g.gif|G]]'));
  await syncPosts(v);
  const file = join(v.publicDir, 'p', 'p-1.gif');
  const bytes = readFileSync(file);
  for (const t of ['GIF-COMMENT', 'GIF-XMP', 'XMP DataXMP', 'AFTER-TRAILER']) assert.equal(bytes.indexOf(t), -1, t);
  assert.ok(bytes.includes(Buffer.from('NETSCAPE2.0')));
  assert.deepEqual(bytes, Buffer.concat([GIF.subarray(0, 19), netscape, GIF.subarray(19)]));
  decodes(file, 1, 1);
});

test('an image line followed directly by text, or starting a list item or a quote, is published as an image', async () => {
  const v = vault();
  write(v.attachDir, 'f.png', PNG);
  const bodies = {
    'next.md': '![[f.png|An image]]\nText right below the image.',
    'list.md': '- ![[f.png|An image]]\n  Text in the item.\n- Second item',
    'quote.md': '> ![[f.png|An image]]\n> Text in the quote.',
    'deep.md': '> - ![[f.png|An image]]\n>   Text in a list in a quote.',
  };
  for (const [f, b] of Object.entries(bodies)) write(v.postsDir, f, post({ slug: f.slice(0, -3) }, b));
  const r = await syncPosts(v);
  assert.deepEqual(r.skipped, []);
  assert.deepEqual(r.published, ['deep', 'list', 'next', 'quote']);
  const html = (slug) => rendered(out(v, slug));
  assert.match(html('next'), /<img [^>]*alt="An image"[^>]*>[\s\S]*<p>Text right below the image\.<\/p>/);
  assert.match(html('list'), /<li>[\s\S]*<img [^>]*>[\s\S]*Text in the item\.[\s\S]*<\/li>\s*<li>[\s\S]*Second item/);
  assert.match(html('quote'), /<blockquote>[\s\S]*<img [^>]*>[\s\S]*<p>Text in the quote\.<\/p>\s*<\/blockquote>/);
  assert.match(html('deep'), /<blockquote>\s*<ul>[\s\S]*<img [^>]*>[\s\S]*Text in a list in a quote\.[\s\S]*<\/ul>\s*<\/blockquote>/);
  for (const slug of r.published) assert.equal(unsafeHtml(html(slug)), null, slug);
});

test('alt text and captions are plain text: entities decoded once, wikilinks converted', async () => {
  const v = vault();
  write(v.attachDir, 'f.png', PNG);
  write(v.postsDir, 'p.md', post({}, '![[f.png|Fish &amp; chips]]\n*Caption with &amp; and [[Other|a link]] and \\* star*'));
  write(v.postsDir, 'q.md', post({}, 'Text ![[f.png|R&amp;D ==marked== \\*x\\*]] more.'));
  await syncPosts(v);
  const p = out(v, 'p');
  assert.ok(p.includes('alt="Fish &amp; chips"'), p);
  assert.ok(p.includes('<figcaption>Caption with &amp; and a link and * star</figcaption>'), p);
  assert.ok(out(v, 'q').includes('alt="R&amp;D marked *x*"'), out(v, 'q'));
});

test('a take-down that fails is reported as an error and does not stop the run', async () => {
  const v = vault();
  write(v.postsDir, 'p.md', post());
  await syncPosts(v);
  write(v.postsDir, 'p.md', post({ draft: true }));
  chmodSync(v.outDir, 0o555);
  try {
    const r = await syncPosts(v);
    assert.match(reasonFor(r, 'p.md'), /draft/);
    const failure = r.skipped.find((s) => /take down/.test(s.reason));
    assert.ok(failure, JSON.stringify(r.skipped));
    assert.doesNotMatch(failure.reason, /^draft/, 'counts as an error, so the command exits 1');
  } finally {
    chmodSync(v.outDir, 0o755);
  }
});

/* ---------- smaller cases ---------- */

/** The JPEG fixture with its JFIF APP0 replaced: a 2 x 1 thumbnail and extra bytes after it. */
function jpegWithThumbnail() {
  const app0 = Buffer.concat([
    Buffer.from('JFIF\0', 'latin1'),
    Buffer.from([1, 1, 0, 0, 0x48, 0, 0x48, 2, 1]),
    Buffer.from('THUMB!', 'latin1'), // 2 x 1 pixels, 3 bytes each
    Buffer.from('APP0-EXTRA-PRIVATE', 'latin1'),
  ]);
  const oldEnd = 4 + JPEG.readUInt16BE(4);
  return Buffer.concat([JPEG.subarray(0, 2), jseg(0xe0, app0), JPEG.subarray(oldEnd)]);
}

test('JPEG: JFIF APP0 is cut to its 14 standard bytes with no thumbnail', async () => {
  const v = vault();
  write(v.attachDir, 't.jpg', jpegWithThumbnail());
  write(v.postsDir, 'p.md', post({}, '![[t.jpg|T]]'));
  const r = await syncPosts(v);
  assert.deepEqual(r.published, ['p']);
  const file = join(v.publicDir, 'p', 'p-1.jpg');
  const bytes = readFileSync(file);
  for (const t of ['THUMB!', 'APP0-EXTRA']) assert.equal(bytes.indexOf(t), -1, t);
  const at = bytes.indexOf('JFIF');
  assert.equal(at, 6, 'APP0 right after SOI');
  assert.equal(bytes.readUInt16BE(at - 2), 16, 'APP0 length: 14 bytes of data');
  assert.deepEqual([...bytes.subarray(at + 12, at + 14)], [0, 0], 'thumbnail 0 x 0');
  assert.deepEqual([...bytes.subarray(at + 5, at + 12)], [1, 1, 0, 0, 0x48, 0, 0x48], 'version, units and density kept');
  decodes(file, 16, 8);
});

test('JPEG: a hierarchical frame (SOF5-7, SOF13-15) is refused, naming the file', async () => {
  const v = vault();
  const sof = JPEG.indexOf(Buffer.from([0xff, 0xc0]));
  for (const marker of [0xc5, 0xc6, 0xc7, 0xcd, 0xce, 0xcf]) {
    const b = Buffer.from(JPEG);
    b[sof + 1] = marker;
    const name = `h${marker.toString(16)}`;
    write(v.attachDir, `${name}.jpg`, b);
    write(v.postsDir, `${name}.md`, post({}, `![[${name}.jpg|H]]`));
  }
  const r = await syncPosts(v);
  assert.deepEqual(r.published, []);
  for (const s of r.skipped) assert.match(s.reason, /h[0-9a-f]+\.jpg.*hierarchical/, s.file);
  assert.equal(r.skipped.length, 6);
});

test('PNG: chunks after IEND are not read, so none is published', async () => {
  const v = vault();
  const after = Buffer.concat([pngChunk('pHYs', Buffer.from('\0\0\x0b\x13\0\0\x0b\x13\x01', 'latin1')), pngChunk('tEXt', Buffer.from(`AFTER-IEND\0${GPS_TAG}`, 'latin1'))]);
  write(v.attachDir, 'c.png', Buffer.concat([png(5, 3), after, Buffer.from('TRAILING-BYTES', 'latin1')]));
  write(v.postsDir, 'p.md', post({}, '![[c.png|C]]'));
  const r = await syncPosts(v);
  assert.deepEqual(r.published, ['p']);
  const bytes = readFileSync(join(v.publicDir, 'p', 'p-1.png'));
  assert.deepEqual(bytes, png(5, 3), 'ends at IEND');
});

/** A WebP chunk (padded to an even length). */
const wchunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32LE(data.length);
  return Buffer.concat([Buffer.from(type, 'latin1'), len, data, data.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0)]);
};
const riff = (chunks) => {
  const body = Buffer.concat([Buffer.from('WEBP', 'latin1'), ...chunks]);
  const size = Buffer.alloc(4);
  size.writeUInt32LE(body.length);
  return Buffer.concat([Buffer.from('RIFF', 'latin1'), size, body]);
};

test('WebP: an ANMF frame is rebuilt from its header and picture chunks; a nested unknown chunk is dropped', async () => {
  const v = vault();
  const vp8x = Buffer.alloc(10);
  vp8x[0] = 0x02; // animation
  const header = Buffer.alloc(16); // offset 0, 0; canvas 1 x 1 (stored minus one); duration 100
  header.writeUIntLE(100, 12, 3);
  const frame = Buffer.concat([header, VP8L, wchunk('XYZW', Buffer.from('ANMF-NESTED-PRIVATE', 'latin1'))]);
  const anim = Buffer.from([0, 0, 0, 0, 0, 0]);
  write(v.attachDir, 'a.webp', riff([wchunk('VP8X', vp8x), wchunk('ANIM', anim), wchunk('ANMF', frame)]));
  write(v.postsDir, 'p.md', post({}, '![[a.webp|A]]'));
  const r = await syncPosts(v);
  assert.deepEqual(r.published, ['p']);
  const bytes = readFileSync(join(v.publicDir, 'p', 'p-1.webp'));
  for (const t of ['XYZW', 'ANMF-NESTED']) assert.equal(bytes.indexOf(t), -1, t);
  assert.deepEqual(bytes, riff([wchunk('VP8X', vp8x), wchunk('ANIM', anim), wchunk('ANMF', Buffer.concat([header, VP8L]))]));
});

test('GIF: plain-text extensions are dropped; the NETSCAPE loop keeps only its 3-byte loop sub-block', async () => {
  const v = vault();
  const sub = (s) => Buffer.concat([Buffer.from([s.length]), Buffer.from(s, 'latin1')]);
  const loop = Buffer.concat([Buffer.from([0x21, 0xff]), sub('NETSCAPE2.0'), Buffer.from([3, 1, 0, 0])]);
  const netscape = Buffer.concat([loop, sub('EXTRA-NETSCAPE-DATA'), Buffer.from([0])]);
  const text = Buffer.concat([Buffer.from([0x21, 0x01, 12]), Buffer.alloc(12), sub(`GIF-PLAINTEXT-${GPS_TAG}`), Buffer.from([0])]);
  write(v.attachDir, 'g.gif', Buffer.concat([GIF.subarray(0, 19), netscape, text, GIF.subarray(19)]));
  write(v.postsDir, 'p.md', post({}, '![[g.gif|G]]'));
  const r = await syncPosts(v);
  assert.deepEqual(r.published, ['p']);
  const file = join(v.publicDir, 'p', 'p-1.gif');
  const bytes = readFileSync(file);
  for (const t of ['EXTRA-NETSCAPE', 'GIF-PLAINTEXT']) assert.equal(bytes.indexOf(t), -1, t);
  assert.deepEqual(bytes, Buffer.concat([GIF.subarray(0, 19), loop, Buffer.from([0]), GIF.subarray(19)]));
  decodes(file, 1, 1);
});

test('an image in a table cell, with its | escaped as \\|, is published with its alt text', async () => {
  const v = vault();
  write(v.attachDir, 'f.png', PNG);
  write(v.postsDir, 'p.md', post({}, '| Figure | Note |\n| --- | --- |\n| ![[f.png\\|An image\\|200]] | x |'));
  const r = await syncPosts(v);
  assert.deepEqual(r.skipped, []);
  assert.deepEqual(r.warnings, []);
  const html = rendered(out(v, 'p'));
  assert.match(html, /<td>\s*<img src="\/posts\/p\/p-1\.png" alt="An image" width="4" height="2"[^>]*>\s*<\/td>/);
  assert.equal(unsafeHtml(html), null);
});

test('an image in a quote inside a list item, with text below, is published as an image', async () => {
  const v = vault();
  write(v.attachDir, 'f.png', PNG);
  write(v.postsDir, 'p.md', post({}, '- > ![[f.png|An image]]\n  > Text in a quote in a list.\n- Second item'));
  const r = await syncPosts(v);
  assert.deepEqual(r.skipped, []);
  const html = rendered(out(v, 'p'));
  assert.match(html, /<ul>\s*<li>\s*<blockquote>[\s\S]*<img [^>]*alt="An image"[^>]*>[\s\S]*<p>Text in a quote in a list\.<\/p>\s*<\/blockquote>\s*<\/li>\s*<li>Second item<\/li>/);
  assert.equal(unsafeHtml(html), null);
});

test('searchTitle reaches the site; an empty or long one skips the post', async () => {
  const v = vault();
  write(v.postsDir, 'a.md', post({ searchTitle: 'Five faces, read here' }));
  write(v.postsDir, 'b.md', post());
  write(v.postsDir, 'c.md', post({ searchTitle: 'x'.repeat(71) }));
  write(v.postsDir, 'd.md', post({ searchTitle: '' }));
  const r = await syncPosts(v);
  assert.deepEqual(r.published.sort(), ['a', 'b']);
  assert.match(out(v, 'a'), /^searchTitle: Five faces, read here$/m);
  assert.doesNotMatch(out(v, 'b'), /^searchTitle/m);
  for (const f of ['c.md', 'd.md']) {
    assert.match(reasonFor(r, f), /searchTitle/);
    assert.match(postHint(r.skipped.find((s) => s.file === f)), /searchTitle/);
  }
});

test('a share image drawn after the sync is kept, and goes with its post', async () => {
  const v = vault();
  write(v.postsDir, 'p.md', post());
  await syncPosts(v);
  mkdirSync(join(v.publicDir, 'p'));
  write(join(v.publicDir, 'p'), 'share-0a1b2c3d.jpg', 'x');
  write(join(v.publicDir, 'p'), 'share-other.jpg', 'x');
  await syncPosts(v);
  assert.deepEqual(readdirSync(join(v.publicDir, 'p')), ['share-0a1b2c3d.jpg']);
  write(v.postsDir, 'p.md', post({ draft: true }));
  await syncPosts(v);
  assert.ok(!existsSync(join(v.publicDir, 'p')));
});
