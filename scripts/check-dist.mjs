/*
  The scan of the built site (dist/) for scripts/check.mjs. Tested in
  check-dist.test.mjs against fixture folders.

  checkDist(distDir, context, {cv, approved, pdf, origin}) -> {errors, warnings, files, pages, weights}
    Every file name, and every file: the text rules of check-rules.mjs (HTML
    text, comments and attribute values, JSON-LD string values, JSON, XML,
    CSS, JS, plain text, the PDF's text and metadata, and a byte scan of
    images, fonts and other binaries), on the text as written and decoded.
    The town is allowed only in an element marked data-cv-field (Entry.astro,
    KeyFacts.astro) whose text is exactly a cv.json place or org, and in the
    CV PDF only on a line that is part of a cv.json "org, place" heading.
    Every HTML page: exactly one h1, lang on <html>, alt on every img, no
    heading level skipped, unique ids, internal links and fragments resolve,
    no request to another origin, every PDF link described as not tagged
    (aria-describedby), the portrait (portrait.*) carries no EXIF, GPS,
    XMP, IPTC, ICC or comment block (image-meta.mjs), HTML + CSS + JS 200KB or less (linked PDFs are not
    page weight), JavaScript 10KB or less (following static and dynamic
    imports; JSON-LD is data, not JavaScript), no on* handler or script URL
    (src/lib/html-guard.ts), JSON-LD that parses and names @context and
    @type, complete citation_* metadata, and an em dash in site prose is a
    warning (posts under /writing/<slug>/ are the client's own text).
    The site: sitemap.xml lists every page under the configured site and
    equals each page's canonical URL; robots.txt names the sitemap (each
    only when the file exists). No .docx anywhere.
    Approved documents (site.approved-documents.json): the listed file must
    match its SHA-256 and be 5MB or less; its text is exempt from the
    generic patterns only; private values count unless acknowledged one by
    one; its metadata may not name an OS or application version, the
    account or a path.
*/
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, posix, relative, sep } from 'node:path';
import { htmlToHast } from 'satteri';
import { pageScriptHazards } from '../src/lib/html-guard.ts';
import { decodeText, excerpt, mask, sanitize, scanBoth, scanText, VALUE_KINDS } from './check-rules.mjs';

const KNOWN_KINDS = new Set(Object.values(VALUE_KINDS));
import { pdfText } from './check-python.mjs';
import { isPortraitPath, portraitErrors } from './image-meta.mjs';

export const ORIGIN = 'https://sinmyungpark.com';
export const PAGE_LIMIT = 200 * 1024;
export const JS_LIMIT = 10 * 1024;
export const APPROVED_LIMIT = 5 * 1024 * 1024;
const AREA = 'Built site';
const TEXT_EXT = new Set(['.html', '.htm', '.json', '.xml', '.txt', '.ris', '.svg', '.css', '.js', '.mjs', '.md', '.webmanifest', '.map', '.csv', '']);
const MARKUP_EXT = new Set(['.html', '.htm', '.xml', '.svg', '.md', '.astro', '.mdx']);
const BLOCK = new Set([
  'html', 'head', 'body', 'main', 'header', 'footer', 'nav', 'section', 'article', 'aside', 'div', 'figure', 'form',
  'p', 'li', 'ul', 'ol', 'dl', 'dt', 'dd', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'caption', 'figcaption',
  'blockquote', 'pre', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'title', 'button', 'label', 'summary', 'details', 'option',
  'address', 'fieldset', 'legend', 'noscript', 'template', 'svg',
]);
const ENTRY_TAGS = new Set(['li', 'article', 'tr', 'section']);
const REQUEST_RELS = new Set(['stylesheet', 'preload', 'modulepreload', 'prefetch', 'preconnect', 'dns-prefetch', 'icon', 'apple-touch-icon', 'manifest', 'prerender', 'mask-icon']);
const SRC_TAGS = new Set(['script', 'img', 'iframe', 'source', 'video', 'audio', 'embed', 'track', 'input', 'frame']);
const FONT_EXT = new Set(['.woff2', '.woff', '.ttf', '.otf', '.eot']);
const PROSE_ATTRS = new Set(['alt', 'title', 'ariaLabel', 'content', 'placeholder']);

/* ---------- cv.json: where the town may appear ---------- */

/** The cv.json strings in which the town may appear: each experience place, org and org_det, and "org, place". */
export function cvAllowedStrings(cv) {
  const fields = new Set();
  const headings = new Set();
  for (const e of [...(cv?.experience ?? []), ...(cv?.earlier ?? []), ...(cv?.assignments ?? [])]) {
    for (const k of ['place', 'org', 'org_det']) if (typeof e[k] === 'string' && e[k].trim()) fields.add(norm(e[k]));
    for (const k of ['org', 'org_det']) if (typeof e[k] === 'string' && typeof e.place === 'string') headings.add(norm(`${e[k]}, ${e.place}`));
  }
  return { fields: [...fields], headings: [...headings] };
}

/** The cv.json strings where the town may appear; {fields: [], headings: [], error} when it does not parse (the error never quotes the file). */
export function loadCv(siteDir) {
  const file = join(siteDir, 'src', 'data', 'cv.json');
  if (!existsSync(file)) return { fields: [], headings: [] };
  try {
    return cvAllowedStrings(JSON.parse(readFileSync(file, 'utf8')));
  } catch {
    return { fields: [], headings: [], error: 'src/data/cv.json does not parse (its content is not shown)' };
  }
}

const norm = (s) => String(s).replace(/\s+/g, ' ').trim();

export function rangesOf(text, strings) {
  const out = [];
  for (const s of strings) {
    if (!s) continue;
    for (let i = text.indexOf(s); i >= 0; i = text.indexOf(s, i + 1)) out.push([i, i + s.length]);
  }
  return out;
}

/** Ranges of PDF text lines that are part of a cv.json "org, place" heading (the CV's entry headers). */
export function pdfHeadingRanges(text, cv) {
  const out = [];
  let at = 0;
  for (const line of text.split('\n')) {
    const t = norm(line.replace(/,\s*$/, ''));
    if (t.length > 3 && cv.headings.some((h) => h.includes(t))) out.push([at, at + line.length]);
    at += line.length + 1;
  }
  return out;
}

/* ---------- files ---------- */

export function walkFiles(dir) {
  const out = [];
  const walk = (d) => {
    for (const name of readdirSync(d).sort()) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else out.push(p);
    }
  };
  walk(dir);
  return out;
}

/** Printable ASCII and UTF-16LE runs of 4 or more characters, like strings(1). */
export function binaryStrings(buf) {
  const runs = [];
  let cur = '';
  for (const b of buf) {
    if (b >= 0x20 && b < 0x7f) cur += String.fromCharCode(b);
    else {
      if (cur.length >= 4) runs.push(cur);
      cur = '';
    }
  }
  if (cur.length >= 4) runs.push(cur);
  cur = '';
  for (let i = 0; i + 1 < buf.length; i += 1) {
    if (buf[i] >= 0x20 && buf[i] < 0x7f && buf[i + 1] === 0) {
      cur += String.fromCharCode(buf[i]);
      i += 1;
    } else {
      if (cur.length >= 4) runs.push(cur);
      cur = '';
    }
  }
  if (cur.length >= 4) runs.push(cur);
  return runs.join('\n');
}

export const isText = (buf) => !buf.includes(0) && Buffer.from(buf.toString('utf8'), 'utf8').equals(buf);
export const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

/** Text rule findings in one unit (as written and decoded), as report entries. */
export function textErrors(area, file, text, c, opts = {}) {
  return scanBoth(text, c, opts, opts.markup).map((f) => ({
    area,
    file,
    where: opts.where ? `${opts.where(f)}${f.decoded ? ' (once decoded)' : ''}` : f.decoded ? 'once decoded' : undefined,
    rule: f.rule,
    label: f.label,
    excerpt: excerpt(f.source, f, c),
  }));
}

const lineAt = (text, index) => text.slice(0, index).split('\n').length;

/** Paragraph units of a text file (blank-line separated), each scanned with its line numbers. */
export function scanParagraphs(area, file, text, c, opts = {}) {
  const out = [];
  const parts = [];
  let start = 0;
  for (const m of text.matchAll(/\n[ \t]*\n/g)) {
    parts.push([start, m.index]);
    start = m.index + m[0].length;
  }
  parts.push([start, text.length]);
  for (const [a, b] of parts) {
    const unit = text.slice(a, b);
    const onPragma = opts.onPragma ? (rule, i) => opts.onPragma(rule, lineAt(text, a + i)) : undefined;
    out.push(...textErrors(area, file, unit, c, { ...opts, onPragma, scopeText: opts.scopeText ?? unit, where: (f) => (f.decoded ? `paragraph at line ${lineAt(text, a)}` : `line ${lineAt(text, a + f.index)}`) }));
  }
  return out;
}

/* ---------- PDFs ---------- */

/** True when the bytes are a PDF (by its header), whatever the file is called and however its streams are encoded. */
export const isPdfBytes = (buf) => buf.subarray(0, 1024).includes(Buffer.from('%PDF-'));

/**
  The findings in what privacy_source.py pdf returns: page text (and the
  text with line-end hyphens joined, for what it alone shows), metadata and
  XMP, link targets, annotations, bookmarks and form fields; a repaired or
  warned-about file is unreadable and an embedded file cannot be inspected
  (both fail closed). opts: {scanOpts, allowTown(text), at(what)}.
*/
export function pdfFindings(area, rel, v, c, { scanOpts = {}, allowTown = () => [], at = (w) => w } = {}) {
  const out = [];
  if (v.repaired || v.warnings) out.push({ area, file: rel, where: at(''), rule: 'pdf-unreadable', label: 'a damaged PDF (the library had to repair it, or warned while reading it): its text cannot be trusted, so rebuild it' });
  if (v.embedded) out.push({ area, file: rel, where: at(''), rule: 'pdf-embedded', label: `a PDF with ${v.embedded} embedded file(s), which cannot be inspected: remove them` });
  const text = String(v.text ?? '');
  const page = textErrors(area, rel, text, c, { ...scanOpts, allowTown: allowTown(text), where: () => at('PDF text') });
  out.push(...page);
  const joined = String(v.dehyphenated ?? '');
  if (joined && joined !== text) {
    const seen = new Set(page.map((e) => e.rule));
    out.push(...textErrors(area, rel, joined, c, { ...scanOpts, allowTown: allowTown(joined), where: () => at('PDF text, hyphens joined') }).filter((e) => !seen.has(e.rule)));
  }
  const extras = (v.extras ?? []).map(String).join('\n');
  if (extras) out.push(...textErrors(area, rel, extras, c, { ...scanOpts, where: () => at('PDF links, annotations, bookmarks and form fields') }));
  const meta = Object.entries(v.metadata ?? {}).filter(([, x]) => typeof x === 'string' && x).map(([k, x]) => `${k}: ${x}`).join('\n') + '\n' + String(v.xmp ?? '');
  out.push(...textErrors(area, rel, meta, c, { ...scanOpts, where: () => at('PDF metadata') }));
  return out;
}

/* ---------- approved documents ---------- */

/**
  site.approved-documents.json: {documents: [{path, sha256, reason, acknowledged?}]}.
  Returns {list, errors}; paths are repository paths under public/.
*/
export function loadApproved(siteDir) {
  const file = join(siteDir, 'site.approved-documents.json');
  if (!existsSync(file)) return { list: [], errors: [] };
  const errors = [];
  let data;
  try {
    data = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return { list: [], errors: ['site.approved-documents.json does not parse'] };
  }
  const list = [];
  for (const [i, d] of (Array.isArray(data?.documents) ? data.documents : []).entries()) {
    const ok = d && typeof d.path === 'string' && /^public\/[^\0]+\.pdf$/i.test(d.path) && !d.path.includes('..')
      && typeof d.sha256 === 'string' && /^[0-9a-f]{64}$/.test(d.sha256) && typeof d.reason === 'string' && d.reason.trim()
      && (d.acknowledged === undefined || (Array.isArray(d.acknowledged) && d.acknowledged.every((k) => typeof k === 'string')));
    const unknown = ok ? (d.acknowledged ?? []).filter((k) => !KNOWN_KINDS.has(k)) : [];
    if (!ok) errors.push(`site.approved-documents.json: entry ${i + 1} needs path (a public/…pdf), sha256 (64 hex), reason, and optional acknowledged: [kinds]`);
    else if (unknown.length) errors.push(`site.approved-documents.json: entry ${i + 1}: unknown acknowledged kind ${unknown.map((k) => `"${k}"`).join(', ')} (known: ${[...KNOWN_KINDS].join(', ')})`);
    else list.push({ ...d, acknowledged: new Set(d.acknowledged ?? []) });
  }
  if (!Array.isArray(data?.documents)) errors.push('site.approved-documents.json: no "documents" list');
  return { list, errors };
}

const VERSIONED = /\b(?:mac\s?os(?:\s?x)?|os\s?x|darwin|windows|win(?:32|64)|linux|ubuntu|quartz\s?pdfcontext|microsoft|word|acrobat|distiller|pdftex|tex\s?live|libreoffice|openoffice|pages|keynote|skia|chrom(?:e|ium)|ghostscript|pymupdf|mupdf|itext|prince|wkhtmltopdf)\b[^\n]*?\d+(?:\.\d+)+|\b(?:mac\s?os|os\s?x|windows|darwin)\b/i;

/** Problems in an approved document's metadata: OS or application versions, account name, paths. */
export function metadataProblems(meta, c) {
  const out = [];
  for (const [k, v] of Object.entries(meta)) {
    if (typeof v !== 'string' || !v) continue;
    if (VERSIONED.test(v)) out.push(`metadata ${k} names an operating system or application version`);
  }
  const text = Object.values(meta).filter((v) => typeof v === 'string').join('\n');
  for (const f of scanText(text, c, { approved: { acknowledged: new Set() } })) {
    if (f.rule === 'account-name' || f.rule === 'local-path' || f.rule === 'vault-name') out.push(`metadata holds ${f.label}`);
  }
  return [...new Set(out)];
}

/** Hash, size and metadata of one approved document: errors as report entries. */
export function approvedErrors(area, rel, buf, entry, c, meta) {
  const out = [];
  const err = (rule, label) => out.push({ area, file: rel, rule, label });
  if (sha256(buf) !== entry.sha256) err('approved-hash', `an approved document whose SHA-256 does not match site.approved-documents.json: approve the new version or restore the file`);
  if (buf.length > APPROVED_LIMIT) err('approved-size', `an approved document of ${(buf.length / 1024 / 1024).toFixed(1)}MB, over 5MB`);
  if (meta) for (const p of metadataProblems(meta, c)) err('approved-metadata', p);
  return out;
}

/* ---------- HTML ---------- */

const classes = (node) => {
  const v = node.properties?.className;
  return Array.isArray(v) ? v.map(String) : typeof v === 'string' ? v.split(/\s+/) : [];
};

/** Text units of a page: [{kind, tag, text, prose, cvField, scope}] (kind: text, script, style, attr, comment, ldjson). */
function htmlUnits(tree) {
  const units = [];
  const walk = (node, unit, prose, scope) => {
    if (node.type === 'text') {
      unit.text += node.value;
      scope.text += node.value;
      return;
    }
    if (node.type === 'comment') {
      units.push({ kind: 'comment', tag: '!--', text: node.value ?? '', prose: false, scope });
      return;
    }
    if (node.type !== 'element' && node.type !== 'root') return;
    const tag = node.tagName ?? '';
    const p = node.properties ?? {};
    const inProse = prose || classes(node).some((k) => k === 'prose' || k === 'post');
    for (const [name, value] of Object.entries(p)) {
      const v = Array.isArray(value) ? value.join(' ') : value;
      if (typeof v === 'string' && v.trim()) units.push({ kind: 'attr', tag, name, text: v, prose: inProse, scope: { text: v } });
    }
    const type = String(p.type ?? '').toLowerCase();
    if (tag === 'script' && type === 'application/ld+json') {
      units.push({ kind: 'ldjson', tag, text: textOf(node), prose: false, scope: { text: '' } });
      return;
    }
    // the scope of an entry: an outermost li, article or tr, else the section (nested lists stay in their entry)
    const ownScope = ENTRY_TAGS.has(tag) && (scope.tag === 'root' || scope.tag === 'section' || tag === 'section') ? { text: '', tag } : scope;
    let own = unit;
    if (tag === 'script' || tag === 'style') own = { kind: tag, tag, text: '', prose: false, scope: ownScope };
    else if (p.dataCvField !== undefined) own = { kind: 'text', tag, text: '', prose: inProse, cvField: String(p.dataCvField), scope: ownScope };
    else if (node.type === 'root' || BLOCK.has(tag)) own = { kind: 'text', tag, text: '', prose: inProse, scope: ownScope };
    if (own !== unit) units.push(own);
    if (tag === 'br') unit.text += ' ';
    for (const child of node.children ?? []) walk(child, own, inProse, ownScope);
    if (ownScope !== scope) scope.text += ownScope.text;
  };
  const rootScope = { text: '', tag: 'root' };
  walk(tree, { kind: 'text', tag: '', text: '', prose: false, scope: rootScope }, false, rootScope);
  return units.filter((u) => u.text.trim());
}

function elements(tree) {
  const out = [];
  const walk = (node, parents) => {
    if (node.type === 'element') out.push({ node, parents });
    for (const child of node.children ?? []) walk(child, node.type === 'element' ? [...parents, node] : parents);
  };
  walk(tree, []);
  return out;
}

const textOf = (node) => (node.type === 'text' ? node.value : (node.children ?? []).map(textOf).join(''));
const originOf = (u) => {
  try {
    return new URL(u.trim().startsWith('//') ? `https:${u.trim()}` : u.trim()).origin;
  } catch {
    return '';
  }
};
const isExternal = (u) => /^(?:https?:)?\/\//i.test(u.trim());

function cssUrls(css) {
  const out = [];
  for (const m of css.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi)) out.push(m[2]);
  for (const m of css.matchAll(/@import\s+(['"])([^'"]+)\1/gi)) out.push(m[2]);
  return out;
}

/** Module specifiers a script loads: static imports, re-exports and dynamic import() with a string. */
export function jsImports(js) {
  const out = new Set();
  for (const m of js.matchAll(/\bimport\s*(?:[\w*{}\s,$]+\s*from\s*)?(['"])([^'"]+)\1/g)) out.add(m[2]);
  for (const m of js.matchAll(/\bexport\s*[\w*{}\s,$]*\s*from\s*(['"])([^'"]+)\1/g)) out.add(m[2]);
  for (const m of js.matchAll(/\bimport\s*\(\s*(['"`])([^'"`]+)\1\s*\)/g)) out.add(m[2]);
  return [...out];
}

/** The file a site URL path points to, or null: /a/ -> a/index.html, /a -> a or a/index.html. */
function resolveTarget(distDir, pathname) {
  let p;
  try {
    p = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  const rel = p.replace(/^\/+/, '');
  const candidates = p.endsWith('/') ? [join(rel, 'index.html')] : [rel, join(rel, 'index.html'), `${rel}.html`];
  for (const c of candidates) {
    const full = join(distDir, c);
    if (full.startsWith(distDir) && existsSync(full) && statSync(full).isFile()) return full;
  }
  return null;
}

function idsOf(file, cache) {
  if (!cache.has(file)) {
    const ids = new Set();
    if (/\.html?$/.test(file)) {
      for (const { node } of elements(htmlToHast(readFileSync(file, 'utf8'), { fragment: false }))) {
        if (node.properties?.id) ids.add(String(node.properties.id));
        if (node.tagName === 'a' && node.properties?.name) ids.add(String(node.properties.name));
      }
    }
    cache.set(file, ids);
  }
  return cache.get(file);
}

/** String values of a JSON value, for the text rules. */
const jsonStrings = (v) => (typeof v === 'string' ? [v] : Array.isArray(v) ? v.flatMap(jsonStrings) : v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => [k, ...jsonStrings(x)]) : []);

function checkPage(distDir, rel, html, c, opts, idCache) {
  const errors = [];
  const warnings = [];
  const err = (rule, label, ex = '') => errors.push({ area: AREA, file: rel, rule, label, excerpt: ex ? sanitize(ex, c) : '' });
  const tree = htmlToHast(html, { fragment: false });
  const all = elements(tree);
  const origin = new URL(opts.origin).origin;
  const pageUrl = new URL(`/${rel.replace(/index\.html$/, '')}`, opts.origin);
  const post = /^writing\/[^/]+\/index\.html$/.test(rel);

  // privacy text rules
  for (const u of htmlUnits(tree)) {
    const where = () => (u.kind === 'attr' ? `${u.name} attribute of <${u.tag}>` : u.kind === 'comment' ? 'HTML comment' : u.kind === 'ldjson' ? 'JSON-LD' : `<${u.tag}> ${u.kind === 'text' ? 'text' : u.kind}`);
    if (u.kind === 'ldjson') {
      let data;
      try {
        data = JSON.parse(u.text);
      } catch {
        err('json-ld', 'a JSON-LD block does not parse as JSON');
        continue;
      }
      const typed = (x) => x && typeof x === 'object' && ('@type' in x || (Array.isArray(x['@graph']) && x['@graph'].every((g) => g && typeof g === 'object' && '@type' in g)));
      const ok = Array.isArray(data) ? data.length > 0 && data.every((x) => typed(x) && '@context' in x) : typed(data) && '@context' in data;
      if (!ok) err('json-ld', 'a JSON-LD block without @context and @type');
      for (const s of jsonStrings(data)) errors.push(...textErrors(AREA, rel, s, c, { where }));
      continue;
    }
    const allow = u.cvField && !u.prose && opts.cv.fields.includes(norm(u.text)) ? [[0, u.text.length]] : [];
    // an attribute value: entities are decoded by the parser, %xx (a tel: or a query string) here
    const markup = u.kind === 'attr' ? 'attr' : undefined;
    errors.push(...textErrors(AREA, rel, u.text, c, { markup, allowTown: allow, decodedAllowTown: allow.length ? [[0, decodeText(u.text, markup).length]] : [], scopeText: u.kind === 'text' && u.scope && u.scope.tag !== 'root' ? u.scope.text : u.text, where }));
    const proseUnit = u.kind === 'text' || (u.kind === 'attr' && PROSE_ATTRS.has(u.name));
    if (!post && proseUnit && u.text.includes('—')) {
      const i = u.text.indexOf('—');
      warnings.push({ area: AREA, file: rel, rule: 'em-dash', label: 'an em dash in site-authored prose', excerpt: sanitize(norm(u.text.slice(Math.max(0, i - 40), i + 40)), c) });
    }
  }

  // structure
  const htmlEl = all.find((e) => e.node.tagName === 'html')?.node;
  if (!htmlEl?.properties?.lang || !String(htmlEl.properties.lang).trim()) err('html-lang', '<html> has no lang attribute');
  const h1s = all.filter((e) => e.node.tagName === 'h1').length;
  if (h1s !== 1) err('one-h1', `${h1s} <h1> elements on the page, expected exactly one`);
  let prev = 0;
  for (const { node } of all) {
    const m = /^h([1-6])$/.exec(node.tagName ?? '');
    if (!m) continue;
    const level = Number(m[1]);
    if (level > prev + 1) err('heading-order', `<h${level}> follows ${prev ? `<h${prev}>` : 'the start of the page'}: a level is skipped`, norm(textOf(node)).slice(0, 60));
    prev = level;
  }
  const seen = new Map();
  for (const { node } of all) {
    const id = node.properties?.id;
    if (id === undefined || id === null || id === '') continue;
    seen.set(String(id), (seen.get(String(id)) ?? 0) + 1);
  }
  for (const [id, n] of seen) if (n > 1) err('duplicate-id', `id "${id}" is used ${n} times`);
  for (const { node } of all) {
    if (node.tagName === 'img' && !Object.hasOwn(node.properties ?? {}, 'alt')) err('img-alt', '<img> without an alt attribute', String(node.properties?.src ?? ''));
  }
  // a PDF is not tagged unless said otherwise: every link to a PDF says so to assistive technology
  for (const { node } of all) {
    const href = String(node.properties?.href ?? '');
    if (node.tagName !== 'a' || !/\.pdf(?:[?#]|$)/i.test(href)) continue;
    const ref = node.properties?.ariaDescribedBy;
    const ids = (Array.isArray(ref) ? ref : String(ref ?? '').split(/\s+/)).map(String).filter(Boolean);
    const notes = ids.map((id) => all.find((e) => e.node.properties?.id === id)?.node).filter(Boolean);
    if (!notes.length || !notes.some((n) => /not tagged/i.test(textOf(n)))) err('pdf-note', 'a link to a PDF without an aria-describedby note that the PDF is not tagged', href);
  }
  for (const problem of pageScriptHazards(html)) err('script-handler', problem.replace(/"[^"]*"/, '"…"'));

  // citation metadata (Google Scholar): complete when present
  const metas = new Map();
  for (const { node } of all) {
    if (node.tagName !== 'meta') continue;
    const name = String(node.properties?.name ?? '').toLowerCase();
    if (name.startsWith('citation_')) metas.set(name, [...(metas.get(name) ?? []), String(node.properties?.content ?? '')]);
  }
  if (metas.size) {
    for (const need of ['citation_title', 'citation_author', 'citation_publication_date']) {
      if (!(metas.get(need) ?? []).some((v) => v.trim())) err('citation-meta', `citation_* metadata without ${need}`);
    }
    for (const v of metas.get('citation_pdf_url') ?? []) {
      let url;
      try {
        url = new URL(v);
      } catch {
        err('citation-meta', 'citation_pdf_url is not an absolute URL', v);
        continue;
      }
      const target = url.origin === origin ? resolveTarget(distDir, url.pathname) : null;
      if (!target) err('citation-meta', 'citation_pdf_url does not point to a file in the built site', v);
      else if (dirname(relative(distDir, target)) !== dirname(rel)) err('citation-meta', 'citation_pdf_url is not in the same directory as the page', v);
    }
  }

  // links, requests and weight
  let canonical = null;
  let cssBytes = 0;
  const jsFiles = new Set();
  let jsInline = 0;
  const externalSeen = new Map();
  const external = { add: (label, url = '') => externalSeen.set(label + url, { label, origin: originOf(url) }) };
  const linkedCss = new Set();
  const checkLink = (value, what) => {
    const v = String(value).trim();
    if (!v || v.startsWith('mailto:') || v === '#') return;
    let url;
    try {
      url = new URL(v, pageUrl);
    } catch {
      err('broken-link', `${what} does not parse`, v);
      return;
    }
    if (url.origin !== origin) return;
    const target = resolveTarget(distDir, url.pathname);
    if (!target) {
      err('broken-link', `${what} points to a page or file that does not exist`, v);
      return;
    }
    if (url.hash && url.hash.length > 1) {
      const frag = decodeURIComponent(url.hash.slice(1));
      if (!idsOf(target, idCache).has(frag)) err('broken-link', `${what} points to a fragment that does not exist`, v);
    }
    return target;
  };
  const followJs = (file) => {
    if (jsFiles.has(file) || !existsSync(file)) return;
    jsFiles.add(file);
    const base = new URL(`/${relative(distDir, file).split(sep).join('/')}`, opts.origin);
    for (const spec of jsImports(readFileSync(file, 'utf8'))) followSpec(spec, base);
  };
  const followSpec = (spec, base) => {
    if (isExternal(spec)) {
      external.add('a script import from another origin', spec);
      return;
    }
    if (!/^(?:\.{0,2}\/)/.test(spec)) return; // bare specifiers do not load in a browser
    const url = new URL(spec, base);
    if (url.origin !== origin) return;
    const target = resolveTarget(distDir, url.pathname);
    if (!target) err('broken-link', 'a script import points to a file that does not exist', spec);
    else followJs(target);
  };
  for (const { node } of all) {
    const tag = node.tagName;
    const p = node.properties ?? {};
    if ((tag === 'a' || tag === 'area') && p.href !== undefined) checkLink(p.href, `link <${tag} href>`);
    if (tag === 'link' && p.href !== undefined) {
      const rels = (Array.isArray(p.rel) ? p.rel : String(p.rel ?? '').split(/\s+/)).map((r) => String(r).toLowerCase());
      if (rels.includes('canonical')) canonical = String(p.href);
      const requested = rels.some((r) => REQUEST_RELS.has(r));
      if (requested && isExternal(String(p.href))) external.add(`<link rel="${rels.join(' ')}"> to another origin`, String(p.href));
      else {
        const target = checkLink(p.href, `<link rel="${rels.join(' ')}">`);
        if (target && rels.includes('stylesheet')) linkedCss.add(target);
        if (target && rels.includes('modulepreload')) followJs(target);
      }
    }
    if (SRC_TAGS.has(tag)) {
      for (const attr of ['src', 'poster', 'data']) {
        if (p[attr] === undefined) continue;
        if (isExternal(String(p[attr]))) external.add(`<${tag} ${attr}> to another origin`, String(p[attr]));
        else {
          const target = checkLink(p[attr], `<${tag} ${attr}>`);
          if (target && tag === 'script') followJs(target);
        }
      }
      for (const attr of ['srcSet', 'srcset']) {
        if (p[attr] === undefined) continue;
        const list = Array.isArray(p[attr]) ? p[attr] : String(p[attr]).split(',');
        for (const item of list) if (isExternal(String(item).trim().split(/\s+/)[0])) external.add(`<${tag} srcset> to another origin`, String(item).trim().split(/\s+/)[0]);
      }
    }
    if (tag === 'object' && p.data && isExternal(String(p.data))) external.add('<object data> to another origin', String(p.data));
    if (tag === 'style') {
      for (const u of cssUrls(textOf(node))) if (isExternal(u)) external.add('a <style> url() or @import to another origin', u);
    }
    if (typeof p.style === 'string') {
      for (const u of cssUrls(p.style)) if (isExternal(u)) external.add('a style attribute url() to another origin', u);
    }
    if (tag === 'script' && p.src === undefined) {
      const type = String(p.type ?? '').toLowerCase();
      if (!type || type === 'module' || type.includes('javascript')) {
        const js = textOf(node);
        jsInline += Buffer.byteLength(js);
        for (const spec of jsImports(js)) followSpec(spec, pageUrl);
      }
    }
  }
  for (const file of linkedCss) {
    const css = readFileSync(file, 'utf8');
    cssBytes += Buffer.byteLength(css);
    for (const u of cssUrls(css)) if (isExternal(u)) external.add(`${relative(distDir, file).split(sep).join('/')}: url() or @import to another origin`, u);
  }
  for (const e of externalSeen.values()) err('external-request', e.label, e.origin);
  const jsBytes = jsInline + [...jsFiles].reduce((n, f) => n + statSync(f).size, 0);
  const total = Buffer.byteLength(html) + cssBytes + jsBytes;
  if (total > PAGE_LIMIT) err('page-weight', `HTML + CSS + JS is ${(total / 1024).toFixed(1)}KB, over ${PAGE_LIMIT / 1024}KB`);
  if (jsBytes > JS_LIMIT) err('js-weight', `JavaScript is ${(jsBytes / 1024).toFixed(1)}KB, over ${JS_LIMIT / 1024}KB`);
  return { errors, warnings, weight: { total, js: jsBytes }, canonical, url: pageUrl.href };
}

/* ---------- the site: sitemap, canonical URLs, robots.txt ---------- */

function locsOf(xml) {
  return [...xml.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g)].map((m) => m[1].replace(/&amp;/g, '&'));
}

function siteChecks(distDir, pages, opts) {
  const errors = [];
  const err = (file, rule, label, ex = '') => errors.push({ area: AREA, file, rule, label, excerpt: ex });
  const origin = new URL(opts.origin);
  const under = (u) => {
    try {
      const x = new URL(u);
      return x.origin === origin.origin && x.pathname.startsWith(origin.pathname.replace(/\/?$/, '/'));
    } catch {
      return false;
    }
  };
  for (const [rel, p] of Object.entries(pages)) {
    if (p.canonical === null) continue;
    if (!/^https?:\/\//.test(p.canonical) || !under(p.canonical)) err(rel, 'canonical', 'the canonical URL is not absolute under the configured site', p.canonical);
  }
  // sitemap.xml, or Astro's sitemap-index.xml with its parts
  let sitemapFile = ['sitemap.xml', 'sitemap-index.xml'].find((f) => existsSync(join(distDir, f)));
  if (sitemapFile) {
    const urls = new Set();
    const read = (file, depth) => {
      const xml = readFileSync(join(distDir, file), 'utf8');
      for (const loc of locsOf(xml)) {
        if (/<sitemapindex/.test(xml) && depth < 2) {
          const path = new URL(loc).pathname.replace(/^\//, '');
          if (existsSync(join(distDir, path))) read(path, depth + 1);
          else err(file, 'sitemap', 'the sitemap index names a sitemap that does not exist', loc);
        } else urls.add(loc);
      }
    };
    read(sitemapFile, 0);
    for (const u of urls) if (!under(u)) err(sitemapFile, 'sitemap', 'a sitemap URL is not under the configured site', u);
    for (const [rel, p] of Object.entries(pages)) {
      if (/^404(?:\.html|\/index\.html)$/.test(rel)) continue;
      if (!urls.has(p.url)) err(rel, 'sitemap', 'the page is not in the sitemap', p.url);
      if (p.canonical !== null && p.canonical !== p.url) err(rel, 'canonical', 'the canonical URL differs from the page URL in the sitemap', p.canonical);
    }
  }
  if (existsSync(join(distDir, 'robots.txt'))) {
    const robots = readFileSync(join(distDir, 'robots.txt'), 'utf8');
    const named = [...robots.matchAll(/^\s*sitemap:\s*(\S+)/gim)].map((m) => m[1]);
    if (!named.length) err('robots.txt', 'robots', 'robots.txt does not name the sitemap');
    for (const u of named) {
      const path = (() => {
        try {
          return new URL(u).pathname.replace(/^\//, '');
        } catch {
          return null;
        }
      })();
      if (!under(u) || !path || !existsSync(join(distDir, path))) err('robots.txt', 'robots', 'robots.txt names a sitemap that is not in the built site', u);
    }
  }
  return errors;
}

/* ---------- the whole folder ---------- */

export async function checkDist(distDir, c, opts = {}) {
  const o = { origin: ORIGIN, cv: { fields: [], headings: [] }, approved: [], pdf: true, ...opts };
  const errors = [];
  const warnings = [];
  const weights = {};
  const pages = {};
  const idCache = new Map();
  const files = walkFiles(distDir);
  const approvedByDist = new Map(o.approved.map((d) => [d.path.replace(/^public\//, ''), d]));
  for (const file of files) {
    const rel = relative(distDir, file).split(sep).join(posix.sep);
    const ext = extname(file).toLowerCase();
    const buf = readFileSync(file);
    const approved = approvedByDist.get(rel);
    errors.push(...textErrors(AREA, rel, rel, c, { where: () => 'file name' }));
    if (ext === '.docx') errors.push({ area: AREA, file: rel, rule: 'docx', label: 'a Word file in the built site' });
    if (isPortraitPath(rel)) errors.push(...portraitErrors(AREA, rel, buf));
    if (posix.basename(rel) === '.sync-posts-owned') errors.push({ area: AREA, file: rel, rule: 'tool-marker', label: 'the post sync\'s folder marker is in the built site (astro.config.mjs removes it after the build)' });
    if (ext === '.html' || ext === '.htm') {
      const r = checkPage(distDir, rel, buf.toString('utf8'), c, o, idCache);
      errors.push(...r.errors);
      warnings.push(...r.warnings);
      weights[rel] = r.weight;
      pages[rel] = { canonical: r.canonical, url: r.url };
    } else if (ext === '.pdf' || isPdfBytes(buf)) {
      const scanOpts = approved ? { approved: { acknowledged: approved.acknowledged } } : {};
      let meta = null;
      if (o.pdf) {
        const r = pdfText(file);
        if (!r.ok) errors.push({ area: AREA, file: rel, rule: 'pdf-unreadable', label: `the PDF text could not be read: ${r.reason}` });
        else {
          errors.push(...pdfFindings(AREA, rel, r.value, c, { scanOpts, allowTown: (t) => (approved ? [] : pdfHeadingRanges(t, o.cv)) }));
          meta = { ...r.value.metadata, xmp: r.value.xmp };
        }
      }
      if (approved) errors.push(...approvedErrors(AREA, rel, buf, approved, c, meta));
      errors.push(...textErrors(AREA, rel, binaryStrings(buf), c, { ...scanOpts, where: () => 'bytes of the file' }));
    } else if (TEXT_EXT.has(ext) && isText(buf)) {
      errors.push(...scanParagraphs(AREA, rel, buf.toString('utf8'), c, { markup: MARKUP_EXT.has(ext) }));
    } else {
      // Fonts are compressed glyph data: only private values and paths are looked for there,
      // since short words turn up by chance. Images get every rule (metadata text).
      const font = FONT_EXT.has(ext);
      errors.push(...textErrors(AREA, rel, binaryStrings(buf), c, { where: () => 'bytes of the file (metadata)', generic: !font, flagRules: !font }));
    }
  }
  for (const [path, d] of approvedByDist) {
    if (!files.some((f) => relative(distDir, f).split(sep).join('/') === path)) errors.push({ area: AREA, file: path, rule: 'approved-missing', label: `listed in site.approved-documents.json (${d.path}) but not in the built site` });
  }
  errors.push(...siteChecks(distDir, pages, o));
  return { errors: dedupe(errors), warnings: dedupe(warnings), files: files.length, pages: Object.keys(pages).length, weights };
}

export function dedupe(list) {
  const seen = new Set();
  return list.filter((e) => {
    const k = JSON.stringify([e.area, e.file, e.where, e.rule, e.label, e.excerpt]);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export { mask, MARKUP_EXT };
