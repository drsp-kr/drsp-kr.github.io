/*
  The accessibility pass of the pre-publish check (scripts/check.mjs; alone:
  `npm run check:a11y`). Tested in check-a11y.test.mjs.

  checkA11y(distDir, opts) -> {errors, warnings, runs, exceptions, fonts}
    Serves dist/ on 127.0.0.1 and opens every page in Chromium (playwright-core,
    the browser found in the Playwright cache, see findChromium()):
      - the themes come from the built CSS (siteThemes): when it has
        [data-theme selectors or a prefers-color-scheme query, the light and
        dark themes (data-theme set on <html> before the analysis); otherwise
        the site's one theme ("site");
      - axe-core at WCAG 2.1 A and AA, in each theme, at 1280, 768 and 375px wide,
        with JavaScript on, once with normal motion and once with reduced motion;
        each violation is listed with page, theme, width, motion, rule and target;
      - keyboard, in each theme at each width: Tab through the page; every
        focusable element must become document.activeElement, be inside the
        viewport, show a focus indicator (outline or box-shadow, 2px or more;
        an outline 3:1 against the worst ground colour beside it, a ring that
        cannot be measured goes to review) and not be fully covered by the
        sticky bar; a theme button, when there is one, must work from the keyboard;
      - layout, at every width of LAYOUT_WIDTHS (phones, tablets, laptops): no
        page is wider than the window, and in the top bar no text runs over a
        link or button it does not belong to;
      - print: when the built CSS has print styles (@media print), home and
        /cv/ are checked for text contrast (axe color-contrast, and the pixel
        check where axe cannot decide) with print media emulated;
      - any request to another origin while the page runs is an error, and the
        fonts a page fetches must total 220KB or less.
    No axe rule is turned off. EXCEPTIONS lists the one-selector exceptions
    for genuine false positives, each with its reason (none at present).
*/
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize, relative, sep } from 'node:path';
import { inflateSync } from 'node:zlib';
import { findChromiumInfo } from './check-python.mjs';
import { walkFiles } from './check-dist.mjs';

const require = createRequire(import.meta.url);
export const FONT_LIMIT = 220 * 1024;
const AREA = 'Accessibility';
const KEYS = 'Keyboard';
/** Widths of the layout pass: both sides of the breakpoints, and upright tablets. */
export const LAYOUT_WIDTHS = [320, 375, 600, 730, 768, 820, 910, 1024, 1280];

/** One-selector exceptions for genuine axe false positives: {rule, selector, reason}. */
export const EXCEPTIONS = [];

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.woff2': 'font/woff2', '.woff': 'font/woff', '.pdf': 'application/pdf', '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml',
};

/** A static server for dist/ on 127.0.0.1 (GitHub Pages rules: /a/ is a/index.html). */
export function serve(distDir) {
  const root = normalize(distDir);
  const server = createServer((req, res) => {
    let p;
    try {
      p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    } catch {
      res.writeHead(400).end();
      return;
    }
    let file = normalize(join(root, p));
    if (!file.startsWith(root)) {
      res.writeHead(403).end();
      return;
    }
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    if (!existsSync(file)) {
      res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
      return;
    }
    res.writeHead(200, { 'content-type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream' });
    res.end(readFileSync(file));
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, origin: `http://127.0.0.1:${server.address().port}` })));
}

export function pagesOf(distDir) {
  return walkFiles(distDir)
    .filter((f) => f.endsWith('.html'))
    .map((f) => '/' + relative(distDir, f).split(sep).join('/').replace(/index\.html$/, ''));
}

async function settle(page) {
  await page.waitForLoadState('load');
  await page.evaluate(async () => {
    await document.fonts.ready;
    // scroll through so every scroll reveal runs, then back to the top
    const step = Math.max(200, Math.floor(innerHeight * 0.7));
    for (let y = 0; y < document.documentElement.scrollHeight; y += step) {
      scrollTo(0, y);
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 30)));
    }
    scrollTo(0, document.documentElement.scrollHeight);
    await new Promise((r) => setTimeout(r, 100));
    scrollTo(0, 0);
    // wait until nothing is still pending (the figure captions only start
    // fading in once the count-up, a script and not an animation, ends) and
    // no animation or transition is running; at most 4s
    const until = performance.now() + 4000;
    while (performance.now() < until) {
      const running = document.getAnimations().filter((a) => a.playState !== 'finished');
      if (!running.length && !document.querySelector('main .pending')) break;
      await Promise.race([
        Promise.all(running.map((a) => a.finished.catch(() => {}))),
        new Promise((r) => setTimeout(r, 100)),
      ]);
    }
    await new Promise((r) => setTimeout(r, 150));
  });
}

/** Decode an 8-bit, non-interlaced RGB or RGBA PNG (what Chromium's screenshots are): {width, height, px(x, y) -> [r, g, b]}. */
export function decodePng(buf) {
  let pos = 8;
  let width = 0;
  let height = 0;
  let type = 0;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const kind = buf.toString('latin1', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (kind === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      if (data[8] !== 8 || data[12] !== 0 || (data[9] !== 2 && data[9] !== 6)) throw new Error('unsupported PNG');
      type = data[9];
    } else if (kind === 'IDAT') idat.push(data);
    pos += 12 + len;
  }
  const bpp = type === 6 ? 4 : 3;
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * bpp;
  const out = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y += 1) {
    const f = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x += 1) {
      const a = x >= bpp ? out[y * stride + x - bpp] : 0;
      const b = y > 0 ? out[(y - 1) * stride + x] : 0;
      const c = x >= bpp && y > 0 ? out[(y - 1) * stride + x - bpp] : 0;
      let v = line[x];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[y * stride + x] = v & 255;
    }
  }
  return { width, height, px: (x, y) => [0, 1, 2].map((k) => out[y * stride + x * bpp + k]) };
}

const lum = ([r, g, b]) => {
  const ch = (v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
};
export const contrast = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

const blend = (fg, bg, alpha) => fg.map((v, i) => Math.round(alpha * v + (1 - alpha) * bg[i]));

/**
  Ground colours of a screenshot: [{rgb, share}] for every colour covering 5%
  or more, and the share they cover together. A colour found in at most two
  rows or two columns is a line (a drawn underline, a rule), not a ground.
*/
function grounds(png, inBand = () => true) {
  const counts = new Map();
  let total = 0;
  for (let y = 0; y < png.height; y += 1) {
    for (let x = 0; x < png.width; x += 1) {
      if (!inBand(x, y)) continue;
      const k = png.px(x, y).join(',');
      const c = counts.get(k) ?? { n: 0, rows: new Set(), cols: new Set() };
      c.n += 1;
      c.rows.add(y);
      c.cols.add(x);
      counts.set(k, c);
      total += 1;
    }
  }
  const list = [...counts.entries()]
    .map(([k, c]) => ({ rgb: k.split(',').map(Number), share: c.n / Math.max(total, 1), line: c.rows.size <= 2 || c.cols.size <= 2 }))
    .sort((p, q) => q.share - p.share);
  const big = list.filter((g) => g.share >= 0.05 && !g.line);
  const lines = list.filter((g) => g.line).reduce((n, g) => n + g.share, 0);
  return { big, covered: big.reduce((n, g) => n + g.share, 0) / Math.max(1 - lines, 0.01), top: list[0] };
}

/**
  axe leaves colour contrast undecided over gradients (the links' drawn
  underline, the buttons' fill) and pseudo-elements (title rules). Decide it
  from the pixels: the element's text is made transparent for one
  screenshot, which then shows the true ground; every ground colour covering
  5% or more of the box is measured against the text colour, its alpha and
  the opacity of the element and its ancestors blended in, and the worst
  counts. A box with no dominant ground (the 5% colours cover less than
  half of it) goes to review. Returns {ratio, need, ...}, {review} or null.
*/
export async function pixelContrast(page, selector) {
  const info = await page.evaluate(async (sel) => {
    // axe's selector can match more than one element: take the first not yet measured, so each has its turn
    const found = [...document.querySelectorAll(sel)];
    const el = found.find((e) => !e.hasAttribute('data-ground-done')) ?? found[0];
    if (!el) return null;
    el.setAttribute('data-ground-done', '');
    el.scrollIntoView({ block: 'center', behavior: 'instant' });
    // scroll-linked animations take the new position a frame later: measure only then
    for (let i = 0; i < 2; i += 1) await new Promise((r) => requestAnimationFrame(r));
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const m = cs.color.match(/[\d.]+/g).map(Number);
    let opacity = 1;
    for (let e = el; e; e = e.parentElement) opacity *= Number(getComputedStyle(e).opacity);
    const size = parseFloat(cs.fontSize);
    const bold = Number(cs.fontWeight) >= 700;
    el.setAttribute('data-ground-probe', '');
    const st = document.createElement('style');
    st.id = 'ground-probe-style';
    st.textContent = '[data-ground-probe],[data-ground-probe] *{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important;caret-color:transparent!important;transition:none!important}';
    document.head.append(st);
    // inside the borders: a border drawn in the text colour is the box's edge, not the ground under the text
    const [bl, bt, br, bb] = ['Left', 'Top', 'Right', 'Bottom'].map((k) => parseFloat(cs[`border${k}Width`]) || 0);
    return { x: r.left + bl, y: r.top + bt, w: r.width - bl - br, h: r.height - bt - bb, rgb: m.slice(0, 3), alpha: (m[3] ?? 1) * opacity, large: size >= 24 || (bold && size >= 18.66) };
  }, selector);
  const cleanup = () => page.evaluate(() => {
    // the colours come back with transitions still off, or the next text measured could be caught on its way back
    const st = document.getElementById('ground-probe-style');
    const el = document.querySelector('[data-ground-probe]');
    if (!st || !el) return;
    st.textContent = '[data-ground-probe],[data-ground-probe] *{transition:none!important}';
    for (const e of [el, ...el.querySelectorAll('*')]) void getComputedStyle(e).color;
    st.remove();
    el.removeAttribute('data-ground-probe');
  });
  if (!info) return null;
  try {
    if (info.w < 1 || info.h < 1) return null;
    const vp = page.viewportSize();
    const clip = { x: Math.max(0, info.x), y: Math.max(0, info.y), width: Math.min(info.w, vp.width - Math.max(0, info.x)), height: Math.min(info.h, vp.height - Math.max(0, info.y)) };
    if (clip.width < 1 || clip.height < 1) return null;
    // animations stay as they are (settle() has waited for the timed ones): 'disabled' would put a scroll-linked
    // one back to its start, so the picture would show another place than the one just measured
    const g = grounds(decodePng(await page.screenshot({ clip, animations: 'allow', caret: 'hide' })));
    if (g.covered < 0.5) return { review: true, text: info.rgb };
    let worst = null;
    for (const { rgb } of g.big) {
      const fg = blend(info.rgb, rgb, info.alpha);
      const ratio = contrast(fg, rgb);
      if (!worst || ratio < worst.ratio) worst = { ratio, ground: rgb, text: fg };
    }
    return { ...worst, need: info.large ? 3 : 4.5 };
  } finally {
    await cleanup();
  }
}

/** The focus ring's contrast with the ground right around it (outline hidden for the screenshot): {ratio, colour} or null. */
async function ringContrast(page) {
  const info = await page.evaluate(() => {
    const el = document.activeElement;
    const cs = getComputedStyle(el);
    if (cs.outlineStyle === 'none' || parseFloat(cs.outlineWidth) < 2) return { review: 'the indicator is not an outline of 2px or more (a shadow or a thin line), so its contrast was not measured' };
    const m = cs.outlineColor.match(/[\d.]+/g)?.map(Number) ?? [0, 0, 0, 0];
    const r = el.getBoundingClientRect();
    const w = parseFloat(cs.outlineWidth);
    const off = parseFloat(cs.outlineOffset) || 0;
    el.setAttribute('data-ring-probe', '');
    const st = document.createElement('style');
    st.id = 'ring-probe-style';
    st.textContent = '[data-ring-probe]{outline-color:transparent!important}';
    document.head.append(st);
    return { x: r.left - off - w, y: r.top - off - w, w: r.width + 2 * (off + w), h: r.height + 2 * (off + w), ring: w, rgb: m.slice(0, 3), alpha: m[3] ?? 1 };
  });
  if (info?.review) return info;
  if (!info) return { review: 'the focused element could not be read' };
  try {
    if (info.alpha === 0) return { ratio: 1, colour: 'transparent' };
    const vp = page.viewportSize();
    const x0 = Math.max(0, Math.floor(info.x));
    const y0 = Math.max(0, Math.floor(info.y));
    const clip = { x: x0, y: y0, width: Math.min(Math.ceil(info.w), vp.width - x0), height: Math.min(Math.ceil(info.h), vp.height - y0) };
    if (clip.width < 1 || clip.height < 1) return { review: 'the ring is outside the viewport, so it was not measured' };
    const png = decodePng(await page.screenshot({ clip, animations: 'disabled', caret: 'hide' }));
    const ox = x0 - info.x;
    const oy = y0 - info.y;
    const inBand = (x, y) => {
      const X = x + ox;
      const Y = y + oy;
      return X < info.ring || Y < info.ring || X >= info.w - info.ring || Y >= info.h - info.ring;
    };
    const g = grounds(png, inBand);
    if (!g.top) return { review: 'no ground colour was found beside the ring' };
    // the worst of the ground colours beside the ring (each 5% or more of the band), else the most common
    let worst = null;
    for (const { rgb } of g.big.length ? g.big : [g.top]) {
      const fg = blend(info.rgb, rgb, info.alpha);
      const ratio = contrast(fg, rgb);
      if (!worst || ratio < worst.ratio) worst = { ratio, colour: `rgb(${fg})`, ground: `rgb(${rgb})` };
    }
    return worst;
  } finally {
    await page.evaluate(() => {
      document.getElementById('ring-probe-style')?.remove();
      document.querySelector('[data-ring-probe]')?.removeAttribute('data-ring-probe');
    });
  }
}

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

async function runAxe(page, axeSource, rules = null) {
  await page.addScriptTag({ content: axeSource });
  return page.evaluate(async ({ tags, rules }) => {
    const runOnly = rules ? { type: 'rule', values: rules } : { type: 'tag', values: tags };
    const r = await window.axe.run(document, { runOnly, resultTypes: ['violations', 'incomplete'] });
    const pack = (list) => list.map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.map((n) => ({ target: n.target.join(' '), summary: (n.failureSummary || '').split('\n').slice(0, 2).join(' ') })) }));
    return { violations: pack(r.violations), incomplete: pack(r.incomplete) };
  }, { tags: TAGS, rules });
}

/** The CSS of the built site: every .css file and every inline <style>. */
function builtCss(distDir) {
  const out = [];
  for (const f of walkFiles(distDir)) {
    if (f.endsWith('.css')) out.push(readFileSync(f, 'utf8'));
    else if (f.endsWith('.html')) {
      const html = readFileSync(f, 'utf8');
      for (const m of html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)) out.push(m[1]);
      for (const m of html.matchAll(/<link[^>]*media=["']?print/gi)) out.push(`@media print{${m[0]}}`);
    }
  }
  return out.join('\n');
}

/** The themes to run: ['light', 'dark'] when the CSS switches theme, else ['site'] (the site's one palette). */
export function siteThemes(distDir) {
  const css = builtCss(distDir);
  return /\[data-theme/.test(css) || /prefers-color-scheme/.test(css) ? ['light', 'dark'] : ['site'];
}

/** True when the built CSS has print styles. */
export function hasPrintStyles(distDir) {
  return /@media[^{]*\bprint\b/i.test(builtCss(distDir));
}

/** The pages the print run covers: home and /cv/, when they exist. */
const PRINT_PAGES = ['/', '/cv/'];

/** Tab through the page: {problems, reviews, count}. */
async function keyboard(page, probeRing = ringContrast) {
  const expected = await page.evaluate(() => {
    const sel = 'a[href], area[href], button, input:not([type="hidden"]), select, textarea, summary, iframe, [tabindex], [contenteditable="true"]';
    const out = [];
    let i = 0;
    for (const el of document.querySelectorAll(sel)) {
      if (el.disabled || el.closest('[inert]') || el.tabIndex < 0) continue;
      if (!el.checkVisibility({ visibilityProperty: true })) continue;
      el.dataset.kbIndex = String(i);
      const name = (el.getAttribute('aria-label') || el.textContent || el.getAttribute('href') || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 40);
      out.push(`${el.tagName.toLowerCase()} "${name}"`);
      i += 1;
    }
    document.activeElement?.blur?.();
    return out;
  });
  const problems = [];
  const reviews = [];
  const reached = new Set();
  for (let n = 0; n < expected.length + 10; n += 1) {
    await page.keyboard.press('Tab');
    await page.waitForTimeout(40);
    const s = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body || el === document.documentElement) return { none: true };
      const r = el.getBoundingClientRect();
      const inView = r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
      const cs = getComputedStyle(el);
      const outline = cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 2;
      const shadow = cs.boxShadow !== 'none' && cs.boxShadow.match(/-?\d+(\.\d+)?px/g)?.slice(2).some((v) => Math.abs(parseFloat(v)) >= 2);
      let visible = false;
      for (const fx of [0.5, 0.15, 0.85]) {
        for (const fy of [0.5, 0.15, 0.85]) {
          const x = r.left + r.width * fx;
          const y = r.top + r.height * fy;
          if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue;
          const hit = document.elementFromPoint(x, y);
          if (hit && (hit === el || el.contains(hit) || hit.contains(el))) visible = true;
        }
      }
      return { index: el.dataset.kbIndex, tag: el.tagName.toLowerCase(), inView, indicator: outline || shadow, covered: inView && !visible, style: `${cs.outlineStyle} ${cs.outlineWidth}` };
    });
    if (s.none) {
      if (reached.size) break;
      continue;
    }
    if (s.index === undefined) continue;
    if (reached.has(s.index)) break;
    reached.add(s.index);
    const what = expected[Number(s.index)];
    if (!s.inView) problems.push(`${what}: focused but outside the viewport`);
    if (!s.indicator) problems.push(`${what}: no visible focus indicator (outline ${s.style})`);
    else {
      let ring = null;
      try {
        ring = await probeRing(page);
      } catch (e) {
        reviews.push(`${what}: the focus ring could not be measured (${String(e?.message ?? e).split('\n')[0]}): look at it by hand`);
      }
      if (ring?.review) reviews.push(`${what}: ${ring.review}: look at it by hand`);
      else if (ring && ring.ratio < 3) problems.push(`${what}: focus ring ${ring.colour} has ${ring.ratio.toFixed(2)}:1 against the ground beside it (${ring.ground ?? 'unknown'}), under 3:1`);
    }
    if (s.covered) problems.push(`${what}: focused but fully covered (by the sticky bar?)`);
  }
  expected.forEach((what, i) => {
    if (!reached.has(String(i))) problems.push(`${what}: never reached with Tab`);
  });
  // the theme button works from the keyboard
  const toggle = await page.$('.theme-toggle');
  if (toggle) {
    const before = await page.evaluate(() => document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
    await toggle.focus();
    await page.keyboard.press('Enter');
    await page.waitForTimeout(400);
    const after = await page.evaluate(() => document.documentElement.dataset.theme);
    if (after === before) problems.push('the theme button did not change the theme on Enter');
  }
  return { problems, reviews, count: expected.length };
}

/** What is wrong with the layout at the page's present width: [text]. */
function layoutProblems() {
  const out = [];
  const vw = document.documentElement.clientWidth;
  const wide = document.documentElement.scrollWidth;
  if (wide > vw) {
    const el = [...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > vw + 1).pop();
    out.push(`the page is ${wide - vw}px wider than the window${el ? ` (${el.tagName.toLowerCase()}${el.classList[0] ? `.${el.classList[0]}` : ''}: "${el.textContent.trim().slice(0, 40)}")` : ''}`);
  }
  const bar = document.querySelector('header');
  if (!bar) return out;
  const targets = [...bar.querySelectorAll('a[href], button')].filter((e) => e.checkVisibility());
  const walk = document.createTreeWalker(bar, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const node = walk.currentNode;
    if (!node.data.trim() || !node.parentElement.checkVisibility()) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const t of targets) {
      if (t.contains(node)) continue;
      const b = t.getBoundingClientRect();
      const over = [...range.getClientRects()].some((r) => Math.min(r.right, b.right) - Math.max(r.left, b.left) > 1 && Math.min(r.bottom, b.bottom) - Math.max(r.top, b.top) > 1);
      if (over) out.push(`in the top bar "${node.data.trim().slice(0, 50)}" runs over "${(t.getAttribute('aria-label') || t.textContent).trim().slice(0, 30)}"`);
    }
  }
  return out;
}

/**
  opts: {widths, layoutWidths, themes, motions, chromium, pages, concurrency, onProgress}
*/
export async function checkA11y(distDir, opts = {}) {
  const errors = [];
  const warnings = [];
  const found = 'chromium' in opts ? { path: opts.chromium, note: '' } : findChromiumInfo();
  const exe = found.path;
  if (!exe) {
    errors.push({
      area: AREA, file: '(browser)', rule: 'no-chromium',
      label: 'no Chromium found in the Playwright cache (~/Library/Caches/ms-playwright/): install one with "npx playwright-core install chromium", or set CHROMIUM_PATH',
    });
    return { errors, warnings, runs: 0, keyboardRuns: 0, printRuns: 0, themes: [], exceptions: [], fonts: {} };
  }
  const { chromium } = await import('playwright-core');
  const axeSource = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
  const widths = opts.widths ?? [1280, 768, 375];
  const layoutWidths = opts.layoutWidths ?? LAYOUT_WIDTHS;
  const themes = opts.themes ?? siteThemes(distDir);
  const printPaths = (opts.print ?? hasPrintStyles(distDir)) ? PRINT_PAGES : [];
  const motions = opts.motions ?? ['no-preference', 'reduce'];
  const pages = opts.pages ?? pagesOf(distDir);
  const exceptions = opts.exceptions ?? EXCEPTIONS;
  const { server, origin } = await serve(distDir);
  const browser = await chromium.launch({ executablePath: exe, headless: true });
  const fonts = {};
  const applied = [];
  let runs = 0;
  let keyboardRuns = 0;
  let pixelChecked = 0;
  let focusables = 0;
  let printRuns = 0;
  let layoutRuns = 0;

  const jobs = [];
  for (const path of pages) {
    for (const width of widths) {
      for (const theme of themes) for (const motion of motions) jobs.push({ kind: 'axe', path, width, theme, motion });
      for (const theme of themes) jobs.push({ kind: 'keys', path, width, theme, motion: 'reduce' });
    }
    if (layoutWidths.length) jobs.push({ kind: 'layout', path, width: layoutWidths[0], theme: themes[0], motion: 'reduce' });
    if (printPaths.includes(path)) for (const theme of themes) jobs.push({ kind: 'print', path, width: 800, theme, motion: 'reduce' });
  }

  async function run(job) {
    const height = job.width < 768 ? 812 : 900;
    const site = job.theme === 'site';
    const context = await browser.newContext({ viewport: { width: job.width, height }, reducedMotion: job.motion, colorScheme: site ? 'no-preference' : job.theme, javaScriptEnabled: true });
    const external = new Set();
    await context.route('**/*', (route) => {
      const u = route.request().url();
      if (u.startsWith(origin) || u.startsWith('data:') || u.startsWith('blob:') || u === 'about:blank') return route.continue();
      external.add(u.replace(/^(https?:\/\/[^/]+).*$/, '$1/…'));
      return route.abort();
    });
    if (!site) {
      await context.addInitScript((t) => {
        try { localStorage.setItem('theme', t); } catch (e) { /* storage blocked */ }
        document.documentElement.dataset.theme = t;
      }, job.theme);
    }
    const page = await context.newPage();
    let fontBytes = 0;
    page.on('response', async (res) => {
      if (res.request().resourceType() === 'font') {
        try { fontBytes += (await res.body()).length; } catch { /* aborted */ }
      }
    });
    const where = job.kind === 'print'
      ? `${job.path} (print${site ? '' : `, ${job.theme}`})`
      : `${job.path} (${site ? '' : `${job.theme}, `}${job.width}px, ${job.motion === 'reduce' ? 'reduced motion' : 'motion'})`;
    try {
      await page.goto(origin + job.path, { waitUntil: 'load' });
      await settle(page);
      if (!site) await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, job.theme);
      if (job.kind === 'print') await page.emulateMedia({ media: 'print' });
      await page.waitForTimeout(50);
      if (job.kind === 'axe' || job.kind === 'print') {
        if (job.kind === 'axe') runs += 1;
        else printRuns += 1;
        const r = await runAxe(page, axeSource, job.kind === 'print' ? ['color-contrast'] : null);
        for (const v of r.violations) {
          for (const n of v.nodes) {
            const ex = exceptions.find((e) => e.rule === v.id && n.target === e.selector);
            if (ex) {
              applied.push({ ...ex, page: where });
              continue;
            }
            errors.push({ area: AREA, file: where, rule: `axe:${v.id}`, label: `${v.help} (${v.impact})`, excerpt: `target ${n.target}: ${n.summary}` });
          }
        }
        for (const v of r.incomplete) {
          for (const n of v.nodes) {
            if (v.id === 'color-contrast') {
              const pc = await pixelContrast(page, n.target).catch(() => null);
              if (pc?.review) {
                warnings.push({ area: AREA, file: where, rule: 'contrast-review', label: 'needs a human look: no dominant ground colour behind the text (texture or image), contrast not decided', excerpt: `target ${n.target}` });
                continue;
              }
              if (pc) {
                pixelChecked += 1;
                if (pc.ratio < pc.need) errors.push({ area: AREA, file: where, rule: 'axe:color-contrast', label: `contrast ${pc.ratio.toFixed(2)}:1 is under ${pc.need}:1 (decided from the pixels: axe could not)`, excerpt: `target ${n.target}: text rgb(${pc.text}) on rgb(${pc.ground})` });
                continue;
              }
            }
            warnings.push({ area: AREA, file: where, rule: `axe-review:${v.id}`, label: `needs a human look: ${v.help}`, excerpt: `target ${n.target}` });
          }
        }
        await page.waitForTimeout(300);
        if (job.kind === 'axe') fonts[job.path] = Math.max(fonts[job.path] ?? 0, fontBytes);
      } else if (job.kind === 'layout') {
        for (const width of layoutWidths) {
          layoutRuns += 1;
          await page.setViewportSize({ width, height: 900 });
          await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
          for (const p of await page.evaluate(layoutProblems)) errors.push({ area: AREA, file: `${job.path} (${width}px)`, rule: 'layout', label: p });
        }
      } else {
        keyboardRuns += 1;
        const k = await keyboard(page, opts.ringContrast ?? ringContrast);
        focusables += k.count;
        const file = `${job.path} (${site ? '' : `${job.theme}, `}${job.width}px)`;
        for (const p of k.problems) errors.push({ area: KEYS, file, rule: 'keyboard', label: p });
        for (const p of k.reviews) warnings.push({ area: KEYS, file, rule: 'focus-ring-review', label: p, excerpt: p.split(':')[0] });
      }
      for (const u of external) errors.push({ area: AREA, file: where, rule: 'runtime-external-request', label: `the page requested another origin while running: ${u}` });
    } catch (e) {
      errors.push({ area: AREA, file: where, rule: 'page-error', label: `the page could not be checked: ${e.message.split('\n')[0]}` });
    } finally {
      await context.close();
    }
    opts.onProgress?.();
  }

  try {
    const queue = [...jobs];
    const workers = Array.from({ length: opts.concurrency ?? 4 }, async () => {
      while (queue.length) await run(queue.shift());
    });
    await Promise.all(workers);
  } finally {
    await browser.close();
    server.close();
  }
  for (const [path, bytes] of Object.entries(fonts)) {
    if (bytes > FONT_LIMIT) errors.push({ area: AREA, file: path, rule: 'font-weight', label: `the page fetched ${(bytes / 1024).toFixed(1)}KB of fonts, over ${FONT_LIMIT / 1024}KB` });
  }
  // the same problem on the same page in several runs is reported once, with the runs named
  const grouped = new Map();
  for (const e of errors) {
    const [path, cfg] = e.file.includes(' (') ? [e.file.slice(0, e.file.indexOf(' (')), e.file.slice(e.file.indexOf(' (') + 2, -1)] : [e.file, ''];
    const k = JSON.stringify([e.area, path, e.rule, e.label, e.excerpt]);
    if (!grouped.has(k)) grouped.set(k, { ...e, path, runs: [] });
    if (cfg) grouped.get(k).runs.push(cfg);
  }
  errors.length = 0;
  for (const g of grouped.values()) {
    const runsText = g.runs.length > 1 ? `${g.runs.length} runs: ${[...new Set(g.runs)].join('; ')}` : g.runs[0];
    const { path, runs, ...e } = g;
    errors.push({ ...e, file: runsText ? `${path} (${runsText})` : path });
  }
  // the same incomplete result across many runs is one thing to look at
  const seen = new Map();
  for (const w of warnings) {
    const k = `${w.rule} ${w.excerpt}`;
    seen.set(k, { ...w, file: seen.has(k) ? `${seen.get(k).file.split(' (')[0]} (and other runs)` : w.file });
  }
  return { errors, warnings: [...seen.values()], runs, keyboardRuns, printRuns, layoutRuns, themes, focusables, pixelChecked, exceptions: applied, fonts, chromiumNote: found.note };
}
