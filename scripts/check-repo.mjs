/*
  The scan of the repository for scripts/check.mjs (also `npm run check:repo`,
  fast enough for a pre-push hook). Tested in check-repo.test.mjs.

  checkRepo(repoDir, context, {approved}) -> {errors, warnings, files, staged, pragma}
    Every file git tracks, every untracked file git would add (not ignored),
    and the staged version of every file whose index entry differs from the
    working tree: file names, text files by content (as written and
    decoded), binary files by a byte scan, with the text rules of
    check-rules.mjs; the portrait (public/portrait.*) may carry no EXIF,
    GPS, XMP, IPTC, ICC or comment block (image-meta.mjs), in history too.
    The town is allowed only in a place, org or org_det
    field of src/data/cv.json (each field scanned alone). Flag-gated words
    count only in site content (src/data, src/content, src/pages,
    src/components, src/layouts, public). The allow pragma counts in test and
    fixture files only, is an error in src/, public/ and Markdown, and every
    use is listed. An em dash in src/content/prose is a warning.

  checkHistory(repoDir, context, {revs, approved, cv}) -> {errors, commits, blobs, tags}
    The same rules on every blob, path, commit message and commit identity
    reachable from `revs` (every ref, a pushed range, or one ref), and on
    every annotated tag object (name, tagger and message). An identity git
    made up from the machine (.local, .lan, .home, "(none)") is an error, and
    so is a file version over 50MB (it is not scanned).

  Compressed files, everywhere (working tree, index, history): a PDF is
  scanned by its extracted text and metadata (pymupdf, through a temporary
  file) as well as its bytes, the town allowed only on a line of a cv.json
  "org, place" heading; the rules of an approved document apply only to the
  blob whose SHA-256 is the registered one. An archive or office file (zip,
  docx and the like, gzip, 7z, rar, bzip2, xz, tar) cannot be inspected and
  is an error.

  checkHygiene(repoDir, context, {posts, pdfCheck, config, python}) -> {errors, warnings, checks}
    site.local.json and site.private-terms.json git-ignored and not tracked; posts only as the sync
    writes them from draft: false posts; no .docx; mockups/ and .superpowers/
    not tracked; the committed CV PDF passes scripts/check_public_cv.py.
*/
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, relative, sep } from 'node:path';
import { approvedErrors, binaryStrings, isPdfBytes, isText, MARKUP_EXT, pdfFindings, pdfHeadingRanges, sha256, textErrors } from './check-dist.mjs';
import { PRAGMA, sanitize } from './check-rules.mjs';
import { cvPython, pdfText, SITE } from './check-python.mjs';
import { isPortraitPath, portraitErrors } from './image-meta.mjs';

const AREA = 'Repository';
const HISTORY = 'History';
const HYGIENE = 'Hygiene';
const FONT_EXT = new Set(['.woff2', '.woff', '.ttf', '.otf', '.eot']);
const CONTENT = /^(src\/(data|content|pages|components|layouts)\/|public\/)/;
export const PDF_PATH = 'public/cv/Sinmyung-Park-CV.pdf';

/** Test and fixture files: the only place the pragma counts. */
export const isTestFile = (rel) => /(?:^|\/)[^/]+\.test\.[cm]?[jt]sx?$|(?:^|\/)test_[^/]+\.py$|(?:^|\/)fixtures?\/|(?:^|\/)check-fixtures\.mjs$/.test(rel);
/** Where the pragma is not allowed at all: site sources, public files and Markdown. */
const PRAGMA_FORBIDDEN = (rel) => /^(?:src|public)\//.test(rel) || /\.(?:md|mdx)$/i.test(rel);

/**
  Every git command of the gate sees the real objects: replace refs and grafts
  are ignored (they can hide commits that a push still sends), and the
  presence of either is an error of its own (checkHistory).
*/
export const GIT_ENV = { ...process.env, GIT_NO_REPLACE_OBJECTS: '1', GIT_GRAFT_FILE: '/dev/null/no-grafts' };
const git = (dir, args, opts = {}) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, env: GIT_ENV, stdio: ['pipe', 'pipe', 'pipe'], ...opts });
const list = (out) => out.split('\0').filter(Boolean);

export function trackedFiles(dir) {
  return list(git(dir, ['ls-files', '-z']));
}

export function addableFiles(dir) {
  return list(git(dir, ['ls-files', '-z', '--others', '--exclude-standard']));
}

/** cv.json as fields: each string scanned alone, the town allowed only in a place, org or org_det; terms scoped to the entry. */
function cvFields(text) {
  const cv = JSON.parse(text);
  const out = [];
  const strings = (v) => (typeof v === 'string' ? [v] : Array.isArray(v) ? v.flatMap(strings) : v && typeof v === 'object' ? Object.values(v).flatMap(strings) : []);
  const lineOf = (s) => {
    const i = text.indexOf(JSON.stringify(s).slice(1, -1));
    return i < 0 ? undefined : text.slice(0, i).split('\n').length;
  };
  const walkEntry = (item, place) => {
    const scope = strings(item).join('\n');
    const visit = (v, key) => {
      if (typeof v === 'string') out.push({ text: v, scope, allowTown: place && ['place', 'org', 'org_det'].includes(key), line: lineOf(v) });
      else if (Array.isArray(v)) v.forEach((x) => visit(x, key));
      else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) visit(x, k);
    };
    visit(item, null);
  };
  for (const [key, value] of Object.entries(cv)) {
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item && typeof item === 'object' && !Array.isArray(item) && Array.isArray(item.items)) {
        item.items.forEach((sub) => walkEntry(sub, false));
        walkEntry({ ...item, items: [] }, false);
      } else walkEntry(item, key === 'experience' || key === 'earlier' || key === 'assignments');
    }
  }
  return out;
}

const ARCHIVE_EXT = new Set(['.zip', '.docx', '.docm', '.dotx', '.xlsx', '.xlsm', '.pptx', '.odt', '.ods', '.odp', '.epub', '.jar', '.apk', '.gz', '.tgz', '.tar', '.7z', '.rar', '.bz2', '.xz', '.zst', '.cab', '.pages', '.key', '.numbers']);
const ARCHIVE_MAGIC = [[0x50, 0x4b, 0x03, 0x04], [0x50, 0x4b, 0x05, 0x06], [0x1f, 0x8b], [0x37, 0x7a, 0xbc, 0xaf], [0x52, 0x61, 0x72, 0x21], [0x42, 0x5a, 0x68], [0xfd, 0x37, 0x7a, 0x58, 0x5a], [0x28, 0xb5, 0x2f, 0xfd], [0x4d, 0x53, 0x43, 0x46]];
const isArchive = (ext, buf) => ARCHIVE_EXT.has(ext) || ARCHIVE_MAGIC.some((m) => m.every((b, i) => buf[i] === b)) || (buf.length > 262 && buf.toString('latin1', 257, 262) === 'ustar');
const isPdf = (ext, buf) => ext === '.pdf' || isPdfBytes(buf);

/** {ok, text, meta} of a PDF held in memory, read through a temporary file; cached by content. */
const pdfCache = new Map();
function pdfOf(buf) {
  const key = sha256(buf);
  if (!pdfCache.has(key)) {
    const tmp = mkdtempSync(join(tmpdir(), 'check-blob-'));
    try {
      const file = join(tmp, 'blob.pdf');
      writeFileSync(file, buf);
      const r = pdfText(file);
      pdfCache.set(key, r.ok ? { ok: true, value: r.value } : { ok: false, reason: r.reason });
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }
  return pdfCache.get(key);
}

/** The extracted text and metadata of a PDF blob, with the rules: errors as report entries. */
function pdfErrors(area, rel, buf, c, { scanOpts, cv, at }) {
  const r = pdfOf(buf);
  if (!r.ok) return [{ area, file: rel, where: at(''), rule: 'pdf-unreadable', label: `the PDF text could not be read: ${sanitize(r.reason, c)}` }];
  return pdfFindings(area, rel, r.value, c, { scanOpts, allowTown: (t) => (scanOpts.approved ? [] : pdfHeadingRanges(t, cv)), at: (w) => at(w) });
}

/**
  The text rules on one file's content (working tree, index or a blob from
  history). Returns {errors, warnings, pragmaUses: [line]}.
*/
export function scanBlob(rel, buf, c, { area = AREA, approved = [], where = '', cv = { fields: [], headings: [] } } = {}) {
  const errors = [];
  const warnings = [];
  const pragmaUses = [];
  const ext = extname(rel).toLowerCase();
  const at = (w) => [where, w].filter(Boolean).join(', ');
  errors.push(...textErrors(area, rel, rel, c, { where: () => at('file name') }));
  if (isPortraitPath(rel)) errors.push(...portraitErrors(area, rel, buf, at('')));
  const doc = approved.find((d) => d.path === rel);
  if (doc) {
    if (area === AREA) errors.push(...approvedErrors(area, rel, buf, doc, c, null));
    if (sha256(buf) === doc.sha256) {
      const scanOpts = { approved: { acknowledged: doc.acknowledged } };
      errors.push(...textErrors(area, rel, binaryStrings(buf), c, { ...scanOpts, where: () => at('bytes of an approved document') }));
      errors.push(...pdfErrors(area, rel, buf, c, { scanOpts, cv, at }));
      return { errors, warnings, pragmaUses };
    }
  }
  if (isArchive(ext, buf)) {
    errors.push({ area, file: rel, where: at(''), rule: 'archive', label: 'an archive or office file: its compressed content cannot be inspected, so it may not be in the repository or its history' });
    return { errors, warnings, pragmaUses };
  }
  const font = FONT_EXT.has(ext);
  const opts = {
    pragma: isTestFile(rel) && !PRAGMA_FORBIDDEN(rel),
    onPragma: (rule, line) => pragmaUses.push(line),
    flagRules: CONTENT.test(rel) && !font,
    generic: !font,
    markup: MARKUP_EXT.has(ext),
  };
  // a PDF first, by its header: one saved with ASCII-armoured streams looks like text
  if (isPdf(ext, buf) || !isText(buf)) {
    errors.push(...textErrors(area, rel, binaryStrings(buf), c, { ...opts, pragma: false, onPragma: undefined, where: () => at('bytes of the file') }));
    if (isPdf(ext, buf)) errors.push(...pdfErrors(area, rel, buf, c, { scanOpts: { flagRules: opts.flagRules }, cv, at }));
    return { errors, warnings, pragmaUses };
  }
  const text = buf.toString('utf8');
  if (text.includes(PRAGMA) && PRAGMA_FORBIDDEN(rel)) {
    text.split('\n').forEach((l, i) => {
      if (l.includes(PRAGMA)) errors.push({ area, file: rel, where: at(`line ${i + 1}`), rule: 'pragma-misuse', label: 'the allow pragma is for test and fixture files only, never in src/, public/ or Markdown' });
    });
  }
  if (/(?:^|\/)cv\.json$/.test(rel) && rel.startsWith('src/data/')) {
    let fields;
    try {
      fields = cvFields(text);
    } catch {
      errors.push({ area, file: rel, where, rule: 'cv-json', label: 'cv.json does not parse' });
      return { errors, warnings, pragmaUses };
    }
    for (const f of fields) {
      errors.push(...textErrors(area, rel, f.text, c, { ...opts, pragma: false, allowTown: f.allowTown ? [[0, f.text.length]] : [], scopeText: f.scope, where: () => at(f.line ? `line ${f.line}` : '') }));
    }
  } else {
    const lineAt = (i) => text.slice(0, i).split('\n').length;
    const sections = /\.(?:md|mdx)$/i.test(rel);
    const scopeOf = (unit, a) => {
      if (!sections) return unit;
      const before = text.slice(0, a);
      const start = Math.max(0, before.search(/(?:^|\n)#{1,6} [^\n]*$/) >= 0 ? before.lastIndexOf('\n#') + 1 : 0);
      const next = text.slice(a).search(/\n#{1,6} /);
      return text.slice(start, next < 0 ? text.length : a + next);
    };
    const parts = [];
    let start = 0;
    for (const m of text.matchAll(/\n[ \t]*\n/g)) {
      parts.push([start, m.index]);
      start = m.index + m[0].length;
    }
    parts.push([start, text.length]);
    for (const [a, b] of parts) {
      const unit = text.slice(a, b);
      errors.push(...textErrors(area, rel, unit, c, {
        ...opts,
        scopeText: scopeOf(unit, a),
        onPragma: (rule, i) => pragmaUses.push(lineAt(a + i)),
        where: (f) => at(f.decoded ? `paragraph at line ${lineAt(a)}` : `line ${lineAt(a + f.index)}`),
      }));
    }
  }
  if (/^src\/content\/prose\//.test(rel) && text.includes('—')) {
    text.split('\n').forEach((l, i) => {
      if (l.includes('—')) {
        const x = l.indexOf('—');
        warnings.push({ area, file: rel, where: at(`line ${i + 1}`), rule: 'em-dash', label: 'an em dash in site-authored prose', excerpt: sanitize(l.slice(Math.max(0, x - 40), x + 40), c) });
      }
    });
  }
  return { errors, warnings, pragmaUses: [...new Set(pragmaUses)] };
}

/**
  The working tree (every tracked and every addable file) and the index
  (every staged file whose staged content differs from the working tree).
*/
export function checkRepo(dir, c, { approved = [], cv } = {}) {
  const errors = [];
  const warnings = [];
  const pragma = [];
  const files = [...new Set([...trackedFiles(dir), ...addableFiles(dir)])].sort();
  for (const rel of files) {
    const full = join(dir, rel);
    if (!existsSync(full) || !statSync(full).isFile()) continue;
    const r = scanBlob(rel, readFileSync(full), c, { approved, cv });
    errors.push(...r.errors);
    warnings.push(...r.warnings);
    for (const line of r.pragmaUses) pragma.push(`${rel}:${line}`);
  }
  // staged: the index differs from HEAD (or there is no HEAD yet) and from the working tree
  const head = spawnSync('git', ['-C', dir, 'rev-parse', '--verify', '-q', 'HEAD'], { env: GIT_ENV }).status === 0 ? 'HEAD' : git(dir, ['hash-object', '-t', 'tree', '--stdin'], { input: '' }).trim();
  const inIndex = new Set(list(git(dir, ['diff-index', '--cached', '--name-only', '-z', head])));
  const staged = list(git(dir, ['diff-files', '--name-only', '-z'])).filter((f) => inIndex.has(f));
  for (const rel of staged) {
    const entry = git(dir, ['ls-files', '-s', '-z', '--', rel]).split('\0')[0];
    const sha = entry.split(/\s+/)[1];
    if (!sha) continue;
    const buf = execFileSync('git', ['-C', dir, 'cat-file', 'blob', sha], { maxBuffer: 256 * 1024 * 1024, env: GIT_ENV, stdio: ['pipe', 'pipe', 'pipe'] });
    const r = scanBlob(rel, buf, c, { approved, cv, where: 'staged version' });
    errors.push(...r.errors);
    warnings.push(...r.warnings);
  }
  return { errors, warnings, files: files.length, staged: staged.length, pragma };
}

/* ---------- history ---------- */

/** Every blob (with a path) and every annotated tag object reachable from the range: {blobs, tags}. */
function objectsOf(dir, revs) {
  const objects = git(dir, ['rev-list', '--objects', ...revs]).split('\n').filter(Boolean).map((l) => {
    const i = l.indexOf(' ');
    return i < 0 ? { sha: l, path: '' } : { sha: l.slice(0, i), path: l.slice(i + 1) };
  });
  if (!objects.length) return { blobs: [], tags: [] };
  const types = git(dir, ['cat-file', '--batch-check=%(objectname) %(objecttype) %(objectsize)'], { input: objects.map((o) => o.sha).join('\n') + '\n' })
    .split('\n').filter(Boolean).map((l) => l.split(' '));
  const info = new Map(types.map(([sha, type, size]) => [sha, { type, size: Number(size) }]));
  return {
    blobs: objects.filter((o) => o.path && info.get(o.sha)?.type === 'blob').map((o) => ({ ...o, size: info.get(o.sha).size })),
    tags: [...new Map(objects.filter((o) => info.get(o.sha)?.type === 'tag').map((o) => [o.sha, o])).values()],
  };
}

/** An identity git made up from the machine (no user.email set): an address under .local, .lan or .home, or "(none)". */
const MACHINE_IDENTITY = /@[^\s<>]*\.(?:local|lan|home|localdomain|internal)>|\(none\)/i;

/** Map blob sha -> the commits (short) that wrote it, oldest first. */
function blobCommits(dir, revs) {
  const out = new Map();
  let commit = '';
  for (const line of git(dir, ['log', '--reverse', '--raw', '--no-abbrev', '--no-renames', '--format=@%H', ...revs]).split('\n')) {
    if (line.startsWith('@')) commit = line.slice(1, 8);
    else if (line.startsWith(':')) {
      const sha = line.split(/\s+/)[3];
      if (sha && !/^0+$/.test(sha)) out.set(sha, [...(out.get(sha) ?? []), commit]);
    }
  }
  return out;
}

function readBlobs(dir, shas) {
  const out = new Map();
  if (!shas.length) return out;
  const buf = execFileSync('git', ['-C', dir, 'cat-file', '--batch'], { input: shas.join('\n') + '\n', maxBuffer: 1024 * 1024 * 1024, env: GIT_ENV, stdio: ['pipe', 'pipe', 'pipe'] });
  let i = 0;
  while (i < buf.length) {
    const nl = buf.indexOf(10, i);
    const [sha, , size] = buf.subarray(i, nl).toString().split(' ');
    const n = Number(size);
    out.set(sha, buf.subarray(nl + 1, nl + 1 + n));
    i = nl + 1 + n + 1;
  }
  return out;
}

/**
  The history: every blob, path and commit message and identity reachable
  from `revs` (git rev-list arguments: ['HEAD'] for all of it, ['A..B'] for a
  pushed range, ['<ref>'] for one root commit). Findings are grouped by file
  and rule, naming the commits, masked.
*/
export function checkHistory(dir, c, { revs = ['HEAD'], approved = [], cv } = {}) {
  const errors = [];
  const commits = git(dir, ['rev-list', ...revs]).split('\n').filter(Boolean);
  const objects = objectsOf(dir, revs);
  const large = objects.blobs.filter((b) => b.size > BLOB_LIMIT);
  const blobs = objects.blobs.filter((b) => b.size <= BLOB_LIMIT);
  const writers = blobCommits(dir, revs);
  const contents = readBlobs(dir, [...new Set(blobs.map((b) => b.sha))]);
  const grouped = new Map();
  const add = (e, commitsOf) => {
    const k = JSON.stringify([e.file, e.rule]);
    const g = grouped.get(k) ?? { ...e, commits: new Set(), count: 0 };
    for (const x of commitsOf) g.commits.add(x);
    g.count += 1;
    grouped.set(k, g);
  };
  // what would make other git commands (git push among them) see a different history
  const replaced = git(dir, ['for-each-ref', '--format=%(refname)', 'refs/replace/']).split('\n').filter(Boolean);
  const common = git(dir, ['rev-parse', '--git-common-dir']).trim();
  const graftFile = join(common.startsWith('/') ? common : join(dir, common), 'info', 'grafts');
  if (replaced.length || existsSync(graftFile)) {
    add({ area: HISTORY, file: '(repository)', rule: 'replace-refs', label: `${replaced.length} replace ref(s) or a grafts file: they change what git log shows but not what a push sends; remove them (git replace -d, or delete .git/info/grafts) before publishing` }, ['(refs)']);
  }
  if (git(dir, ['rev-parse', '--is-shallow-repository']).trim() === 'true') {
    add({ area: HISTORY, file: '(repository)', rule: 'shallow', label: 'a shallow clone: its earlier history is not here, so it cannot be checked (fetch the full history)' }, ['(shallow)']);
  }
  for (const b of blobs) {
    const r = scanBlob(b.path, contents.get(b.sha), c, { area: HISTORY, approved, cv });
    for (const e of r.errors) add(e, writers.get(b.sha) ?? ['(a merge commit)']);
  }
  for (const b of large) add({ area: HISTORY, file: b.path, rule: 'too-large', label: `a file version of ${(b.size / 1024 / 1024).toFixed(1)}MB, over ${BLOB_LIMIT / 1024 / 1024}MB: not scanned, so it may not be published` }, writers.get(b.sha) ?? ['(a merge commit)']);
  const identity = (text, file, ids) => {
    if (MACHINE_IDENTITY.test(text)) add({ area: HISTORY, file, rule: 'identity', label: 'an identity git made up from this computer (an address under .local, .lan or .home, or "(none)"): set user.name and user.email' }, ids);
  };
  const log = git(dir, ['log', '--format=%h%x1f%an <%ae>%x1f%cn <%ce>%x1f%B%x1e', ...revs]);
  for (const rec of log.split('\x1e').map((r) => r.replace(/^\n/, '')).filter(Boolean)) {
    const [h, author, committer, body] = rec.split('\x1f');
    for (const [text, what] of [[body ?? '', 'commit message'], [`${author}\n${committer}`, 'commit author and committer']]) {
      for (const e of textErrors(HISTORY, `(${what})`, text, c, {})) add(e, [h]);
    }
    identity(`${author}\n${committer}`, '(commit author and committer)', [h]);
  }
  // annotated tags: the tag object's own text (name, tagger line, message), which no commit holds
  for (const t of objects.tags) {
    const body = git(dir, ['cat-file', 'tag', t.sha]);
    const name = (body.match(/^tag (.+)$/m) ?? [])[1] ?? t.path ?? t.sha.slice(0, 7);
    const file = `(tag ${sanitize(name, c)})`;
    const short = t.sha.slice(0, 7);
    for (const e of textErrors(HISTORY, file, body, c, {})) add(e, [short]);
    identity((body.match(/^tagger .*$/m) ?? [''])[0].replace(/ \d+ [+-]\d{4}$/, ''), file, [short]);
  }
  for (const g of grouped.values()) {
    const cs = [...g.commits];
    errors.push({
      area: HISTORY,
      file: g.file,
      where: `${g.count} finding(s) in commit${cs.length > 1 ? 's' : ''} ${cs.slice(0, 6).join(', ')}${cs.length > 6 ? ` and ${cs.length - 6} more` : ''}`,
      rule: g.rule,
      label: g.label,
      excerpt: g.excerpt,
    });
  }
  return { errors, commits: commits.length, blobs: blobs.length, tags: objects.tags.length };
}

const BLOB_LIMIT = 50 * 1024 * 1024;

/** Every ref of the repository (what git push --all, --tags or --mirror could send): [name]. */
export function refsOf(dir) {
  return git(dir, ['for-each-ref', '--format=%(refname)']).split('\n').filter(Boolean);
}

/** The pre-push hook of the repository: {state: 'gate' | 'refuse' | 'other' | 'none', path}. */
export function prePushHookState(dir) {
  const rel = git(dir, ['rev-parse', '--git-path', 'hooks']).trim();
  const hook = join(rel.startsWith('/') ? rel : join(dir, rel), 'pre-push');
  if (!existsSync(hook)) return { state: 'none', path: hook };
  const text = readFileSync(hook, 'utf8');
  if (/check\.mjs/.test(text) && /--range/.test(text)) return { state: 'gate', path: hook };
  if (/this repository is never pushed/.test(text)) return { state: 'refuse', path: hook };
  return { state: 'other', path: hook };
}

/* ---------- hygiene ---------- */

const MARKERS = new Set(['.gitkeep', '.sync-posts-owned']);

function filesUnder(dir) {
  if (!existsSync(dir)) return [];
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

/** What the sync would write from the vault: Map of repo path -> Buffer. */
async function expectedPosts(posts) {
  const { syncPosts, MARKER } = await import('./sync-posts.mjs');
  const tmp = mkdtempSync(join(tmpdir(), 'check-posts-'));
  const outDir = join(tmp, 'content');
  const publicDir = join(tmp, 'public');
  for (const d of [outDir, publicDir]) {
    mkdirSync(d);
    writeFileSync(join(d, MARKER), '');
  }
  try {
    const r = await syncPosts({ postsDir: posts.postsDir, attachDir: posts.attachDir, outDir, publicDir });
    const out = new Map();
    for (const [d, prefix] of [[outDir, 'src/content/posts/'], [publicDir, 'public/posts/']]) {
      for (const f of filesUnder(d)) {
        const rel = relative(d, f).split(sep).join('/');
        if (!MARKERS.has(rel)) out.set(prefix + rel, readFileSync(f));
      }
    }
    return { ok: true, files: out, published: r.published };
  } catch (e) {
    return { ok: false, reason: e.message };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/**
  The share images among the post files (scripts/share-images.mjs draws them,
  not the sync): Map of path -> what is wrong ('' when nothing is). Only a
  published post has one, under the one name its text and the site's own files
  give; its bytes cannot be drawn again exactly, so their form is checked.
  Any other file is left out of the map, for the caller's rule.
*/
async function shareErrors(dir, files, exp) {
  const { SHARE_IMAGE } = await import('./sync-posts.mjs');
  const { expectedShare, shareAssets, shareProblem } = await import('./share-images.mjs');
  const out = new Map();
  for (const f of files) {
    const [, slug, name] = /^public\/posts\/([^/]+)\/([^/]+)$/.exec(f) ?? [];
    const md = slug && SHARE_IMAGE.test(name) && exp.files.get(`src/content/posts/${slug}.md`);
    if (!md) continue;
    if (expectedShare(md.toString('utf8'), shareAssets(dir)).name !== name) out.set(f, 'an outdated or unknown share image: run npm run refresh');
    else out.set(f, existsSync(join(dir, f)) ? shareProblem(readFileSync(join(dir, f))) : '');
  }
  return out;
}

export async function checkHygiene(dir, c, opts = {}) {
  const errors = [];
  const warnings = [];
  const checks = [];
  const err = (rule, file, label, ex) => errors.push({ area: HYGIENE, file, rule, label, excerpt: ex });
  const tracked = trackedFiles(dir);

  checks.push('site.local.json and site.private-terms.json ignored and untracked');
  for (const f of ['site.local.json', 'site.private-terms.json']) {
    if (tracked.includes(f)) err('local-config', f, `${f} is tracked by git: remove it (git rm --cached ${f})`);
    const ignored = spawnSync('git', ['-C', dir, 'check-ignore', '-q', '--no-index', f], { env: GIT_ENV }).status === 0;
    if (!ignored && !tracked.includes(f)) err('local-config', '.gitignore', `${f} is not git-ignored: add it to .gitignore`);
  }

  checks.push('posts only from draft: false');
  const present = ['src/content/posts', 'public/posts']
    .flatMap((d) => filesUnder(join(dir, d)))
    .map((f) => relative(dir, f).split(sep).join('/'))
    // index entries too, but not those whose file is gone from the working tree: a post the
    // sync took down is a deletion still to be committed, not content (the tree check reads the index)
    .concat(tracked.filter((f) => /^(src\/content\/posts|public\/posts)\//.test(f) && existsSync(join(dir, f))));
  const posts = [...new Set(present)].filter((f) => !MARKERS.has(f.split('/').pop())).sort();
  if (posts.length) {
    if (!opts.posts) {
      for (const f of posts) err('posts', f, 'a post file, but the vault posts folder is not configured, so it cannot be shown to come from a draft: false post');
    } else {
      const exp = await expectedPosts(opts.posts);
      if (!exp.ok) for (const f of posts) err('posts', f, `the sync could not be run to verify it (${sanitize(exp.reason, c)})`);
      else {
        const shares = await shareErrors(dir, posts, exp);
        for (const f of posts) {
          const full = join(dir, f);
          if (shares.has(f)) {
            if (shares.get(f)) err('posts', f, shares.get(f));
          } else if (!exp.files.has(f)) err('posts', f, 'not written by the sync from a draft: false post (a draft, a removed post, or a hand-made file)');
          else if (existsSync(full) && !readFileSync(full).equals(exp.files.get(f))) err('posts', f, 'differs from what the sync writes from the vault: run node scripts/sync-posts.mjs');
        }
      }
    }
  }

  checks.push('no .docx');
  const docx = new Set(tracked.filter((f) => /\.docx$/i.test(f)));
  for (const f of filesUnder(join(dir, 'public', 'cv'))) if (/\.docx$/i.test(f)) docx.add(relative(dir, f).split(sep).join('/'));
  for (const f of docx) err('docx', f, 'a Word file in the repository or in public/cv/');

  checks.push('mockups/ and .superpowers/ untracked');
  for (const folder of ['mockups/', '.superpowers/']) {
    const n = tracked.filter((f) => f.startsWith(folder)).length;
    if (n) err('untracked-folder', folder, `${n} file(s) under ${folder} are tracked: they must stay local (git rm -r --cached ${folder})`);
  }

  if (opts.pdfCheck !== false) {
    checks.push('committed CV PDF passes check_public_cv.py');
    const pdf = join(dir, PDF_PATH);
    const py = cvPython();
    if (!tracked.includes(PDF_PATH) || !existsSync(pdf)) err('cv-pdf', PDF_PATH, 'the public CV PDF is not committed');
    else if (!py.ok) err('cv-pdf', PDF_PATH, `cannot run scripts/check_public_cv.py: ${py.reason}`);
    else if (!c.priv) warnings.push({ area: HYGIENE, file: PDF_PATH, rule: 'cv-pdf', label: 'scripts/check_public_cv.py was not run: it needs the private CV source' });
    else {
      const args = ['-B', join(SITE, 'scripts', 'check_public_cv.py'), pdf];
      if (opts.config) args.push('--config', opts.config);
      const r = spawnSync(py.path, args, { encoding: 'utf8', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } });
      if (r.status !== 0) {
        const lines = `${r.stderr}\n${r.stdout}`.split('\n').map((l) => l.trim()).filter(Boolean);
        err('cv-pdf', PDF_PATH, 'scripts/check_public_cv.py failed', sanitize(lines.slice(-6).join(' | '), c));
      }
    }
  }
  return { errors, warnings, checks };
}
