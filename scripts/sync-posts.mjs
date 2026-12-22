#!/usr/bin/env node
/*
  Bring the posts Sinmyung has marked public from his Obsidian vault into the
  site, converting Obsidian-only syntax to plain Markdown.

    node scripts/sync-posts.mjs        (exit 1 on errors, 0 with warnings only)

  Folders. The vault's posts folder and attachment folder come from
  POSTS_DIR / ATTACH_DIR, else from postsDir / attachDir in the git-ignored
  site.local.json (see site.local.example.json); with neither, the command
  stops and says so. They are only read. The script owns two site folders,
  each marked by a .sync-posts-owned file (it refuses to touch a folder
  without one), and makes them match the vault on every run:
    src/content/posts/<slug>.md       the published posts (only .md is touched)
    public/posts/<slug>/<slug>-N.ext  their images, renamed in order of appearance

  Publishing. Only `draft: false` (the boolean) publishes. A missing draft,
  `draft: true`, any other value, an invalid post, a file that cannot be read,
  or an image that cannot be written keeps a post private, and a post that was
  published is then taken down with its images. Taking down happens before
  anything is written, so a failing run never leaves a withdrawn post live.
  Files whose names start with "_" are ignored.

  Frontmatter: title (required), date (required, YYYY-MM-DD), lang (en | ko,
  default en), summary (required, at most 200 characters), draft, slug
  (required when the file name is not plain ASCII; a-z, 0-9 and hyphens),
  cite (optional; only `cite: dissertation`, which puts a "How to cite the
  dissertation" box above the post), searchTitle (optional, at most 70
  characters: the <title> search results show; the page keeps title).
  Vault keys such as tags, created, updated, status or agent never reach the site.

  The body is parsed as Markdown (satteri, the parser the site renders with,
  GFM on), never matched by regular expressions, so code is always known:
    - %% comments %% are removed first (outside code), then <!-- comments -->;
    - raw HTML is escaped ("<" becomes "&lt;"), so it shows as text, never runs;
    - every link, autolink and reference definition URL, as the parser
      decoded it, must resolve to http:, https:, mailto:, a relative path or
      a #fragment, otherwise the post is not published;
    - ![[image.png|alt text]] and ![alt](relative.png) resolve only inside the
      post's folder or directly under the attachment folder (subfolders by
      path), are rebuilt from an allowlist without re-encoding (JPEG: tables,
      frame, scans, JFIF/ICC/Adobe and an orientation-only Exif, nothing after
      EOI, hierarchical JPEGs refused; PNG and WebP: picture chunks only,
      nothing after IEND, animation frames rebuilt; GIF: no comment, plain-text
      or application extensions but the animation loop), renamed
      <slug>-N.ext and written as <img width height loading="lazy">;
      ![[...]] on its own line with an *italic line* right below becomes a
      figure with that caption; any other image alone on its line ends with a
      blank line (keeping the quote's ">"), so the text below stays text; alt
      text and captions are taken as plain text; remote images and AVIF/HEIC are refused;
      notes, PDFs and SVGs are left out with a warning;
    - [[note|text]] and [[note]] become their text, > [!note] Title callouts
      plain quotes, ==highlights== plain text, and level-one headings level two
      (the title is the page's h1).
  The result is parsed once more: any HTML not written by this script, or any
  image left unconverted, stops the post. src/content.config.ts checks the
  rendered HTML again at build time (src/lib/html-guard.ts).
*/
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { markdownToMdast } from 'satteri';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { postHint, sortSkipped } from './post-messages.mjs';

export { postHint, sortSkipped };

const SITE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const MARKER = '.sync-posts-owned';

/** Images the site serves. SVG is left out on purpose: opened directly, it can run script. */
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp']);
/** Images whose metadata this script cannot remove safely. */
const REFUSED_EXT = new Set(['.avif', '.heic', '.heif', '.tif', '.tiff']);
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** Pages of their own under /writing/ (src/pages/writing/), which a post's slug may not shadow. */
const RESERVED_SLUGS = new Set(['subscribe']);
const SUMMARY_MAX = 200;
const SEARCH_TITLE_MAX = 70;
/** A post's share image, public/posts/<slug>/share-<hash>.jpg (share-images.mjs); post images are named <slug>-N. */
export const SHARE_IMAGE = /^share-[0-9a-f]{8}\.jpg$/;
const DRAFT = 'draft';
const PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

class PostError extends Error {}
/** A post kept private by its draft field: kind 'true' (draft: true) or 'unclear' (missing, or not the boolean false). */
class DraftError extends PostError {
  constructor(msg, kind) {
    super(msg);
    this.draft = kind;
  }
}
const fail = (msg) => {
  throw new PostError(msg);
};


/* ---------- folders ---------- */

export function localConfigPath() {
  return process.env.SITE_LOCAL_CONFIG || join(SITE, 'site.local.json');
}

export function defaultDirs() {
  const file = localConfigPath();
  const config = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  const postsDir = process.env.POSTS_DIR || config.postsDir;
  const attachDir = process.env.ATTACH_DIR || config.attachDir;
  if (!postsDir || !attachDir) {
    throw new Error(`no posts folder configured: put "postsDir" and "attachDir" in ${file} (copy site.local.example.json), or set POSTS_DIR and ATTACH_DIR`);
  }
  return {
    postsDir,
    attachDir,
    outDir: process.env.OUT_DIR || join(SITE, 'src', 'content', 'posts'),
    publicDir: process.env.PUBLIC_DIR || join(SITE, 'public', 'posts'),
  };
}

/* ---------- frontmatter ---------- */

function splitFrontmatter(text) {
  const src = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (!src.startsWith('---\n')) fail('frontmatter missing: the file must start with a line of three hyphens (---)');
  const end = src.indexOf('\n---', 3);
  const after = end < 0 ? '' : src.slice(end + 4);
  if (end < 0 || !(after === '' || after.startsWith('\n'))) fail('frontmatter not closed: add a line of three hyphens (---) after it');
  let data;
  try {
    data = parseYaml(src.slice(4, end + 1));
  } catch (e) {
    fail(`frontmatter malformed: ${String(e.message).split('\n')[0]}`);
  }
  if (data === null || data === undefined) data = {};
  if (typeof data !== 'object' || Array.isArray(data)) fail('frontmatter malformed: expected lines of "key: value"');
  return { data, body: after.replace(/^\n/, '') };
}

function validDate(v) {
  if (v instanceof Date && !Number.isNaN(v.getTime())) v = v.toISOString().slice(0, 10);
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const [y, m, d] = v.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? v : null;
}

function readFront(file, data) {
  if (data.draft === true) throw new DraftError(`${DRAFT}: "draft: true" keeps it private`, 'true');
  if (data.draft !== false) {
    throw new DraftError(data.draft === undefined ? `${DRAFT}: no "draft: false", so it stays private` : `${DRAFT}: ${JSON.stringify(data.draft)} is not the plain false, so it stays private`, 'unclear');
  }
  const title = typeof data.title === 'string' ? data.title.trim() : '';
  if (!title) fail('title missing: add title: ...');
  const date = validDate(data.date);
  if (!date) fail(`date must be a real date written YYYY-MM-DD (got ${JSON.stringify(data.date ?? null)})`);
  const lang = data.lang ?? 'en';
  if (lang !== 'en' && lang !== 'ko') fail(`lang must be en or ko (got ${JSON.stringify(lang)})`);
  const summary = typeof data.summary === 'string' ? data.summary.trim() : '';
  if (!summary) fail('summary missing: add summary: ... (at most 200 characters)');
  const n = [...summary].length;
  if (n > SUMMARY_MAX) fail(`summary is ${n} characters; at most ${SUMMARY_MAX}`);

  const stem = file.replace(/\.md$/i, '');
  let slug;
  if (data.slug !== undefined) {
    slug = data.slug;
    if (typeof slug !== 'string' || !SLUG_RE.test(slug)) fail(`slug ${JSON.stringify(slug)} may use only a-z, 0-9 and single hyphens`);
  } else if (/[^\x00-\x7f]/.test(stem)) {
    fail('slug missing: the file name is not plain ASCII, so add slug: (a-z, 0-9 and hyphens, e.g. slug: first-post)');
  } else {
    slug = stem.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    if (!SLUG_RE.test(slug)) fail('slug missing: the file name gives no usable slug, so add slug: ...');
  }
  if (RESERVED_SLUGS.has(slug)) fail(`slug ${JSON.stringify(slug)} is taken by a page of the site (/writing/${slug}/); choose another`);
  let cite;
  if (data.cite !== undefined && data.cite !== null) {
    if (data.cite !== 'dissertation') fail(`cite may only be dissertation (got ${JSON.stringify(data.cite)})`);
    cite = data.cite;
  }
  let searchTitle;
  if (data.searchTitle !== undefined && data.searchTitle !== null) {
    searchTitle = typeof data.searchTitle === 'string' ? data.searchTitle.trim() : '';
    if (!searchTitle) fail('searchTitle is empty: write a title for search results or remove the line');
    if ([...searchTitle].length > SEARCH_TITLE_MAX) fail(`searchTitle is ${[...searchTitle].length} characters; at most ${SEARCH_TITLE_MAX}`);
  }
  return { title, ...(searchTitle ? { searchTitle } : {}), date, lang, summary, slug, ...(cite ? { cite } : {}) };
}

/* ---------- Markdown helpers ---------- */

const parseMd = (src) => markdownToMdast(src, { features: { gfm: true, frontmatter: false } });

function walk(node, fn, parent = null) {
  if (fn(node, parent) === false) return;
  for (const child of node.children ?? []) walk(child, fn, node);
}

const span = (node) => [node.position.start.offset, node.position.end.offset];

/** Apply [start, end, text] edits (non-overlapping) to src. */
function applyEdits(src, edits) {
  const sorted = [...edits].sort((a, b) => b[0] - a[0] || b[1] - a[1]);
  let out = src;
  let limit = Infinity;
  for (const [start, end, text] of sorted) {
    if (end > limit) throw new Error('overlapping edits');
    out = out.slice(0, start) + text + out.slice(end);
    limit = start;
  }
  return out;
}

const escHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function checkUrl(url, what) {
  let protocol;
  try {
    protocol = new URL(url, 'https://x/').protocol;
  } catch {
    fail(`unsafe link: ${what} ${JSON.stringify(url)} is not a valid address`);
  }
  if (!PROTOCOLS.has(protocol)) fail(`unsafe link: ${what} ${JSON.stringify(url)} uses ${protocol} (only https:, http:, mailto: and links within the site)`);
}

/* ---------- body ---------- */

/** Pass 1: remove %% comments %% outside code. An unclosed %% hides the rest, as in Obsidian. */
function stripComments(src, ctx) {
  const code = [];
  walk(parseMd(src), (n) => {
    if (n.type === 'code' || n.type === 'inlineCode') code.push(span(n));
  });
  const inCode = (i) => code.some(([a, b]) => i >= a && i < b);
  const marks = [];
  for (let i = src.indexOf('%%'); i >= 0; i = src.indexOf('%%', i + 2)) if (!inCode(i)) marks.push(i);
  const edits = [];
  for (let k = 0; k < marks.length; k += 2) {
    if (k + 1 < marks.length) edits.push([marks[k], marks[k + 1] + 2, '']);
    else {
      edits.push([marks[k], src.length, '']);
      ctx.warn('an unclosed %% comment hid the rest of the post, as it does in Obsidian');
    }
  }
  return applyEdits(src, edits);
}

/** The visible text of a wikilink's inside: [[note|text]] -> text, [[note#part]] -> note. */
function wikiText(inner) {
  const [target, ...shown] = inner.split('|');
  if (shown.length) return shown.join('|').trim();
  const [note, ...sub] = target.split('#');
  return (note.trim() || sub.join(' ').replace(/^\^/, '').trim()).replace(/\^[\w-]+$/, '').trim();
}

/** Markdown source (alt text, a caption) as plain text: wikilinks and highlights converted, escapes and entities decoded once. */
function plainText(src) {
  const t = src.replace(/\[\[([^\]\n]+)\]\]/g, (all, inner) => wikiText(inner)).replace(/==([^=\n]+)==/g, '$1');
  let out = '';
  walk(parseMd(t), (n) => {
    if (n.type === 'text' || n.type === 'inlineCode' || n.type === 'html') out += n.value;
    else if (n.type === 'break') out += ' ';
  });
  return out.replace(/\s+/g, ' ').trim();
}

/**
  An image alone on its line becomes an HTML block, which would swallow the
  next line of text. Then end it with a blank line, keeping the container:
  every ">" at its column (a list marker becomes spaces, so a quote inside a
  list item stays inside it; list indentation alone needs nothing on a blank line).
*/
function blockBreak(src, a, b) {
  const lineStart = src.lastIndexOf('\n', a - 1) + 1;
  const before = src.slice(lineStart, a);
  const nl = src.indexOf('\n', b);
  const after = src.slice(b, nl < 0 ? src.length : nl);
  if (!/^(?:[ \t>]|(?:[-*+]|\d{1,9}[.)])[ \t]+)*$/.test(before) || !/^[ \t]*$/.test(after)) return '';
  const blank = before.replace(/[-*+]|\d{1,9}[.)]/g, (m) => ' '.repeat(m.length));
  return `\n${blank.slice(0, blank.lastIndexOf('>') + 1)}`;
}

/** Split ![[target|alt|400]] into the target and its alt text as plain text (in a table, | is written \\|). */
function embedParts(inner) {
  const [target, ...rest] = inner.split(/\\?\|/).map((p) => p.trim());
  if (rest.length && /^\d+(?:x\d+)?$/.test(rest.at(-1))) rest.pop();
  return [target, plainText(rest.join('|'))];
}

const CAPTIONED = /^!\[\[([^\]\n]+)\]\][ \t]*\n[ \t]*([*_])(?![*_\s])([^\n]+?)\2[ \t]*$/;

/** Obsidian syntax inside one text node's source. */
function convertText(s, ctx, calloutStart, start, src) {
  let t = s;
  if (calloutStart) {
    t = t.replace(/^\[![\w-]+\][+-]?[ \t]*([^\n]*)(\n([ \t]*(?:>[ \t]?)+))?/, (all, title, nl, q) =>
      title.trim() ? `**${title.trim()}**${nl ? `\n${q.trimEnd()}\n${q}` : ''}` : '',
    );
  }
  // offsets into src hold only while nothing before has changed length, so
  // embeds are found on the untouched slice (a callout title only sits before them on its own line)
  const embeds = [];
  s.replace(/!\[\[([^\]\n]+)\]\]/g, (all, inner, o) => {
    embeds.push([all, inner, start + o]);
    return all;
  });
  for (const [all, inner, a] of embeds) {
    const img = embedImage(...embedParts(inner), ctx);
    t = t.replace(all, () => (img ? img + blockBreak(src, a, a + all.length) : ''));
  }
  t = t.replace(/\[\[([^\]\n]+)\]\]/g, (all, inner) => wikiText(inner));
  return t.replace(/==([^=\n]+)==/g, '$1');
}

function convertBody(body, ctx) {
  const src = stripComments(body, ctx);
  const tree = parseMd(src);
  const edits = [];
  let escaped = false;
  const firstText = new Set();
  walk(tree, (node, parent) => {
    if (node.type === 'blockquote' && node.children[0]?.type === 'paragraph' && node.children[0].children[0]?.type === 'text') {
      firstText.add(node.children[0].children[0]);
    }
    const [start, end] = node.position ? span(node) : [0, 0];
    switch (node.type) {
      case 'code':
      case 'inlineCode':
        return false;
      case 'html':
        if (/^\s*<!--/.test(node.value)) edits.push([start, end, '']);
        else {
          edits.push([start, end, src.slice(start, end).replace(/</g, '&lt;')]);
          escaped = true;
        }
        return false;
      case 'paragraph': {
        const m = parent?.type === 'root' && src.slice(start, end).match(CAPTIONED);
        if (!m) return;
        const img = embedImage(...embedParts(m[1]), ctx);
        const figure = img ? ctx.generate(`<figure>\n${img}\n<figcaption>${escHtml(plainText(m[3]))}</figcaption>\n</figure>`) : '';
        edits.push([start, end, figure ? `${figure}\n` : '']);
        return false;
      }
      case 'text':
        edits.push([start, end, convertText(src.slice(start, end), ctx, firstText.has(node), start, src)]);
        return;
      case 'link':
        checkUrl(node.url, 'link');
        return;
      case 'definition':
        checkUrl(node.url, 'link definition');
        return;
      case 'image': {
        const url = node.url;
        if (/^(?:https?:)?\/\//i.test(url)) fail(`remote image ${url}: the site makes no requests to other sites, so put the image in the attachments folder (attachDir) and embed it`);
        if (/^[a-z][a-z0-9+.-]*:/i.test(url.replace(/[\t\n\r]/g, ''))) fail(`unsafe link: image ${JSON.stringify(url)}`);
        const img = embedImage(url, node.alt ?? '', ctx);
        edits.push([start, end, img ? img + blockBreak(src, start, end) : '']);
        return false;
      }
      case 'imageReference':
        fail('image references (![alt][ref]) are not supported: use ![[file.png|description]]');
        return false;
      case 'heading':
        if (node.depth === 1) {
          const m = src.slice(start, end).match(/^ {0,3}#/);
          if (m) edits.push([start + m[0].length - 1, start + m[0].length - 1, '#']);
          else {
            const line = src.slice(start, end).match(/\n([ \t]*)(=+)([ \t]*)$/);
            if (line) edits.push([end - line[2].length - line[3].length, end - line[3].length, '-'.repeat(line[2].length)]);
          }
        }
        return;
      default:
        return;
    }
  });
  if (escaped) ctx.warn('raw HTML is not allowed in posts, so it is shown as text');
  const out = applyEdits(src, edits).replace(/^\n+|\n+$/g, '');
  verify(out, ctx);
  return out;
}

/** Pass 3: the converted Markdown may hold only HTML this script wrote, and no unconverted images. */
function verify(md, ctx) {
  walk(parseMd(md), (node) => {
    if (node.type === 'code' || node.type === 'inlineCode') return false;
    if (node.type === 'html' && !ctx.generated.has(node.value.trim())) fail(`could not make the post safe (HTML left: ${node.value.slice(0, 40)})`);
    if (node.type === 'image' || node.type === 'imageReference') fail('could not convert an image');
    if (node.type === 'link' || node.type === 'definition') checkUrl(node.url, 'link');
  });
}

/* ---------- images ---------- */

/** Resolve an image embed, prepare its cleaned copy, return the <img> HTML, or null if dropped. */
function embedImage(rawTarget, alt, ctx) {
  let target = rawTarget.normalize('NFC');
  try {
    target = decodeURI(target);
  } catch {
    /* keep as written */
  }
  const ext = extname(target.split('#')[0]).toLowerCase();
  if (REFUSED_EXT.has(ext)) fail(`image ${target}: ${ext.slice(1).toUpperCase()} images cannot be cleaned of location data; save it as JPEG or PNG`);
  if (!IMAGE_EXT.has(ext)) {
    ctx.warn(`![[${target}]] is not an image (png, jpg, gif or webp), so it was left out`);
    return null;
  }
  const lower = target.toLowerCase();
  const seenAs = ctx.targets.get(lower);
  if (seenAs !== undefined && seenAs !== target) fail(`images ${seenAs} and ${target} differ only in case; rename one`);
  ctx.targets.set(lower, target);

  const source = resolveImage(target, ctx);
  let image = ctx.images.get(source);
  if (!image) {
    const cleaned = cleanImage(readFileSync(source), target);
    image = { ...cleaned, name: `${ctx.slug}-${ctx.images.size + 1}.${cleaned.ext}` };
    ctx.images.set(source, image);
  }
  if (!alt) ctx.warn(`image ${target} has no alt text: write ![[${target}|a short description]]`);
  return ctx.generate(
    `<img src="/posts/${ctx.slug}/${image.name}" alt="${escHtml(alt)}" width="${image.width}" height="${image.height}" loading="lazy" decoding="async">`,
  );
}

function resolveImage(target, ctx) {
  const unsafe = `image path ${target} must stay inside the post folder or the attachments folder (attachDir)`;
  if (target.includes('\0') || target.includes('\\') || isAbsolute(target) || /^[a-z]:/i.test(target)) fail(unsafe);
  if (target.split('/').some((p) => p === '..' || p === '.')) fail(unsafe);
  for (const root of ctx.roots) {
    const candidate = resolve(root, target);
    if (!existsSync(candidate) || !statSync(candidate).isFile()) continue;
    const real = realpathSync(candidate);
    if (!real.startsWith(realpathSync(root) + sep)) fail(unsafe);
    return real;
  }
  fail(`image not found: ${target} (looked in the post folder and the attachments folder, attachDir)`);
}

/* JPEG */
const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
/** Hierarchical frames (and their DHP and EXP segments) are refused: the rebuild below does not keep them. */
const HIERARCHICAL = new Set([0xc5, 0xc6, 0xc7, 0xcd, 0xce, 0xcf, 0xde, 0xdf]);

function jpegSegments(b) {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  const segs = [];
  let i = 2;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1];
    if (marker === 0xff) {
      i++;
      continue;
    }
    if (marker === 0xda || marker === 0xd9) {
      segs.push({ marker, start: i, end: b.length, tail: true });
      return segs;
    }
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      segs.push({ marker, start: i, end: i + 2 });
      i += 2;
      continue;
    }
    const len = b.readUInt16BE(i + 2);
    if (len < 2 || i + 2 + len > b.length) return null;
    segs.push({ marker, start: i, end: i + 2 + len, data: b.subarray(i + 4, i + 2 + len) });
    i += 2 + len;
  }
  return null;
}

function exifOrientation(data) {
  if (data.subarray(0, 6).toString('latin1') !== 'Exif\0\0') return 1;
  const t = data.subarray(6);
  if (t.length < 8) return 1;
  const le = t.toString('latin1', 0, 2) === 'II';
  const u16 = (o) => (le ? t.readUInt16LE(o) : t.readUInt16BE(o));
  const u32 = (o) => (le ? t.readUInt32LE(o) : t.readUInt32BE(o));
  const ifd = u32(4);
  if (ifd + 2 > t.length) return 1;
  for (let k = 0, n = u16(ifd); k < n; k++) {
    const e = ifd + 2 + k * 12;
    if (e + 12 > t.length) break;
    if (u16(e) === 0x0112) {
      const v = u16(e + 8);
      return v >= 1 && v <= 8 ? v : 1;
    }
  }
  return 1;
}

function orientationSegment(value) {
  const tiff = Buffer.alloc(26);
  tiff.write('MM', 0, 'latin1');
  tiff.writeUInt16BE(42, 2);
  tiff.writeUInt32BE(8, 4);
  tiff.writeUInt16BE(1, 8);
  tiff.writeUInt16BE(0x0112, 10);
  tiff.writeUInt16BE(3, 12);
  tiff.writeUInt32BE(1, 14);
  tiff.writeUInt16BE(value, 18);
  tiff.writeUInt32BE(0, 22);
  const data = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
  const len = Buffer.alloc(2);
  len.writeUInt16BE(data.length + 2);
  return Buffer.concat([Buffer.from([0xff, 0xe1]), len, data]);
}

/* PNG */
const PNG_SIG = Buffer.from('89504e470d0a1a0a', 'hex');
/** PNG chunks that carry the picture; everything else (text, time, Exif, private chunks) is dropped. */
const PNG_KEEP = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'sBIT', 'bKGD', 'pHYs', 'cICP', 'acTL', 'fcTL', 'fdAT']);
/** WebP chunks that carry the picture; EXIF, XMP and unknown chunks are dropped. */
const WEBP_KEEP = new Set(['VP8 ', 'VP8L', 'VP8X', 'ALPH', 'ANIM', 'ANMF', 'ICCP']);

function pngChunks(b) {
  if (!b.subarray(0, 8).equals(PNG_SIG)) return null;
  const chunks = [];
  for (let i = 8; i < b.length; ) {
    if (i + 12 > b.length) return null;
    const len = b.readUInt32BE(i);
    const end = i + 12 + len;
    if (end > b.length) return null;
    chunks.push({ type: b.toString('latin1', i + 4, i + 8), start: i, end, data: b.subarray(i + 8, i + 8 + len) });
    if (chunks.at(-1).type === 'IEND') break; // nothing after IEND is read
    i = end;
  }
  return chunks[0]?.type === 'IHDR' && chunks.at(-1).type === 'IEND' ? chunks : null;
}

/** A JPEG segment with this marker and data. */
function jpegSegment(marker, data) {
  const len = Buffer.alloc(2);
  len.writeUInt16BE(data.length + 2);
  return Buffer.concat([Buffer.from([0xff, marker]), len, data]);
}

/** Segments kept before and between scans: frame (SOFn, not hierarchical), tables (DHT, DQT, DAC), restart interval (DRI), line count (DNL). */
const JPEG_KEEP = new Set([...[...SOF].filter((m) => !HIERARCHICAL.has(m)), 0xc4, 0xdb, 0xcc, 0xdd, 0xdc]);

/**
  A JPEG rebuilt from an allowlist, without re-encoding: SOI, an orientation-only
  Exif when the photo needs one, JFIF APP0 cut to its 14 standard bytes with
  no thumbnail, ICC APP2, Adobe APP14 cut to its 12 standard bytes, the tables and frame, and every scan with its entropy-coded
  data (walked past FF00 stuffing and RSTn markers). Any other APPn or COM,
  before or between scans, is dropped, and so is everything after the first
  EOI (motion-photo videos, maker trailers, second images). Null if the bytes
  do not hold a complete JPEG.
*/
function cleanJpeg(b, orientation) {
  const parts = [Buffer.from([0xff, 0xd8])];
  if (orientation !== 1) parts.push(orientationSegment(orientation));
  let i = 2;
  for (;;) {
    while (b[i] === 0xff && b[i + 1] === 0xff) i++;
    if (i + 1 >= b.length || b[i] !== 0xff) return null;
    const m = b[i + 1];
    if (m === 0xd9) {
      parts.push(Buffer.from([0xff, 0xd9]));
      return Buffer.concat(parts);
    }
    if ((m >= 0xd0 && m <= 0xd7) || m === 0x01) {
      parts.push(b.subarray(i, i + 2));
      i += 2;
      continue;
    }
    if (i + 4 > b.length) return null;
    const end = i + 2 + b.readUInt16BE(i + 2);
    if (end < i + 4 || end > b.length) return null;
    const data = b.subarray(i + 4, end);
    if (m === 0xda) {
      let j = end;
      while (j < b.length) {
        if (b[j] !== 0xff) j++;
        else if (b[j + 1] === 0x00 || (b[j + 1] >= 0xd0 && b[j + 1] <= 0xd7)) j += 2;
        else if (b[j + 1] === 0xff) j++;
        else break;
      }
      parts.push(b.subarray(i, j));
      i = j;
      continue;
    }
    const id = data.toString('latin1', 0, 12);
    if (JPEG_KEEP.has(m) || (m === 0xe2 && id === 'ICC_PROFILE\0')) parts.push(b.subarray(i, end));
    else if (m === 0xe0 && id.startsWith('JFIF\0') && data.length >= 14) parts.push(jpegSegment(0xe0, Buffer.concat([data.subarray(0, 12), Buffer.from([0, 0])])));
    else if (m === 0xee && id.startsWith('Adobe') && data.length >= 12) parts.push(jpegSegment(0xee, data.subarray(0, 12)));
    i = end;
  }
}

/**
  A GIF without comment, plain-text or application extensions other than the
  animation loop (NETSCAPE2.0, ANIMEXTS1.0, cut to its 3-byte loop sub-block),
  and nothing after the trailer.
  Null if the block structure cannot be read.
*/
function cleanGif(b) {
  if (!/^GIF8[79]a$/.test(b.toString('latin1', 0, 6)) || b.length < 13) return null;
  const table = (flags) => (flags & 0x80 ? 3 * (1 << ((flags & 7) + 1)) : 0);
  const blocks = (j) => {
    while (j < b.length) {
      const n = b[j];
      j += 1 + n;
      if (n === 0) return j <= b.length ? j : -1;
    }
    return -1;
  };
  let i = 13 + table(b[10]);
  const parts = [b.subarray(0, i)];
  while (i < b.length) {
    const t = b[i];
    if (t === 0x3b) {
      parts.push(b.subarray(i, i + 1));
      return Buffer.concat(parts);
    }
    if (t === 0x21) {
      const label = b[i + 1];
      const end = blocks(i + 2);
      if (end < 0) return null;
      const app = b.toString('latin1', i + 3, i + 14);
      if (label === 0xf9) parts.push(b.subarray(i, end));
      else if (label === 0xff && b[i + 2] === 11 && (app === 'NETSCAPE2.0' || app === 'ANIMEXTS1.0') && b[i + 14] === 3 && b[i + 15] === 1) {
        parts.push(b.subarray(i, i + 18), Buffer.from([0]));
      }
      i = end;
    } else if (t === 0x2c) {
      if (i + 10 > b.length) return null;
      const end = blocks(i + 10 + table(b[i + 9]) + 1);
      if (end < 0) return null;
      parts.push(b.subarray(i, end));
      i = end;
    } else return null;
  }
  return null;
}

/* WebP */
/** Chunks an ANMF frame keeps after its 16-byte header. */
const ANMF_KEEP = new Set(['ALPH', 'VP8 ', 'VP8L']);

function webpChunks(b) {
  if (b.toString('latin1', 0, 4) !== 'RIFF' || b.toString('latin1', 8, 12) !== 'WEBP') return null;
  return riffChunks(b, 12);
}

/** The RIFF chunks of b from offset `from` on, or null if they do not fill it exactly. */
function riffChunks(b, from) {
  const chunks = [];
  for (let i = from; i < b.length; ) {
    if (i + 8 > b.length) return null;
    const len = b.readUInt32LE(i + 4);
    const end = i + 8 + len + (len % 2);
    if (i + 8 + len > b.length) return null;
    chunks.push({ type: b.toString('latin1', i, i + 4), start: i, end: Math.min(end, b.length), data: b.subarray(i + 8, i + 8 + len) });
    i = end;
  }
  return chunks.length ? chunks : null;
}

function webpSize(chunks) {
  const x = chunks.find((c) => c.type === 'VP8X');
  if (x && x.data.length >= 10) return [x.data.readUIntLE(4, 3) + 1, x.data.readUIntLE(7, 3) + 1];
  const l = chunks.find((c) => c.type === 'VP8L');
  if (l && l.data[0] === 0x2f && l.data.length >= 5) {
    const bits = l.data.readUInt32LE(1);
    return [(bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1];
  }
  const v = chunks.find((c) => c.type === 'VP8 ');
  if (v && v.data.length >= 10 && v.data[3] === 0x9d && v.data[4] === 0x01 && v.data[5] === 0x2a) {
    return [v.data.readUInt16LE(6) & 0x3fff, v.data.readUInt16LE(8) & 0x3fff];
  }
  return null;
}

/** An ANMF chunk rebuilt from its 16-byte header and its ALPH, VP8 and VP8L chunks, or null if unreadable. */
function webpFrame(data) {
  const inner = data.length > 16 ? riffChunks(data, 16) : null;
  if (!inner) return null;
  const body = Buffer.concat([data.subarray(0, 16), ...inner.filter((c) => ANMF_KEEP.has(c.type)).map((c) => data.subarray(c.start, c.end))]);
  const len = Buffer.alloc(4);
  len.writeUInt32LE(body.length);
  return Buffer.concat([Buffer.from('ANMF', 'latin1'), len, body]);
}

/** Type, size and orientation of an image from its header bytes, or null if it is not a readable PNG, JPEG, GIF or WebP. */
export function imageInfo(b) {
  const png = pngChunks(b);
  if (png) return { ext: 'png', width: png[0].data.readUInt32BE(0), height: png[0].data.readUInt32BE(4), orientation: 1 };
  const jpg = jpegSegments(b);
  if (jpg) {
    const sof = jpg.find((s) => SOF.has(s.marker) && s.data?.length >= 5);
    if (!sof) return null;
    const exif = jpg.find((s) => s.marker === 0xe1 && s.data && s.data.subarray(0, 6).toString('latin1') === 'Exif\0\0');
    return { ext: 'jpg', width: sof.data.readUInt16BE(3), height: sof.data.readUInt16BE(1), orientation: exif ? exifOrientation(exif.data) : 1 };
  }
  if (/^GIF8[79]a$/.test(b.toString('latin1', 0, 6)) && b.length >= 10) return { ext: 'gif', width: b.readUInt16LE(6), height: b.readUInt16LE(8), orientation: 1 };
  const webp = webpChunks(b);
  const size = webp && webpSize(webp);
  if (size) return { ext: 'webp', width: size[0], height: size[1], orientation: 1 };
  return null;
}

const EXT_FAMILY = { '.png': 'png', '.jpg': 'jpg', '.jpeg': 'jpg', '.gif': 'gif', '.webp': 'webp' };

/**
  The image without metadata, re-encoded nowhere: whole segments or chunks are
  dropped and nothing else changes. Width and height are as displayed (a JPEG
  rotated by its orientation swaps them).
*/
function cleanImage(b, target) {
  const info = imageInfo(b);
  if (!info || info.ext !== EXT_FAMILY[extname(target).toLowerCase()]) fail(`image ${target} is not a readable ${extname(target).slice(1).toUpperCase()} file`);
  let bytes = b;
  if (info.ext === 'jpg' && jpegSegments(b).some((s) => HIERARCHICAL.has(s.marker))) {
    fail(`image ${target} is a hierarchical JPEG, which this script cannot rebuild safely; save it again as an ordinary JPEG`);
  }
  if (info.ext === 'jpg') bytes = cleanJpeg(b, info.orientation);
  else if (info.ext === 'gif') bytes = cleanGif(b);
  else if (info.ext === 'png') {
    const chunks = pngChunks(b);
    bytes = Buffer.concat([PNG_SIG, ...chunks.filter((c) => PNG_KEEP.has(c.type)).map((c) => b.subarray(c.start, c.end))]);
  } else if (info.ext === 'webp') {
    const kept = webpChunks(b)
      .filter((c) => WEBP_KEEP.has(c.type))
      .map((c) => {
        if (c.type === 'ANMF') return webpFrame(c.data);
        const chunk = Buffer.from(b.subarray(c.start, c.end));
        if (c.type === 'VP8X') chunk[8] &= ~0x0c;
        return chunk;
      });
    if (kept.includes(null)) fail(`image ${target} is not a complete WEBP file`);
    const body = Buffer.concat([Buffer.from('WEBP', 'latin1'), ...kept]);
    const size = Buffer.alloc(4);
    size.writeUInt32LE(body.length);
    bytes = Buffer.concat([Buffer.from('RIFF', 'latin1'), size, body]);
  }
  if (!bytes) fail(`image ${target} is not a complete ${extname(target).slice(1).toUpperCase()} file`);
  const turned = info.orientation >= 5;
  return { bytes, ext: info.ext, width: turned ? info.height : info.width, height: turned ? info.width : info.height };
}

/* ---------- one post ---------- */

function preparePost(file, text, dirs) {
  const { data, body } = splitFrontmatter(text);
  const front = readFront(file, data);
  const warnings = [];
  const generated = new Set();
  const ctx = {
    slug: front.slug,
    roots: [dirs.postsDir, dirs.attachDir],
    images: new Map(),
    targets: new Map(),
    generated,
    generate: (html) => (generated.add(html), html),
    warn: (message) => warnings.includes(message) || warnings.push(message),
  };
  const content = convertBody(body, ctx);
  const { slug, ...meta } = front;
  const md = `---\n${stringifyYaml(meta, { lineWidth: 0 })}---\n\n${content}\n`;
  return { slug, md, images: [...ctx.images.values()], warnings };
}

/* ---------- sync ---------- */

const inside = (child, parent) => child === parent || child.startsWith(parent + sep);
const tryRm = (p) => {
  try {
    rmSync(p, { recursive: true, force: true });
  } catch {
    /* reported by the caller's own check */
  }
};

export async function syncPosts({ postsDir, attachDir, outDir, publicDir }) {
  for (const own of [outDir, publicDir]) {
    if (!existsSync(join(own, MARKER))) {
      throw new Error(`refusing to sync into ${own}: it has no ${MARKER} file, so it is not a folder this script owns`);
    }
    for (const src of [postsDir, attachDir]) {
      const [a, b] = [realpathSync(own), realpathSync(src)];
      if (inside(a, b) || inside(b, a)) throw new Error(`refusing to sync: ${own} and ${src} overlap`);
    }
  }

  const result = { published: [], skipped: [], warnings: [], removed: [] };
  const posts = new Map();
  const files = readdirSync(postsDir, { withFileTypes: true })
    .filter((d) => d.isFile() && /\.md$/i.test(d.name) && !/^[_.]/.test(d.name))
    .map((d) => d.name)
    .sort((a, b) => (a.normalize('NFC') < b.normalize('NFC') ? -1 : 1));

  // 1. decide what to publish; any problem with a file keeps that post private
  for (const raw of files) {
    const file = raw.normalize('NFC');
    let text;
    try {
      text = readFileSync(join(postsDir, raw), 'utf8');
    } catch (e) {
      result.skipped.push({ file, reason: `could not read the file (${e.code ?? e.message})` });
      continue;
    }
    try {
      const p = preparePost(file, text, { postsDir, attachDir });
      if (posts.has(p.slug)) fail(`slug ${p.slug} is already used by ${posts.get(p.slug).file}`);
      posts.set(p.slug, { ...p, file });
    } catch (e) {
      result.skipped.push({ file, reason: e instanceof PostError ? e.message : `could not convert the post (${e.code ?? e.message})`, ...(e instanceof DraftError ? { draft: e.draft } : {}) });
    }
  }

  // 2. take down everything not kept, before writing anything
  const before = new Set();
  const stuck = new Set();
  const takeDown = (slug, path, remove) => {
    before.add(slug);
    if (posts.has(slug)) return;
    try {
      remove(path);
    } catch (e) {
      stuck.add(slug);
      result.skipped.push({ file: `${slug} (site copy)`, reason: `could not take down ${path} (${e.code ?? e.message}): it may still be live`, takedown: true });
    }
  };
  for (const name of readdirSync(outDir)) {
    if (/\.md$/i.test(name)) takeDown(name.replace(/\.md$/i, ''), join(outDir, name), unlinkSync);
  }
  for (const name of readdirSync(publicDir)) {
    if (!name.startsWith('.')) takeDown(name, join(publicDir, name), (p) => rmSync(p, { recursive: true, force: true }));
  }

  // 3. write the kept posts: images first, then the text; a failure takes down only that post
  for (const [slug, p] of posts) {
    const dir = join(publicDir, slug);
    const target = join(outDir, `${slug}.md`);
    try {
      const names = new Set(p.images.map((i) => i.name));
      // the share image is drawn after the sync (share-images.mjs), which also removes an outdated one
      const has = existsSync(dir) ? readdirSync(dir) : [];
      const keep = has.filter((name) => names.has(name) || SHARE_IMAGE.test(name));
      if (p.images.length === 0 && keep.length === 0) rmSync(dir, { recursive: true, force: true });
      else {
        mkdirSync(dir, { recursive: true });
        for (const name of has) if (!keep.includes(name)) rmSync(join(dir, name), { recursive: true, force: true });
        for (const i of p.images) {
          const path = join(dir, i.name);
          if (!existsSync(path) || !readFileSync(path).equals(i.bytes)) writeFileSync(path, i.bytes);
        }
      }
    } catch (e) {
      tryRm(target);
      tryRm(dir);
      result.skipped.push({ file: p.file, reason: `could not write its images (${e.code ?? e.message})` });
      continue;
    }
    try {
      if (!existsSync(target) || readFileSync(target, 'utf8') !== p.md) writeFileSync(target, p.md);
    } catch (e) {
      tryRm(target);
      tryRm(dir);
      result.skipped.push({ file: p.file, reason: `could not write the post (${e.code ?? e.message})` });
      continue;
    }
    result.published.push(slug);
    for (const message of p.warnings) result.warnings.push({ file: p.file, message });
  }

  result.published.sort();
  result.removed = [...before].filter((s) => !result.published.includes(s) && !stuck.has(s)).sort();
  return result;
}

/* ---------- command ---------- */


async function main() {
  const r = await syncPosts(defaultDirs());
  const { drafts, unclear, errors } = sortSkipped(r.skipped);
  const line = (s) => console.log(s);
  line(`공개할 글 ${r.published.length}개 / Published ${r.published.length} post(s)${r.published.length ? `: ${r.published.join(', ')}` : ''}.`);
  if (drafts.length) line(`초안이라 올리지 않는 글 ${drafts.length}개 / Kept private (draft: true): ${drafts.length}.`);
  for (const u of unclear) line(`올리지 않음, ${u.file}: ${postHint(u)} / Kept private: ${u.reason}`);
  if (r.removed.length) line(`내린 글 / Taken down: ${r.removed.join(', ')}.`);
  for (const w of r.warnings) line(`참고 / Warning, ${w.file}: ${w.message}`);
  for (const e of errors) console.error(`오류 / Error, ${e.file}: ${e.reason} (이 글은 올라가지 않습니다 / not published). ${postHint(e)}`);
  process.exitCode = errors.length ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((e) => {
    console.error(`sync-posts: ${e.message}`);
    process.exitCode = 1;
  });
}
