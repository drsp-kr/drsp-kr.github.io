// Run with `npm test`. The accessibility pass (scripts/check-a11y.mjs) against fixture
// pages in a real Chromium: each rule catches its planted problem, and a clean page passes.
// Skipped, with the reason shown, when no Chromium is in the Playwright cache.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { checkA11y, contrast, pixelContrast } from './check-a11y.mjs';
import { findChromium, findChromiumInfo } from './check-python.mjs';

const exe = findChromium();
const skip = !exe && 'no Chromium in the Playwright cache';
const QUICK = { widths: [1280], layoutWidths: [], themes: ['light'], motions: ['reduce'], concurrency: 2 };
const CSS = `:root{--paper:#fff;--ink:#111}:root[data-theme="dark"]{--paper:#222;--ink:#eee}
body{background:var(--paper);color:var(--ink);font:16px/1.5 sans-serif;margin:0;padding:24px}
:focus-visible{outline:2px solid var(--ink);outline-offset:2px}
a{color:var(--ink)}`;
const page = (body, css = '') =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>T</title><style>${CSS}${css}</style></head><body><main><h1>Title</h1>${body}</main></body></html>`;

function dist(files) {
  const dir = mkdtempSync(join(tmpdir(), 'check-a11y-'));
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), content);
  }
  return dir;
}
const rules = (r) => [...new Set(r.errors.map((e) => e.rule))].sort();

test('contrast ratio arithmetic', () => {
  assert.equal(contrast([0, 0, 0], [255, 255, 255]).toFixed(2), '21.00');
  assert.equal(contrast([17, 17, 17], [255, 255, 255]).toFixed(2), '18.88');
});

test('no Chromium: a clear error telling how to install one', async () => {
  assert.equal(findChromium({ CHROMIUM_PATH: '/nonexistent/chrome' }), null);
  const r = await checkA11y(dist({ 'index.html': page('<p>x</p>') }), { chromium: null });
  assert.deepEqual(rules(r), ['no-chromium']);
  assert.match(r.errors[0].label, /playwright-core install chromium/);
});

test('a clean page passes axe and the keyboard pass', { skip }, async () => {
  const r = await checkA11y(dist({ 'index.html': page('<p>Text <a href="/">home</a> <button type="button">Go</button></p>') }), { ...QUICK, themes: ['light', 'dark'] });
  assert.deepEqual(r.errors, []);
  assert.equal(r.runs, 2);
  assert.equal(r.focusables, 4, 'two focusable elements, Tabbed through in each theme');
});

test('axe: a contrast violation is listed with page, theme, width and target', { skip }, async () => {
  const r = await checkA11y(dist({ 'index.html': page('<p class="faint">faint text</p>', '.faint{color:#aaa}') }), QUICK);
  assert.deepEqual(rules(r), ['axe:color-contrast']);
  assert.match(r.errors[0].file, /^\/ \(light, 1280px, reduced motion\)$/);
  assert.match(r.errors[0].excerpt, /^target p: .*contrast of 2\.32/);
});

test('axe runs in the dark theme too (data-theme on <html>)', { skip }, async () => {
  const css = ':root[data-theme="dark"] .x{color:#333}';
  const light = await checkA11y(dist({ 'index.html': page('<p class="x">text</p>', css) }), QUICK);
  assert.deepEqual(light.errors, []);
  const dark = await checkA11y(dist({ 'index.html': page('<p class="x">text</p>', css) }), { ...QUICK, themes: ['dark'] });
  assert.deepEqual(rules(dark), ['axe:color-contrast']);
});

test('contrast axe cannot decide (a gradient ground) is decided from the pixels', { skip }, async () => {
  const css = '.g{color:#bbb;background-image:linear-gradient(#fff,#fff)}.ok{color:#111;background-image:linear-gradient(#fff,#fff)}';
  const r = await checkA11y(dist({ 'index.html': page('<p><span class="g">low contrast on a gradient</span></p><p><span class="ok">fine on a gradient</span></p>', css) }), QUICK);
  assert.deepEqual(rules(r), ['axe:color-contrast']);
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0].label, /pixels/);
});

test('keyboard: no focus indicator, and a control covered by a fixed bar, are errors', { skip }, async () => {
  const body = '<header class="bar">bar</header><a class="under" href="/">covered</a><p><button type="button" class="plain">No ring</button> <a href="/">fine</a></p>';
  const css = '.plain:focus-visible{outline:none}.bar{position:fixed;top:0;left:0;right:0;height:120px;background:#111;color:#fff;z-index:5}.under{position:absolute;top:40px;left:24px}main{padding-top:140px}';
  const r = await checkA11y(dist({ 'index.html': page(body, css) }), QUICK);
  const labels = r.errors.filter((e) => e.rule === 'keyboard').map((e) => e.label);
  assert.ok(labels.some((l) => /"No ring": no visible focus indicator/.test(l)), labels.join('\n'));
  assert.ok(labels.some((l) => /"covered": focused but fully covered/.test(l)));
});

test('keyboard: an element that Tab never reaches is an error', { skip }, async () => {
  const body = '<p><a href="/">one</a> <span tabindex="0" id="t">two</span></p><script>document.getElementById("t").addEventListener("keydown",e=>{});document.querySelector("a").addEventListener("keydown",e=>{if(e.key==="Tab"){e.preventDefault();}})</script>';
  const r = await checkA11y(dist({ 'index.html': page(body) }), QUICK);
  assert.ok(r.errors.some((e) => e.rule === 'keyboard' && /"two": never reached/.test(e.label)), JSON.stringify(r.errors));
});

test('a request to another origin while the page runs is an error', { skip }, async () => {
  const r = await checkA11y(dist({ 'index.html': page('<p>x</p><script>new Image().src = "https://example.org/pixel.png";</script>') }), QUICK);
  assert.deepEqual(rules(r), ['runtime-external-request']);
  assert.match(r.errors[0].label, /https:\/\/example\.org\/…/);
  // the axe run and the keyboard run both saw it: one error naming both runs
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0].file, /^\/ \(2 runs: /);
});

test('fonts fetched by a page over 220KB are an error', { skip }, async () => {
  const css = '@font-face{font-family:Big;src:url(/big.woff2) format("woff2")}p{font-family:Big,sans-serif}';
  const r = await checkA11y(dist({ 'index.html': page('<p>text</p>', css), 'big.woff2': Buffer.alloc(230 * 1024, 7) }), QUICK);
  assert.deepEqual(rules(r), ['font-weight']);
});

test('findChromium prefers the revision the pinned playwright-core expects, else the newest with a note', () => {
  const root = mkdtempSync(join(tmpdir(), 'pw-cache-'));
  const exe = (rev) => {
    const p = join(root, `chromium-${rev}`, 'chrome-linux', 'chrome');
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, '');
    return p;
  };
  const a = exe(1100);
  const b = exe(1300);
  const env = { PLAYWRIGHT_BROWSERS_PATH: root, HOME: root };
  assert.deepEqual(findChromiumInfo(env, 1100), { path: a, note: '' });
  const other = findChromiumInfo(env, 1200);
  assert.equal(other.path, b);
  assert.match(other.note, /revision 1200 expected by playwright-core is not cached; using revision 1300/);
});

test('pixel contrast blends the text alpha and ancestor opacity, and takes the worst ground', { skip }, async () => {
  const css = '.g{background-image:linear-gradient(#fff,#fff)}.a{color:rgba(17,17,17,.35)}.o{opacity:.4}.o span{color:#111}.two{color:#767676;background-image:linear-gradient(90deg,#fff 50%,#999 50%)}';
  const body = '<p><span class="g a">faint by alpha</span></p><div class="o"><p><span class="g">faint by opacity</span></p></div><p><span class="g two">split ground, worst half fails</span></p>';
  const r = await checkA11y(dist({ 'index.html': page(body, css) }), QUICK);
  const contrastErrors = r.errors.filter((e) => e.rule === 'axe:color-contrast');
  assert.equal(contrastErrors.length, 3, JSON.stringify(r.errors, null, 1));
});

test('text over a texture with no dominant ground goes to review, not to a pass', { skip }, async () => {
  const stripes = `repeating-linear-gradient(90deg,${Array.from({ length: 25 }, (_, i) => `rgb(${230 + i},${230 + i},${230 + i}) ${i}px ${i + 1}px`).join(',')})`;
  const css = `.t{color:#111;background-image:${stripes}}`;
  const r = await checkA11y(dist({ 'index.html': page('<p><span class="t">text on many greys at once</span></p>', css) }), QUICK);
  assert.deepEqual(r.errors, []);
  assert.ok(r.warnings.some((w) => w.rule === 'contrast-review'), JSON.stringify(r.warnings));
});

test('keyboard: a focus ring that does not stand out from the ground beside it is an error', { skip }, async () => {
  const css = '.same:focus-visible{outline:2px solid #fefefe;outline-offset:2px}';
  const r = await checkA11y(dist({ 'index.html': page('<p><a class="same" href="/">pale ring</a> <a href="/">fine</a></p>', css) }), QUICK);
  const labels = r.errors.filter((e) => e.rule === 'keyboard').map((e) => e.label);
  assert.equal(labels.length, 1, labels.join('\n'));
  assert.match(labels[0], /"pale ring": focus ring .* under 3:1/);
});

/* ---------- themes found from the built CSS, the focus ring in every theme, print ---------- */

const DARK_ONLY = ':root{color-scheme:dark}body{background:#111;color:#eee;font:16px/1.5 sans-serif;margin:0;padding:24px}:focus-visible{outline:2px solid #eee;outline-offset:2px}a{color:#eee}';
const darkPage = (body, css = '') => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>T</title><link rel="stylesheet" href="/s.css"></head><body><main><h1>Title</h1>${body}</main></body></html>`;
const ONE = { widths: [1280], motions: ['reduce'], concurrency: 2 };

test('themes come from the built CSS: [data-theme selectors give the light and dark runs, none gives one run', { skip }, async () => {
  const two = await checkA11y(dist({ 'index.html': page('<p>x</p>') }), ONE);
  assert.deepEqual(two.themes, ['light', 'dark']);
  assert.equal(two.runs, 2);
  const one = await checkA11y(dist({ 'index.html': darkPage('<p>x <a href="/">home</a></p>'), 's.css': DARK_ONLY }), ONE);
  assert.deepEqual(one.themes, ['site']);
  assert.equal(one.runs, 1);
  assert.equal(one.keyboardRuns, 1);
  assert.deepEqual(one.errors, []);
});

test('keyboard: the focus ring is checked in every theme (a ring that fails in the dark theme only)', { skip }, async () => {
  const css = ':root[data-theme="dark"] .r:focus-visible{outline-color:#222}';
  const r = await checkA11y(dist({ 'index.html': page('<p><a class="r" href="/">ring</a></p>', css) }), ONE);
  const labels = r.errors.filter((e) => e.rule === 'keyboard');
  assert.equal(labels.length, 1, JSON.stringify(r.errors));
  assert.match(labels[0].file, /dark/);
  assert.match(labels[0].label, /"ring": focus ring .* under 3:1/);
});

test('keyboard: the ring is measured against the worst ground beside it, not the most common one', { skip }, async () => {
  const css = '.split{display:inline-block;padding:12px;background:linear-gradient(90deg,#fff 30%,#111 30%)}.split a{color:#888}.split a:focus-visible{outline:2px solid #fff;outline-offset:4px}';
  const r = await checkA11y(dist({ 'index.html': page('<p class="split"><a href="/">half and half ground</a></p>', css) }), { ...QUICK, themes: ['light'] });
  assert.ok(r.errors.some((e) => e.rule === 'keyboard' && /focus ring .* under 3:1/.test(e.label)), JSON.stringify(r.errors));
});

test('keyboard: a ring that cannot be measured goes to review, never to a pass', { skip }, async () => {
  const r = await checkA11y(dist({ 'index.html': page('<p><a href="/">x</a></p>') }), { ...QUICK, ringContrast: async () => { throw new Error('probe failed'); } });
  assert.deepEqual(r.errors, []);
  assert.ok(r.warnings.some((w) => w.rule === 'focus-ring-review'), JSON.stringify(r.warnings));
});

test('print: when the site has print styles, home and /cv/ are checked for text contrast under @media print', { skip }, async () => {
  const css = `${DARK_ONLY}@media print{body{background:#fff;color:#ccc}a{color:#ccc}}`;
  const files = { 'index.html': darkPage('<p>printed text</p>'), 'cv/index.html': darkPage('<p>cv text</p>'), 'other/index.html': darkPage('<p>x</p>'), 's.css': css };
  const r = await checkA11y(dist(files), ONE);
  assert.equal(r.printRuns, 2);
  const printed = r.errors.filter((e) => e.rule === 'axe:color-contrast');
  assert.ok(printed.length >= 1 && printed.every((e) => /print/.test(e.file)), JSON.stringify(r.errors));
  const fine = await checkA11y(dist({ ...files, 's.css': `${DARK_ONLY}@media print{body{background:#fff;color:#111}a{color:#111}}` }), ONE);
  assert.deepEqual(fine.errors, []);
  const none = await checkA11y(dist({ ...files, 's.css': DARK_ONLY }), ONE);
  assert.equal(none.printRuns, 0);
});

test('keyboard: a focus indicator the ring check cannot measure (a shadow only, a thin outline) goes to review', { skip }, async () => {
  const css = '.s:focus-visible{outline:none;box-shadow:0 0 0 3px #888}';
  const r = await checkA11y(dist({ 'index.html': page('<p><a class="s" href="/">shadow ring</a></p>', css) }), QUICK);
  assert.deepEqual(r.errors, []);
  assert.ok(r.warnings.some((w) => w.rule === 'focus-ring-review' && /shadow ring/.test(w.label)), JSON.stringify(r.warnings));
});

test('pixels under a scroll-linked animation are read where the text is, not where it would be without it', { skip }, async () => {
  /* a white block right above light text on black, all moving up as the page scrolls. The element far down is
     measured first, so the text's own position is still moving when it is scrolled to. */
  const css = `body{background:#111;color:#eee;padding:0}main{height:4000px}h1{margin:0}
.hero{margin-top:700px;animation:up linear both;animation-timeline:scroll()}@keyframes up{to{transform:translateY(-40px)}}
.block{height:60px;background:#fff}.t{margin:0;height:30px;background-image:linear-gradient(transparent,transparent)}
.far{position:absolute;top:3600px}`;
  const body = (colour) => `<p class="t far">far down</p><div class="hero"><div class="block"></div><p class="t" style="color:${colour}">light text on black</p></div>`;
  const opts = { ...QUICK, motions: ['no-preference'] };
  const ok = await checkA11y(dist({ 'index.html': page(body('#eee'), css) }), opts);
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.pixelChecked, 2, 'both were decided from the pixels');
  const low = await checkA11y(dist({ 'index.html': page(body('#444'), css) }), opts);
  assert.deepEqual(rules(low), ['axe:color-contrast'], 'text that is too dark there is still caught');
});

test('text with a colour transition is out of the picture its ground is read from', { skip }, async () => {
  const css = '.g{color:#111;font-size:40px;font-weight:900;line-height:1;transition:color 2s;background-image:linear-gradient(#fff,#fff)}';
  const r = await checkA11y(dist({ 'index.html': page('<p><span class="g">MMMMMMMM</span></p>', css) }), { ...QUICK, motions: ['no-preference'] });
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.warnings, []);
});

test('measuring one text leaves the next at its full colour, whatever its transition', { skip }, async () => {
  const css = '.g{background-image:linear-gradient(#fff,#fff)}.g,.g b{color:#111;transition:color 3s}.g b{background-image:linear-gradient(#fff,#fff)}';
  const r = await checkA11y(dist({ 'index.html': page('<p><span class="g">outer text <b>inner text</b></span></p>', css) }), { ...QUICK, motions: ['no-preference'] });
  assert.equal(r.pixelChecked, 2);
  assert.deepEqual(r.errors, []);
});

test('two elements under one selector are both measured, each in its turn', { skip }, async () => {
  /* on /writing/subscribe/ axe names the last link by the end of its address, which the first link shares */
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({ executablePath: exe, headless: true });
  try {
    const p = await browser.newPage();
    await p.setContent(page('<p><a href="https://reader.example/feed.xml">First</a> <a href="/feed.xml" style="color:#bbb">Second</a></p>'));
    const ratios = [await pixelContrast(p, 'a[href$="feed.xml"]'), await pixelContrast(p, 'a[href$="feed.xml"]')].map((r) => r.ratio >= r.need);
    assert.deepEqual(ratios, [true, false]);
  } finally {
    await browser.close();
  }
});

test('layout: a page wider than the window and text over a bar link are errors, a page that fits is not', { skip }, async () => {
  const bar = (gap) => `<style>header{position:relative;height:60px}header p{position:absolute;left:0;top:20px;margin:0;white-space:nowrap}header a{position:absolute;left:${gap}px;top:0;height:60px}</style><header><p>A descriptor</p><a href="/">Home</a></header>`;
  const opts = { ...QUICK, widths: [], layoutWidths: [320, 768] };
  const bad = await checkA11y(dist({ 'index.html': page(`${bar(20)}<p style="width:500px">wide</p>`) }), opts);
  assert.deepEqual(bad.errors.map((e) => e.rule), ['layout', 'layout'], JSON.stringify(bad.errors));
  assert.ok(bad.errors.some((e) => /wider than the window/.test(e.label) && /320px/.test(e.file)));
  assert.ok(bad.errors.some((e) => /"A descriptor" runs over "Home"/.test(e.label)));
  const good = await checkA11y(dist({ 'index.html': page(`${bar(200)}<p>fits</p>`) }), opts);
  assert.deepEqual(good.errors, []);
  assert.equal(good.layoutRuns, 2);
});
