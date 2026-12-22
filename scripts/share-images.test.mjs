// Run with `npm test` (node:test). The browser is replaced by a stub that writes a file per page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { shareHtml, shareImages } from './share-images.mjs';
import { SHARE_IMAGE } from './sync-posts.mjs';

function site() {
  const siteDir = mkdtempSync(join(tmpdir(), 'share-'));
  for (const d of ['src/content/posts', 'public/posts', 'public/fonts']) mkdirSync(join(siteDir, d), { recursive: true });
  writeFileSync(join(siteDir, 'public/fonts/open-sans-latin-wght-normal.woff2'), 'font');
  const post = (slug, title) => writeFileSync(join(siteDir, 'src/content/posts', `${slug}.md`), `---\ntitle: "${title}"\nlang: en\nsummary: "S, part 2. About."\n---\n\nBody\n`);
  const drawn = [];
  const draw = async (jobs) => jobs.forEach((j) => (drawn.push(j.slug), writeFileSync(j.path, j.html)));
  return { siteDir, post, drawn, run: (d = draw) => shareImages({ siteDir, draw: d }), files: (slug) => readdirSync(join(siteDir, 'public/posts', slug)) };
}

test('an image is drawn once, and again under a new name when the title changes', async () => {
  const s = site();
  s.post('a', 'One');
  assert.deepEqual(await s.run(), ['a']);
  const [first] = s.files('a');
  assert.match(first, SHARE_IMAGE);
  assert.deepEqual(await s.run(), []);
  s.post('a', 'Two');
  assert.deepEqual(await s.run(), ['a']);
  assert.equal(s.files('a').length, 1);
  assert.notEqual(s.files('a')[0], first);
});

test('a failed drawing keeps the old image and leaves nothing half made', async () => {
  const s = site();
  s.post('a', 'One');
  await s.run();
  const before = s.files('a');
  s.post('a', 'Two');
  await assert.rejects(s.run(async ([j]) => { writeFileSync(j.path, 'half'); throw new Error('no browser'); }), /no browser/);
  assert.deepEqual(s.files('a'), before);
});

test('the page names the series and part, and escapes the title', () => {
  const html = shareHtml({ title: 'A <b> & c', summary: 'S, part 2. x', lang: 'en' }, { font: 'f', portrait: null });
  assert.match(html, /S · Part 2/);
  assert.match(html, /A &lt;b> &amp; c/);
  assert.doesNotMatch(html, /<img/);
  assert.match(shareHtml({ title: 'T', summary: 'Plain.', lang: 'en' }, { font: 'f', portrait: null }), /class="kicker">Writing</);
});
