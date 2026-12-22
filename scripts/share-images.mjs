#!/usr/bin/env node
/*
  npm run share-images: the image a link preview shows for each post,
  public/posts/<slug>/share-<hash>.jpg (1200x630), in the manner of
  og-image.mjs: the deep-blue ground, the series and part, the title, the
  author with the portrait. npm run refresh (and so npm run publish) runs it
  after the posts are synced; scripts/sync-posts.mjs keeps the file and takes
  it down with its post.

  The hash is of everything the image is drawn from, so an image is drawn only
  when it is missing or out of date (a redraw would not be byte for byte the
  same), and a changed title gets a new address, which sites that cache
  previews by address then fetch. Without an image a post shows the site's.
*/
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse } from 'yaml';
import { inSeries } from '../src/lib/series.ts';
import { imageMetadata, stripJpeg } from './image-meta.mjs';
import { imageInfo, SHARE_IMAGE } from './sync-posts.mjs';

const SITE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const dataUrl = (file, type) => `data:${type};base64,${readFileSync(file).toString('base64')}`;

/** The page an image is a picture of. `font` and `portrait` are data URLs (portrait may be null). */
export function shareHtml({ title, summary, lang }, { font, portrait }) {
  const { series, part } = inSeries(summary);
  const size = title.length <= 45 ? 76 : title.length <= 70 ? 64 : 54;
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><style>
@font-face { font-family: "Open Sans"; src: url("${font}") format("woff2-variations"); font-weight: 300 800; }
* { margin: 0; box-sizing: border-box; }
body { width: 1200px; height: 630px; overflow: hidden; color: #fff; padding: 64px 72px 56px;
  background: linear-gradient(135deg, #1f528f 0%, #1c4980 45%, #143a66 100%);
  display: flex; flex-direction: column; justify-content: space-between; }
.kicker { font: 600 21px/1.3 "Open Sans", sans-serif; letter-spacing: 0.12em; text-transform: uppercase; color: #d3e1f0; }
.title { font: 400 ${size}px/1.12 Georgia, serif; letter-spacing: -0.015em; margin-top: 26px; text-wrap: balance; }
.by { display: flex; align-items: center; gap: 24px; }
.by img { display: block; width: 104px; height: 104px; object-fit: cover; object-position: 50% 15%; border: 5px solid #dce6f4; }
.name { font: 400 32px/1.2 Georgia, serif; }
.url { font: 600 18px/1 "Open Sans", sans-serif; letter-spacing: 0.1em; color: #bfe3fb; margin-top: 12px; }
</style></head><body>
<div><p class="kicker">${esc(series ? `${series} · Part ${part}` : 'Writing')}</p><p class="title">${esc(title)}</p></div>
<div class="by">${portrait ? `<img src="${portrait}" alt="">` : ''}<div><p class="name">Sinmyung Park, PhD</p><p class="url">SINMYUNGPARK.COM</p></div></div>
</body></html>`;
}

export const shareName = (html) => `share-${createHash('sha256').update(html).digest('hex').slice(0, 8)}.jpg`;

/** The fixed parts of every image, from the site's own files. */
export function shareAssets(siteDir) {
  const portrait = join(siteDir, 'public/portrait.jpg');
  return {
    font: dataUrl(join(siteDir, 'public/fonts/open-sans-latin-wght-normal.woff2'), 'font/woff2'),
    portrait: existsSync(portrait) ? dataUrl(portrait, 'image/jpeg') : null,
  };
}

/**
  What a synced post's image is drawn from and the name it must have:
  scripts/check-repo.mjs accepts only that name, on a published post.
*/
export function expectedShare(md, assets) {
  const html = shareHtml(parse(/^---\n([\s\S]*?)\n---\n/.exec(md)[1]), assets);
  return { html, name: shareName(html) };
}

/** What is wrong with a share image's bytes: not a 1200x630 JPEG, or metadata in it. '' when nothing is. */
export function shareProblem(bytes) {
  const info = imageInfo(bytes);
  if (info?.ext !== 'jpg' || info.width !== 1200 || info.height !== 630) return 'not a 1200x630 JPEG';
  const meta = imageMetadata(bytes);
  return meta.length ? `carries metadata (${meta.join(', ')})` : '';
}

/** Draws pages set from strings with the cached Chromium the checks use: in sRGB, so the colour profile Chromium writes into the file can go. */
async function chromiumDraw(jobs) {
  const { chromium } = await import('playwright-core');
  const { findChromiumInfo } = await import('./check-python.mjs');
  const exe = findChromiumInfo().path;
  if (!exe) throw new Error('no Chromium in the Playwright cache (npx playwright-core install chromium)');
  const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--force-color-profile=srgb'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
    for (const { html, path } of jobs) {
      await page.setContent(html, { waitUntil: 'load' });
      await page.evaluate(() => document.fonts.ready);
      writeFileSync(path, stripJpeg(await page.screenshot({ type: 'jpeg', quality: 82 })));
    }
  } finally {
    await browser.close();
  }
}

/** Draws what is missing and removes what is out of date. Returns the slugs drawn. */
export async function shareImages({ siteDir = SITE, draw = chromiumDraw } = {}) {
  const postsDir = join(siteDir, 'src/content/posts');
  if (!existsSync(postsDir)) return [];
  const assets = shareAssets(siteDir);
  const jobs = [];
  for (const name of readdirSync(postsDir).filter((n) => n.endsWith('.md')).sort()) {
    const slug = name.slice(0, -3);
    const { html, name: file } = expectedShare(readFileSync(join(postsDir, name), 'utf8'), assets);
    const dir = join(siteDir, 'public/posts', slug);
    if (!existsSync(join(dir, file))) jobs.push({ slug, dir, html, name: file });
  }
  if (!jobs.length) return [];
  for (const j of jobs) {
    mkdirSync(j.dir, { recursive: true });
    j.path = join(j.dir, `.${j.name}`);
  }
  try {
    await draw(jobs);
    for (const j of jobs) {
      for (const old of readdirSync(j.dir).filter((n) => SHARE_IMAGE.test(n))) rmSync(join(j.dir, old));
      renameSync(j.path, join(j.dir, j.name));
    }
  } finally {
    for (const j of jobs) rmSync(j.path, { force: true });
  }
  return jobs.map((j) => j.slug);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  shareImages()
    .then((slugs) => console.log(slugs.length ? `share-images: drew ${slugs.join(', ')}` : 'share-images: all up to date'))
    .catch((e) => {
      console.error(`share-images: ${e.message}`);
      process.exitCode = 1;
    });
}
