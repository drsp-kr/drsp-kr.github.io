#!/usr/bin/env node
/*
  npm run og:image: draws public/og-image.jpg (1200x630, JPEG quality 82: a photo and a gradient, about a third of the PNG's size), the image link
  previews show, from the home hero's own parts: the deep-blue ground, the
  kicker (current role and organisation, from cv.json), the name, the claim
  (src/data/home.ts homeClaim), the descriptor and the portrait in its mat
  with the organisation under it (as on the home page). Rendered with the cached
  Chromium the checks use; Georgia is a system font, Open Sans comes from
  public/fonts. Re-run it after changing any of those, then commit the PNG.
*/
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { findChromiumInfo } from './check-python.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');

const claim = /homeClaim\s*=\s*'([^']+)'/.exec(read('src/data/home.ts'))?.[1];
if (!claim) throw new Error('og-image: no homeClaim in src/data/home.ts');
const cv = JSON.parse(read('src/data/cv.json'));
const job = cv.experience?.[0];
if (!job) throw new Error('og-image: no current role in cv.json');
const role = job.title.replace(/\s*\(.*\)$/, '');
const orgShort = /\(([^)]+)\)/.exec(job.org)?.[1] ?? job.org;
const descriptor = /homeDescriptor\s*=\s*'([^']+)'/.exec(read('src/data/home.ts'))?.[1];
if (!descriptor) throw new Error('og-image: no homeDescriptor in src/data/home.ts');
const portrait = join(root, 'public/portrait.jpg');
const hasPortrait = existsSync(portrait);
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

/* inlined as data URLs: a page set from a string cannot load file: URLs */
const dataUrl = (file, type) => `data:${type};base64,${readFileSync(file).toString('base64')}`;
const font = dataUrl(join(root, 'public/fonts/open-sans-latin-wght-normal.woff2'), 'font/woff2');
const html = `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face { font-family: "Open Sans"; src: url("${font}") format("woff2-variations"); font-weight: 300 800; }
* { margin: 0; box-sizing: border-box; }
body { width: 1200px; height: 630px; overflow: hidden; color: #fff;
  background: linear-gradient(135deg, #1f528f 0%, #1c4980 45%, #143a66 100%);
  display: grid; grid-template-columns: ${hasPortrait ? '1fr 360px' : '1fr'}; gap: 56px; padding: 64px 72px; align-items: center; }
.kicker { font: 600 15px/1 "Open Sans", sans-serif; letter-spacing: 0.14em; text-transform: uppercase; color: #d3e1f0; }
.name { font: 400 30px/1.2 Georgia, serif; margin-top: 22px; }
.claim { font: 400 96px/0.98 Georgia, serif; letter-spacing: -0.02em; margin-top: 10px; }
.desc { font: 400 24px/1.45 Georgia, serif; color: #e4ebf8; margin-top: 30px; max-width: 600px; }
.url { font: 600 15px/1 "Open Sans", sans-serif; letter-spacing: 0.12em; color: #bfe3fb; margin-top: 34px; }
.mat { background: #dce6f4; padding: 14px 14px 0; box-shadow: 0 18px 40px rgba(0,0,0,.28); }
.mat img { display: block; width: 100%; height: 400px; object-fit: cover; }
.cap { display: flex; justify-content: space-between; font: 700 12px/1 "Open Sans", sans-serif; letter-spacing: 0.12em; text-transform: uppercase; color: #1c3a5e; padding: 14px 2px; }
</style></head><body>
<div>
  <p class="kicker">${esc(role)} · ${esc(orgShort)}</p>
  <p class="name">Sinmyung Park, PhD</p>
  <p class="claim">${esc(claim)}</p>
  <p class="desc">${esc(descriptor)}</p>
  <p class="url">SINMYUNGPARK.COM</p>
</div>
${hasPortrait ? `<div class="mat"><img src="${dataUrl(portrait, 'image/jpeg')}" alt=""><div class="cap"><span>${esc(orgShort)}</span></div></div>` : ''}
</body></html>`;

const exe = findChromiumInfo().path;
if (!exe) throw new Error('og-image: no Chromium in the Playwright cache (npx playwright-core install chromium)');
const browser = await chromium.launch({ executablePath: exe, headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
  await page.setContent(html, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(root, 'public/og-image.jpg'), type: 'jpeg', quality: 82 });
  console.log('og-image: wrote public/og-image.jpg (1200x630)' + (hasPortrait ? ' with the portrait' : ''));
} finally {
  await browser.close();
}
