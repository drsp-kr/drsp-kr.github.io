/*
  The publishing checkout: a second local git repository that holds only the
  publishable files of this repository's HEAD tree, with its own history (one
  clean root commit, then one commit per publication) under a neutral
  identity. It is the only repository that is ever pushed. Used by
  scripts/publish.mjs; tested in publish-checkout.test.mjs.

  Pure helpers (no git, no network):
    decideFiles(entries)            the publishable file set of a tree listing
    validateIdentity(id, machine)   the neutral identity, or why it is refused
    targetProblem(target, opts)     why a directory may not be synced into
    syncTree(src, target)           make target match src (never .git)
    diffTrees(old, new)             added, removed, changed paths
    summarise(...) / formatSummary  what will change on the live site, in Korean
    pageHashes(dist) / diffPages    the built pages and how they differ

  Git helpers: treeEntries, exportTree, worktreeTree, readBlob, initCheckout,
  commitCheckout, installPrePushHook, installRefusePushHook.
*/
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, rmdirSync, statSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { homedir, hostname, tmpdir, userInfo } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

/** The marker that says a directory is a publishing checkout made by this tool. Inside .git, so it is never published. */
export const MARKER = 'drsp-publish-checkout.json';
export const MARKER_CONTENT = { createdBy: 'scripts/publish-checkout.mjs', purpose: 'publishing checkout of the personal homepage', version: 1 };
/** Top-level names in the checkout that sync never touches: git's own folder and ignored build output. */
export const PRESERVED = new Set(['.git', 'node_modules', 'dist', '.astro']);
export const BRANCH = 'main';

/** Files that must never be published, whatever git says. A match stops the export. */
const NEVER = [
  [/^site\.local\.json$/, 'the local config'],
  [/^site\.private-terms\.json$/, 'the private-terms list'],
  [/(?:^|\/)\.superpowers\//, 'working notes'],
  [/^mockups\//, 'design mockups'],
  [/\.docx$/i, 'a Word file'],
  [/(?:^|\/)\.env(?:\.|$)/, 'an environment file'],
  [/(?:^|\/)node_modules\//, 'installed packages'],
  [/^dist\//, 'build output'],
  [/^\.astro\//, 'build cache'],
];

/* ---------- the file set ---------- */

/**
  The publishable file set of a tree listing ([{mode, type, path}], as
  `git ls-tree -r` gives it). Regular files only: symbolic links, submodules
  and anything on the NEVER list are refused, and any refusal stops the
  export (it is never silently dropped). Returns {files: [{path, mode}], refused: [{path, why}]}.
*/
export function decideFiles(entries) {
  const files = [];
  const refused = [];
  for (const e of entries) {
    const never = NEVER.find(([re]) => re.test(e.path));
    if (never) refused.push({ path: e.path, why: never[1] });
    else if (e.type !== 'blob' || !['100644', '100755'].includes(e.mode)) refused.push({ path: e.path, why: e.mode === '120000' ? 'a symbolic link' : e.type === 'commit' ? 'a submodule' : `mode ${e.mode}` });
    else if (e.path.split('/').some((p) => p === '..' || p === '.' || p === '' || p === '.git')) refused.push({ path: e.path, why: 'an unsafe path' });
    else files.push({ path: e.path, mode: e.mode, sha: e.sha });
  }
  return { files, refused };
}

/* ---------- identity ---------- */

export const NOREPLY = /^(\d+)\+([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))@users\.noreply\.github\.com$/;

/**
  The identity for commits in the publishing checkout: {ok, name, email} or
  {ok: false, reason (Korean)}. Refused when missing, when the email is not a
  GitHub noreply address (<id>+<login>@users.noreply.github.com), when it
  equals this machine's default or global git email, or when it contains the
  computer account or host name as the gate matches them (case-insensitive,
  as written: a name with a space, "Jane Doe", is not the account name "janedoe").
*/
export function validateIdentity(id, machine = {}) {
  const fix = 'site.local.json의 publishIdentity(name, email)를 채워 주세요 (site.local.example.json 참고).';
  if (!id || typeof id !== 'object') return { ok: false, reason: `공개용 이름·주소(publishIdentity)가 없습니다. ${fix}` };
  const name = typeof id.name === 'string' ? id.name.trim() : '';
  const email = typeof id.email === 'string' ? id.email.trim() : '';
  if (!name || !email) return { ok: false, reason: `공개용 이름 또는 주소가 비어 있습니다. ${fix}` };
  if (/[<>\n]/.test(name)) return { ok: false, reason: `공개용 이름에 쓸 수 없는 글자가 있습니다. ${fix}` };
  if (!NOREPLY.test(email)) return { ok: false, reason: `공개용 주소가 GitHub noreply 주소(<번호>+<아이디>@users.noreply.github.com)가 아닙니다. ${fix}` };
  const lower = (s) => String(s ?? '').trim().toLowerCase();
  if ([machine.email, ...(machine.emails ?? [])].some((e) => e && lower(e) === lower(email))) return { ok: false, reason: `공개용 주소가 이 컴퓨터의 기본 git 주소와 같습니다. ${fix}` };
  for (const v of [machine.account, String(machine.host ?? '').replace(/\.(?:local|lan|home)$/i, '')]) {
    if (v && v.length >= 5 && (lower(email).includes(lower(v)) || lower(name).includes(lower(v)))) {
      return { ok: false, reason: `공개용 이름·주소에 이 컴퓨터의 계정 이름이나 컴퓨터 이름이 들어 있습니다. ${fix}` };
    }
  }
  return { ok: true, name, email };
}

/** This machine's default git identity, as git would use it in `dir`. */
export function machineIdentity(dir) {
  const r = spawnSync('git', ['-C', dir, 'var', 'GIT_AUTHOR_IDENT'], { encoding: 'utf8', env: cleanGitEnv() });
  const m = r.status === 0 ? r.stdout.match(/^(.*) <([^>]*)>/) : null;
  const global = spawnSync('git', ['config', '--global', '--includes', '--get-all', 'user.email'], { encoding: 'utf8', env: cleanGitEnv() });
  const emails = [m?.[2], ...(global.status === 0 ? global.stdout.split('\n').map((x) => x.trim()) : [])].filter(Boolean);
  return { name: m?.[1] ?? '', email: m?.[2] ?? '', emails: [...new Set(emails)], account: userInfo().username, host: hostname() };
}

/* ---------- safe targets ---------- */

/** The real path of p, or of its nearest existing ancestor joined with the rest (links resolved either way). */
const real = (p) => {
  const abs = resolve(p);
  let head = abs;
  const rest = [];
  for (;;) {
    try {
      return join(realpathSync(head), ...rest);
    } catch {
      if (dirname(head) === head) return abs;
      rest.unshift(head.slice(dirname(head).length).replace(/^[/\\]/, ''));
      head = dirname(head);
    }
  }
};
const inside = (child, parent) => {
  const r = relative(parent, child);
  return r === '' || (!r.startsWith('..') && !isAbsolute(r));
};

/**
  Why `target` may not be used as a publishing checkout (a Korean sentence),
  or '' when it may. It must be an absolute path that is not the root, the
  home directory, the source repository, inside it, or one of its ancestors;
  with `requireMarker`, it must hold the marker this tool writes in .git.
*/
export function targetProblem(target, { source, home = homedir(), requireMarker = true } = {}) {
  if (typeof target !== 'string' || !target || !isAbsolute(target)) return '공개용 폴더 경로(publishDir)가 절대 경로가 아닙니다.';
  const t = real(target);
  const h = real(home);
  if (t === sep || t === h || dirname(t) === t) return '공개용 폴더가 최상위 폴더나 홈 폴더입니다. 다른 폴더를 정해 주세요.';
  if (source) {
    const s = real(source);
    if (inside(t, s)) return '공개용 폴더가 이 저장소 자체이거나 그 안에 있습니다. 바깥의 다른 폴더를 정해 주세요.';
    if (inside(s, t)) return '공개용 폴더가 이 저장소를 품고 있는 상위 폴더입니다. 다른 폴더를 정해 주세요.';
  }
  if (inside(h, t)) return '공개용 폴더가 홈 폴더를 품고 있습니다. 다른 폴더를 정해 주세요.';
  if (requireMarker) {
    const m = join(t, '.git', MARKER);
    if (!existsSync(join(t, '.git')) || !lstatSync(join(t, '.git')).isDirectory()) return '공개용 폴더가 아직 없거나 git 저장소가 아닙니다 (npm run publish:init 으로 만듭니다).';
    let ok = false;
    try {
      ok = JSON.parse(readFileSync(m, 'utf8')).createdBy === MARKER_CONTENT.createdBy;
    } catch {
      ok = false;
    }
    if (!ok) return '이 폴더는 이 도구가 만든 공개용 폴더가 아닙니다 (표시 파일이 없습니다). 건드리지 않습니다.';
  }
  return '';
}

/* ---------- sync ---------- */

function walk(root, { skipTop = new Set() } = {}) {
  const out = new Map();
  const visit = (dir, rel) => {
    for (const name of readdirSync(dir)) {
      if (!rel && skipTop.has(name)) continue;
      const p = join(dir, name);
      const r = rel ? `${rel}/${name}` : name;
      const st = lstatSync(p);
      if (st.isDirectory()) visit(p, r);
      else out.set(r, st);
    }
  };
  visit(root, '');
  return out;
}

/**
  Make `target` hold exactly the files of `src` (an exported tree): add and
  update files (content and executable bit), delete files that are gone and
  the folders they leave empty. Top-level .git, node_modules, dist and
  .astro are never touched. Symbolic links in the target are removed, never
  followed. The caller checks targetProblem first; this checks it again.
  Returns {added, updated, deleted} (sorted relative paths).
*/
export function syncTree(src, target, { source, home, requireMarker = true } = {}) {
  const problem = targetProblem(target, { source, home, requireMarker });
  if (problem) throw new Error(problem);
  const want = walk(src);
  const have = walk(target, { skipTop: PRESERVED });
  const result = { added: [], updated: [], deleted: [] };
  for (const [rel, st] of have) {
    const w = want.get(rel);
    if (!w || !st.isFile()) {
      unlinkSync(join(target, rel));
      if (!w) result.deleted.push(rel);
    }
  }
  for (const [rel, st] of want) {
    if (!st.isFile()) throw new Error(`the exported tree holds something that is not a file: ${rel}`);
    if (rel.split('/')[0] === '.git' || PRESERVED.has(rel.split('/')[0])) throw new Error(`the exported tree holds a reserved path: ${rel}`);
    const to = join(target, rel);
    // a file where a folder must go (or the reverse) is removed first
    let d = dirname(to);
    while (d !== target && inside(d, target)) {
      if (existsSync(d) && !lstatSync(d).isDirectory()) unlinkSync(d);
      d = dirname(d);
    }
    if (existsSync(to) && lstatSync(to).isDirectory()) rmSync(to, { recursive: true });
    mkdirSync(dirname(to), { recursive: true });
    const data = readFileSync(join(src, rel));
    const exec = (st.mode & 0o111) !== 0;
    const existed = existsSync(to);
    if (!existed || !readFileSync(to).equals(data)) {
      writeFileSync(to, data);
      (existed ? result.updated : result.added).push(rel);
    }
    const mode = exec ? 0o755 : 0o644;
    if ((statSync(to).mode & 0o777) !== mode) {
      chmodSync(to, mode);
      if (existed && !result.updated.includes(rel)) result.updated.push(rel);
    }
  }
  // empty folders left behind
  const prune = (dir, top) => {
    for (const name of readdirSync(dir)) {
      if (top && PRESERVED.has(name)) continue;
      const p = join(dir, name);
      if (lstatSync(p).isDirectory()) {
        prune(p, false);
        if (!readdirSync(p).length) rmdirSync(p);
      }
    }
  };
  prune(target, true);
  for (const k of Object.keys(result)) result[k].sort();
  return result;
}

/* ---------- differences ---------- */

/** {added, removed, changed}: paths, comparing two Maps of path -> blob id (or any comparable value). */
export function diffTrees(oldMap, newMap) {
  const added = [];
  const removed = [];
  const changed = [];
  for (const [p, v] of newMap) {
    if (!oldMap.has(p)) added.push(p);
    else if (oldMap.get(p) !== v) changed.push(p);
  }
  for (const p of oldMap.keys()) if (!newMap.has(p)) removed.push(p);
  return { added: added.sort(), removed: removed.sort(), changed: changed.sort() };
}

const POST_MD = /^src\/content\/posts\/([^/]+)\.md$/;
const POST_IMG = /^public\/posts\/([^/]+)\//;
const CV_JSON = 'src/data/cv.json';
const PDF_NAMES = { 'public/cv/Sinmyung-Park-CV.pdf': 'CV PDF' };
const pdfName = (p) => PDF_NAMES[p] ?? (p.startsWith('public/research/dissertation/') ? '학위논문 PDF' : p.replace(/^public\//, ''));
const SITE_CODE = /^(src\/|public\/|astro\.config\.mjs$|package(?:-lock)?\.json$|tsconfig\.json$)/;

/** The title of a post's Markdown (frontmatter title), or the slug. */
export function postTitle(text, slug) {
  const m = String(text ?? '').match(/^---\n([\s\S]*?)\n---/);
  const t = m?.[1].match(/^title:\s*(.+)$/m)?.[1]?.trim();
  if (!t) return slug;
  return t.replace(/^(['"])(.*)\1$/, '$2').replace(/''/g, "'").replace(/\\"/g, '"');
}

/** The top-level keys of cv.json whose values differ (the values are never returned). */
export function cvFieldsChanged(oldText, newText) {
  let a = {};
  let b = {};
  try {
    a = oldText == null ? {} : JSON.parse(oldText);
  } catch {
    a = { '(unreadable)': 1 };
  }
  try {
    b = newText == null ? {} : JSON.parse(newText);
  } catch {
    b = { '(unreadable)': 2 };
  }
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
  return keys.filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
}

/** {added, removed, changed} page routes from two Maps of route -> hash. */
export function diffPages(oldPages, newPages) {
  return diffTrees(oldPages ?? new Map(), newPages ?? new Map());
}

/** Map route -> sha256 of every HTML page of a built site ('/about/' for about/index.html). */
export function pageHashes(distDir) {
  const out = new Map();
  if (!existsSync(distDir)) return null;
  for (const [rel] of walk(distDir)) {
    if (!rel.endsWith('.html')) continue;
    const route = `/${rel.replace(/(?:^|\/)index\.html$/, '/').replace(/^\/$/, '')}`.replace(/\/+/g, '/');
    out.set(route === '' ? '/' : route, createHash('sha256').update(readFileSync(join(distDir, rel))).digest('hex'));
  }
  return out;
}

/**
  What will change, from the old and new trees (Maps of path -> blob id),
  with readers for file text (readOld(path), readNew(path)) and, when known,
  the old and new built pages. Never includes CV values: only field names.
*/
export function summarise({ oldTree, newTree, readOld, readNew, oldPages = null, newPages = null }) {
  const d = diffTrees(oldTree, newTree);
  const touched = [...d.added, ...d.removed, ...d.changed];
  const slugsOf = (paths) => new Set(paths.map((p) => p.match(POST_MD)?.[1] ?? p.match(POST_IMG)?.[1]).filter(Boolean));
  const addedMd = new Set(d.added.map((p) => p.match(POST_MD)?.[1]).filter(Boolean));
  const removedMd = new Set(d.removed.map((p) => p.match(POST_MD)?.[1]).filter(Boolean));
  const posts = { added: [], updated: [], removed: [] };
  for (const slug of [...slugsOf(touched)].sort()) {
    const path = `src/content/posts/${slug}.md`;
    if (addedMd.has(slug)) posts.added.push({ slug, title: postTitle(readNew(path), slug) });
    else if (removedMd.has(slug)) posts.removed.push({ slug, title: postTitle(readOld(path), slug) });
    else if (newTree.has(path)) posts.updated.push({ slug, title: postTitle(readNew(path), slug) });
  }
  const cvTouched = touched.includes(CV_JSON);
  const cv = { changed: cvTouched, fields: cvTouched ? cvFieldsChanged(oldTree.has(CV_JSON) ? readOld(CV_JSON) : null, newTree.has(CV_JSON) ? readNew(CV_JSON) : null) : [] };
  const pdfs = [];
  for (const [list, how] of [[d.added, 'added'], [d.removed, 'removed'], [d.changed, 'changed']]) {
    for (const p of list) if (/\.pdf$/i.test(p)) pdfs.push({ path: p, name: pdfName(p), how });
  }
  const isPost = (p) => POST_MD.test(p) || POST_IMG.test(p) || /^(src\/content\/posts|public\/posts)\/\.[^/]+$/.test(p);
  const rest = touched.filter((p) => !isPost(p) && p !== CV_JSON && !/\.pdf$/i.test(p));
  const siteCode = rest.filter((p) => SITE_CODE.test(p)).sort();
  const tools = rest.filter((p) => !SITE_CODE.test(p)).sort();
  const pages = oldPages || newPages ? diffPages(oldPages, newPages) : null;
  return { nothing: touched.length === 0, first: oldTree.size === 0, files: d, posts, cv, pdfs, siteCode, tools, pages };
}

const list = (xs, n = 6) => (xs.length > n ? `${xs.slice(0, n).join(', ')} 외 ${xs.length - n}개` : xs.join(', '));
const titles = (ps) => list(ps.map((p) => `"${p.title}"`), 8);

/** The summary in plain Korean lines (file names stay as they are). */
export function formatSummary(s, { against = '지금 공개된 사이트', pagesWhy = 'no-build' } = {}) {
  const out = [];
  if (s.nothing) return [`${against}와 비교해 바뀐 것이 없습니다.`];
  out.push(`${against}와 비교해 바뀌는 것:`);
  if (s.pages) {
    const p = s.pages;
    if (p.added.length || p.removed.length || p.changed.length) {
      if (p.added.length) out.push(`  새로 생기는 쪽 ${p.added.length}개: ${list(p.added)}`);
      if (p.removed.length) out.push(`  없어지는 쪽 ${p.removed.length}개: ${list(p.removed)}`);
      if (p.changed.length) out.push(`  내용이 바뀌는 쪽 ${p.changed.length}개: ${list(p.changed)}`);
    } else out.push('  쪽: 화면에 보이는 쪽은 바뀌지 않습니다.');
  } else out.push(pagesWhy === 'no-record' ? '  쪽: 쪽별 비교는 하지 못했습니다 (지난번 공개 때의 쪽 기록이 없습니다; 다음 공개부터는 비교합니다).' : '  쪽: 쪽별 비교는 하지 못했습니다 (빌드 결과가 없습니다).');
  const { added, updated, removed } = s.posts;
  if (added.length || updated.length || removed.length) {
    if (added.length) out.push(`  새 글 ${added.length}개: ${titles(added)}`);
    if (updated.length) out.push(`  고친 글 ${updated.length}개: ${titles(updated)}`);
    if (removed.length) out.push(`  내리는 글 ${removed.length}개: ${titles(removed)}`);
  } else out.push('  글: 바뀐 글이 없습니다.');
  if (s.first) out.push(s.cv.changed ? `  CV 내용: 처음 올라감 (항목: ${s.cv.fields.join(', ')})` : '  CV 내용: 없음');
  else out.push(s.cv.changed ? `  CV 내용: 바뀜 (바뀐 항목: ${s.cv.fields.join(', ') || '형식'})` : '  CV 내용: 바뀌지 않음');
  const how = s.first ? '처음 올라감' : '바뀜';
  const pdf = (re, label) => {
    const x = s.pdfs.filter((p) => re.test(p.path));
    return x.length ? `${label} ${x.some((p) => p.how === 'removed') ? '빠짐' : x.some((p) => p.how === 'added') ? '새로 올라감' : '바뀜'}` : `${label} 그대로`;
  };
  const otherPdfs = s.pdfs.filter((p) => !/^public\/(cv\/|research\/dissertation\/)/.test(p.path));
  out.push(`  PDF: ${pdf(/^public\/cv\//, 'CV PDF')}, ${pdf(/^public\/research\/dissertation\//, '학위논문 PDF')}${otherPdfs.length ? `, 그 밖의 PDF ${otherPdfs.length}개 바뀜` : ''}`);
  if (s.siteCode.length) out.push(`  사이트 코드·디자인 파일 ${s.siteCode.length}개 ${how}: ${list(s.siteCode, 4)}`);
  if (s.tools.length) out.push(`  도구·문서 파일 ${s.tools.length}개 ${how} (사이트 화면에는 보이지 않음): ${list(s.tools, 4)}`);
  return out;
}

/* ---------- git ---------- */

/**
  The only GIT_* variables a child process may inherit: how to reach the remote
  (SSH, credential prompts) and tracing. Everything else (GIT_DIR,
  GIT_COMMON_DIR, GIT_WORK_TREE, GIT_INDEX_FILE, GIT_OBJECT_DIRECTORY,
  GIT_ALTERNATE_OBJECT_DIRECTORIES, GIT_NAMESPACE, GIT_CONFIG*, identities,
  anything new) could point git at another repository or change what it writes.
*/
export const GIT_ENV_ALLOWED = /^GIT_(?:SSH|SSH_COMMAND|SSH_VARIANT|ASKPASS|TERMINAL_PROMPT|TRACE\w*|CURL_VERBOSE)$/;

/**
  Set on every git command: replace refs (git replace) and grafts are ignored, so
  what is read (identities, headers, history) is what the objects really say.
*/
export const GIT_READ_REAL = { GIT_NO_REPLACE_OBJECTS: '1', GIT_GRAFT_FILE: '/dev/null/no-grafts' };

/** A copy of the environment with every GIT_* variable outside the allowlist removed, replace refs and grafts off, plus `extra`. */
export function cleanGitEnv(extra = {}, base = process.env) {
  const env = { ...base };
  for (const k of Object.keys(env)) if (/^GIT_/.test(k) && !GIT_ENV_ALLOWED.test(k)) delete env[k];
  return { ...env, ...GIT_READ_REAL, ...extra };
}

/** Remove the same variables from this process's own environment (so in-process code and every child is clean). Returns the names removed. */
export function scrubProcessEnv(env = process.env) {
  const gone = Object.keys(env).filter((k) => /^GIT_/.test(k) && !GIT_ENV_ALLOWED.test(k));
  for (const k of gone) delete env[k];
  return gone;
}

export const git = (dir, args, { env, ...opts } = {}) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', maxBuffer: 1024 * 1024 * 1024, ...opts, env: cleanGitEnv(env) });
const gitOk = (dir, args) => spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', env: cleanGitEnv() }).status === 0;

/** [{mode, type, sha, path}] of a tree-ish. */
export function treeEntries(dir, rev) {
  return git(dir, ['ls-tree', '-r', '-z', '--full-tree', rev]).split('\0').filter(Boolean).map((l) => {
    const tab = l.indexOf('\t');
    const [mode, type, sha] = l.slice(0, tab).split(' ');
    return { mode, type, sha, path: l.slice(tab + 1) };
  });
}

/** Map path -> blob id of a tree-ish (filtered to the publishable set), or an empty Map when rev is null. */
export function treeMap(dir, rev) {
  if (!rev) return new Map();
  return new Map(decideFiles(treeEntries(dir, rev)).files.map((f) => [f.path, `${f.mode}:${f.sha}`]));
}

/** The tree id of the working tree as `git add -A` would record it, without touching the real index. */
export function worktreeTree(dir) {
  const tmp = mkdtempSync(join(tmpdir(), 'publish-index-'));
  const env = { GIT_INDEX_FILE: join(tmp, 'index') };
  try {
    const run = (args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', env: { ...cleanGitEnv(), ...env } });
    if (gitOk(dir, ['rev-parse', '--verify', '-q', 'HEAD'])) run(['read-tree', 'HEAD']);
    run(['add', '-A']);
    return run(['write-tree']).trim();
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/** A blob's content as text, or null. */
export function readBlob(dir, id) {
  if (!id) return null;
  const sha = String(id).split(':').pop();
  try {
    return execFileSync('git', ['-C', dir, 'cat-file', 'blob', sha], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, env: cleanGitEnv() });
  } catch {
    return null;
  }
}

const REWRITING = /(?:^|\s)(?:export-subst|ident|filter(?:=\S*)?)(?=\s|$)/;

/** For each tracked .gitattributes: the lines that would rewrite exported content (export-subst, ident, filter). */
export function attributeProblems(files, read) {
  const out = [];
  for (const f of files.filter((x) => /(?:^|\/)\.gitattributes$/.test(x.path))) {
    for (const line of String(read(f) ?? '').split('\n')) {
      const l = line.replace(/#.*/, '').trim();
      if (l && REWRITING.test(l.split(/\s+/).slice(1).join(' ').replace(/^/, ' '))) out.push(`${f.path}: ${l}`);
    }
  }
  return out;
}

/**
  Export the publishable files of `rev` (git archive) into a new temporary
  folder. Throws when anything in the tree is refused. Returns {dir, files}.
*/
export function exportTree(sourceDir, rev = 'HEAD') {
  const { files, refused } = decideFiles(treeEntries(sourceDir, rev));
  if (refused.length) {
    throw new Error(`공개하면 안 되는 파일이 저장소에 있어 내보내지 않았습니다: ${refused.map((r) => `${r.path} (${r.why})`).join(', ')}`);
  }
  const attrs = attributeProblems(files, (f) => readBlob(sourceDir, f.sha));
  if (attrs.length) throw new Error(`.gitattributes가 내보내는 파일 내용을 바꾸게 되어 있어 내보내지 않았습니다 (${attrs.join('; ')}). export-subst, ident, filter를 지워야 합니다.`);
  const dir = mkdtempSync(join(tmpdir(), 'publish-export-'));
  const fail = (msg) => {
    rmSync(dir, { recursive: true, force: true });
    throw new Error(`${msg} 내보내지 않았습니다.`);
  };
  const tar = execFileSync('git', ['-C', sourceDir, '-c', 'core.autocrlf=false', '-c', 'core.eol=lf', 'archive', '--format=tar', rev], { maxBuffer: 1024 * 1024 * 1024, env: cleanGitEnv() });
  execFileSync('tar', ['-x', '-f', '-', '-C', dir], { input: tar });
  const got = [...walk(dir).keys()].sort();
  const want = files.map((f) => f.path).sort();
  if (JSON.stringify(got) !== JSON.stringify(want)) fail('내보낸 파일 목록이 커밋과 다릅니다 (export-ignore 속성?).');
  // every file's content must be its blob, byte for byte (export-subst, ident, eol or filter
  // attributes from anywhere, .git/info/attributes included, would change it)
  const hashes = execFileSync('git', ['hash-object', '--no-filters', '--stdin-paths'], { input: files.map((f) => join(dir, f.path)).join('\n') + '\n', encoding: 'utf8', env: cleanGitEnv(), maxBuffer: 64 * 1024 * 1024 }).trim().split('\n');
  const differ = files.filter((f, i) => hashes[i] !== f.sha).map((f) => f.path);
  if (differ.length) fail(`내보낸 내용이 커밋된 blob과 다릅니다: ${differ.slice(0, 5).join(', ')} (git 속성이나 core.autocrlf 같은 설정이 내용을 바꿨습니다).`);
  return { dir, files };
}

export const hasHead = (dir) => gitOk(dir, ['rev-parse', '--verify', '-q', 'HEAD']);
export const headOf = (dir) => (hasHead(dir) ? git(dir, ['rev-parse', 'HEAD']).trim() : null);
export const remotesOf = (dir) => git(dir, ['remote']).split('\n').filter(Boolean);
export const remoteRef = (dir, remote = 'origin') => (gitOk(dir, ['rev-parse', '--verify', '-q', `refs/remotes/${remote}/${BRANCH}`]) ? git(dir, ['rev-parse', `refs/remotes/${remote}/${BRANCH}`]).trim() : null);

/** Set the neutral identity in the checkout's own config, and its hooks folder (a global core.hooksPath would skip ours). */
export function configureCheckout(dir, identity) {
  git(dir, ['config', 'user.name', identity.name]);
  git(dir, ['config', 'user.email', identity.email]);
  git(dir, ['config', 'user.useConfigOnly', 'true']);
  // relative (to the checkout's top folder, where git runs hooks), so it survives a move; set
  // locally so a global core.hooksPath cannot skip the tool's pre-push hook
  git(dir, ['config', 'core.hooksPath', '.git/hooks']);
  git(dir, ['config', 'push.default', 'nothing']);
}

/** Remove every hook of the checkout but the tool's own pre-push hook. Returns the names removed. */
export function cleanHooks(dir) {
  const hooks = join(dir, '.git', 'hooks');
  if (!existsSync(hooks)) return [];
  const gone = readdirSync(hooks).filter((n) => n !== 'pre-push');
  for (const n of gone) rmSync(join(hooks, n), { recursive: true, force: true });
  return gone;
}

/** The checkout's git directory must be its own .git, not the source's (an environment variable could redirect it). */
export function gitDirProblem(dir, source) {
  let got;
  try {
    got = real(git(dir, ['rev-parse', '--absolute-git-dir']).trim());
  } catch {
    return '공개용 폴더의 git 저장소를 읽지 못했습니다.';
  }
  if (got !== real(join(dir, '.git'))) return '공개용 폴더의 git 저장소가 그 폴더의 .git이 아닙니다.';
  const common = real(resolve(dir, git(dir, ['rev-parse', '--git-common-dir']).trim()));
  if (common !== got) return '공개용 폴더의 git 저장소가 다른 저장소를 함께 씁니다.';
  if (existsSync(join(got, 'objects', 'info', 'alternates'))) return '공개용 폴더가 다른 저장소의 객체를 빌려 씁니다 (alternates).';
  if (source) {
    try {
      const s = real(git(source, ['rev-parse', '--absolute-git-dir']).trim());
      const sc = real(resolve(source, git(source, ['rev-parse', '--git-common-dir']).trim()));
      if (s === got || sc === got) return '공개용 폴더의 git 저장소가 원본 저장소와 같습니다.';
    } catch {
      return '원본 저장소를 읽지 못했습니다.';
    }
  }
  return '';
}

/** Create an empty publishing checkout: git init on main, the marker, the identity. Refuses an existing non-empty folder. */
export function initCheckout(dir, identity, { source, home } = {}) {
  const problem = targetProblem(dir, { source, home, requireMarker: false });
  if (problem) throw new Error(problem);
  if (existsSync(dir) && readdirSync(dir).length) throw new Error(`공개용 폴더(${dir})가 이미 있고 비어 있지 않습니다. 이미 만들어져 있다면 npm run publish 를 쓰고, 새로 만들려면 그 폴더를 먼저 치워 주세요.`);
  mkdirSync(dir, { recursive: true });
  git(dir, ['init', '-q', '--template=', '-b', BRANCH]); // an empty template: no hooks or files from a global init.templateDir
  writeFileSync(join(dir, '.git', MARKER), JSON.stringify(MARKER_CONTENT, null, 2) + '\n');
  ensureExclude(dir);
  configureCheckout(dir, identity);
}

/** The checkout's local build helpers (a node_modules link, dist/, .astro/) stay out of git. */
export function ensureExclude(dir) {
  const f = join(dir, '.git', 'info', 'exclude');
  mkdirSync(dirname(f), { recursive: true });
  const have = existsSync(f) ? readFileSync(f, 'utf8') : '';
  const need = ['/node_modules', '/dist/', '/.astro/'].filter((l) => !have.split('\n').includes(l));
  if (need.length) writeFileSync(f, `${have}${have && !have.endsWith('\n') ? '\n' : ''}# local build helpers of the publishing checkout\n${need.join('\n')}\n`);
}

/** Copy one tree and its blobs (no commit, no ref) from the source repository into the checkout's object store. */
export function importTree(sourceDir, dir, tree) {
  const objects = git(sourceDir, ['rev-list', '--objects', '--no-object-names', tree]);
  const pack = execFileSync('git', ['-C', sourceDir, 'pack-objects', '--stdout', '-q'], { input: objects, maxBuffer: 1024 * 1024 * 1024, env: cleanGitEnv() });
  execFileSync('git', ['-C', dir, 'unpack-objects', '-q'], { input: pack, maxBuffer: 1024 * 1024 * 1024, env: cleanGitEnv() });
  if (git(dir, ['cat-file', '-t', tree]).trim() !== 'tree') throw new Error('원본의 tree를 공개용 폴더로 옮기지 못했습니다.');
}

const HEADER_ALLOWED = /^(?:tree|parent|author|committer) /;

/** The header lines of a raw commit other than tree, parent, author and committer (gpgsig, mergetag, encoding, unknown, continuation lines). */
export function commitHeaderProblems(raw) {
  const cut = raw.indexOf('\n\n');
  const header = cut < 0 ? raw : raw.slice(0, cut);
  return header.split('\n').filter((l) => !HEADER_ALLOWED.test(l));
}

/**
  Check a commit object exactly: tree, parent (as given), author and
  committer with the identity, no other header, and the message byte for
  byte. Returns '' or a Korean reason.
*/
export function commitProblem(dir, commit, { tree, parent, identity, message }) {
  const raw = git(dir, ['cat-file', 'commit', commit]);
  const cut = raw.indexOf('\n\n');
  const header = raw.slice(0, cut).split('\n');
  const body = raw.slice(cut + 2);
  const who = `${identity.name} <${identity.email}> `;
  const extra = commitHeaderProblems(raw);
  if (extra.length) return `공개용 커밋에 허용하지 않는 머리글이 있습니다 (${[...new Set(extra.map((l) => l.split(' ')[0] || '(이어지는 줄)'))].join(', ')}).`;
  if (header[0] !== `tree ${tree}`) return '공개용 커밋의 tree가 원본 커밋의 tree와 다릅니다.';
  const parents = header.filter((l) => l.startsWith('parent ')).map((l) => l.slice(7));
  if (JSON.stringify(parents) !== JSON.stringify(parent ? [parent] : [])) return '공개용 커밋의 부모 커밋이 예상과 다릅니다.';
  const a = header.filter((l) => l.startsWith('author '));
  const c = header.filter((l) => l.startsWith('committer '));
  if (a.length !== 1 || c.length !== 1 || !a[0].startsWith(`author ${who}`) || !c[0].startsWith(`committer ${who}`)) return '공개용 커밋의 이름·주소가 정해진 것과 다릅니다.';
  if (body !== `${message}\n`) return '공개용 커밋의 메시지가 예상과 다릅니다.';
  return '';
}

/**
  Commit the source's tree in the checkout with the neutral identity, by
  plumbing: the tree and its blobs are copied in (no source commit or ref),
  \`git commit-tree\` makes the commit (no hooks, templates, attributes, ignore
  rules or index involved; --no-gpg-sign), the commit object is checked
  exactly (commitProblem) BEFORE the branch moves, then the branch, the
  index and HEAD^{tree} are checked again. Returns the new commit id, or
  null when the checkout's HEAD already has that tree.
*/
export function commitCheckout(dir, identity, message, { source, home, sourceDir, tree } = {}) {
  const problem = targetProblem(dir, { source, home });
  if (problem) throw new Error(problem);
  if (!sourceDir || !/^[0-9a-f]{40,64}$/.test(String(tree))) throw new Error('commitCheckout needs the source repository and its tree id');
  configureCheckout(dir, identity);
  importTree(sourceDir, dir, tree);
  const parent = headOf(dir);
  if (parent && git(dir, ['rev-parse', `${parent}^{tree}`]).trim() === tree) return null;
  // dates in UTC: the published commit does not carry this computer's time zone
  const when = `${Math.floor(Date.now() / 1000)} +0000`;
  const env = { GIT_AUTHOR_NAME: identity.name, GIT_AUTHOR_EMAIL: identity.email, GIT_COMMITTER_NAME: identity.name, GIT_COMMITTER_EMAIL: identity.email, GIT_AUTHOR_DATE: when, GIT_COMMITTER_DATE: when };
  // commit-tree runs no hook and reads no template; --no-gpg-sign and a UTF-8 encoding (no encoding header) are set explicitly
  const commit = git(dir, ['-c', 'i18n.commitEncoding=UTF-8', 'commit-tree', '--no-gpg-sign', tree, ...(parent ? ['-p', parent] : []), '-F', '-'], { env, input: `${message}\n` }).trim();
  const why = commitProblem(dir, commit, { tree, parent, identity, message });
  if (why) {
    git(dir, ['gc', '-q', '--prune=now']);
    throw new Error(`${why} 커밋하지 않았습니다.`);
  }
  git(dir, ['update-ref', '-m', 'publish', `refs/heads/${BRANCH}`, commit, parent ?? '0'.repeat(commit.length)]);
  git(dir, ['symbolic-ref', 'HEAD', `refs/heads/${BRANCH}`]);
  git(dir, ['read-tree', tree]);
  if (git(dir, ['rev-parse', 'HEAD^{tree}']).trim() !== tree || headOf(dir) !== commit) {
    undoLastCommit(dir, Boolean(parent));
    throw new Error('공개용 폴더의 커밋이 원본의 tree와 달라 되돌렸습니다.');
  }
  return commit;
}

/** '' when the checkout's files are exactly the tree's (content by blob id, executable bit, no extra file), else a Korean reason. */
export function worktreeProblem(dir, tree) {
  const entries = treeEntries(dir, tree);
  const have = [...walk(dir, { skipTop: PRESERVED }).keys()].sort();
  const want = entries.map((e) => e.path).sort();
  if (JSON.stringify(have) !== JSON.stringify(want)) return '공개용 폴더의 파일 목록이 커밋과 다릅니다.';
  const hashes = execFileSync('git', ['hash-object', '--no-filters', '--stdin-paths'], { input: entries.map((e) => join(dir, e.path)).join('\n') + '\n', encoding: 'utf8', env: cleanGitEnv(), maxBuffer: 64 * 1024 * 1024 }).trim().split('\n');
  const bad = entries.filter((e, i) => hashes[i] !== e.sha || ((statSync(join(dir, e.path)).mode & 0o111) !== 0) !== (e.mode === '100755')).map((e) => e.path);
  return bad.length ? `공개용 폴더의 파일이 커밋과 다릅니다: ${bad.slice(0, 5).join(', ')}` : '';
}

/** Move the checkout back to `commit` (what is published) and drop everything no longer reachable. */
export function resetCheckout(dir, commit) {
  git(dir, ['reset', '-q', '--hard', commit]);
  git(dir, ['reflog', 'expire', '--expire=now', '--all']);
  git(dir, ['gc', '-q', '--prune=now']);
}

/** True when the commit carries a signature header (gpgsig, gpgsig-sha256): a signing key can name its owner. */
export function hasSignature(dir, rev) {
  const raw = git(dir, ['cat-file', 'commit', rev]);
  const header = raw.slice(0, raw.indexOf('\n\n') < 0 ? raw.length : raw.indexOf('\n\n'));
  return /^gpgsig(?:-sha256)? /m.test(header);
}

/**
  Undo the last commit of the checkout (when its check fails) and drop the
  unreachable objects, so nothing of it can be pushed later.
*/
export function undoLastCommit(dir, hadParent = true) {
  if (hadParent) git(dir, ['reset', '-q', '--hard', 'HEAD~1']);
  else {
    git(dir, ['update-ref', '-d', `refs/heads/${BRANCH}`]);
    git(dir, ['read-tree', '--empty']);
  }
  git(dir, ['reflog', 'expire', '--expire=now', '--all']);
  git(dir, ['gc', '-q', '--prune=now']);
}

const sq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

/**
  The pre-push hook of the publishing checkout: every commit being pushed
  must carry the neutral identity as author and committer, and the gate's
  range mode (scripts/check.mjs --repo --range / --ref) must pass on it.
*/
export function prePushHook({ node = process.execPath, check, config, terms, identity }) {
  return `#!/bin/sh
# installed by scripts/publish-checkout.mjs (npm run publish:init): refuse a push whose
# commits carry another identity or hold private values (the gate's range mode).
NODE=${sq(node)}
CHECK=${sq(check)}
CONFIG=${sq(config)}
TERMS=${sq(terms)}
WHO=${sq(`${identity.name} <${identity.email}>`)}
unset GIT_DIR GIT_COMMON_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES GIT_NAMESPACE GIT_CONFIG GIT_CONFIG_COUNT GIT_CONFIG_PARAMETERS GIT_CONFIG_GLOBAL GIT_CONFIG_SYSTEM
# what the objects really say: no replace refs, no grafts
export GIT_NO_REPLACE_OBJECTS=1
export GIT_GRAFT_FILE=/dev/null/no-grafts
# git runs the hook in the checkout's top folder (so a moved checkout still works); it must be the tool's checkout
DIR=$(pwd -P)
if [ ! -f "$DIR/.git/${MARKER}" ]; then echo "올리지 않았습니다: 이 폴더는 이 도구가 만든 공개용 폴더가 아닙니다." >&2; exit 1; fi
if [ ! -f "$CHECK" ]; then echo "올리지 않았습니다: 검사 프로그램을 찾지 못했습니다 (사이트 폴더를 옮겼다면 npm run publish 를 한 번 실행하세요)." >&2; exit 1; fi
zero=0000000000000000000000000000000000000000
status=0
while read -r local_ref local_sha remote_ref remote_sha; do
  case "$remote_ref" in
    refs/heads/*) ;;
    *) echo "올리지 않았습니다: 브랜치만 올립니다 (태그나 다른 ref는 올리지 않습니다: $remote_ref)." >&2; status=1; continue ;;
  esac
  if [ "$local_sha" = "$zero" ]; then echo "올리지 않았습니다: 이 도구는 원격 브랜치를 지우지 않습니다." >&2; status=1; continue; fi
  if [ "$(git -C "$DIR" cat-file -t "$local_sha" 2>/dev/null)" != commit ]; then echo "올리지 않았습니다: 커밋이 아닌 것(태그 등)은 올리지 않습니다." >&2; status=1; continue; fi
  # a new branch, or a remote commit this checkout does not have (a replaced history): check all of it
  if [ "$remote_sha" = "$zero" ] || ! git -C "$DIR" cat-file -e "$remote_sha^{commit}" 2>/dev/null; then mode=--ref; revs="$local_sha"; else mode=--range; revs="$remote_sha..$local_sha"; fi
  who=$(git -C "$DIR" log --format='%an <%ae>%n%cn <%ce>' "$revs") || { echo "올리지 않았습니다: 올릴 커밋을 읽지 못했습니다." >&2; status=1; continue; }
  if printf '%s\\n' "$who" | grep -v -x -F -e "$WHO" | grep -q .; then
    echo "올리지 않았습니다: 정해진 공개용 이름·주소가 아닌 커밋이 있습니다." >&2
    status=1
    continue
  fi
  extra=0
  for c in $(git -C "$DIR" rev-list "$revs"); do
    # only tree, parent, author and committer headers: no gpgsig, mergetag, encoding or anything else
    if git -C "$DIR" cat-file commit "$c" | sed '/^$/q' | grep -v -E '^(tree|parent|author|committer) |^$' | grep -q .; then extra=1; fi
  done
  if [ "$extra" = 1 ]; then echo "올리지 않았습니다: 서명이나 다른 머리글(mergetag 등)이 붙은 커밋이 있습니다 (이름이 들어 있을 수 있습니다)." >&2; status=1; continue; fi
  "$NODE" "$CHECK" --repo $mode "$revs" --dir "$DIR" --config "$CONFIG" --terms "$TERMS" || { echo "올리지 않았습니다: 올릴 커밋을 검사했더니 문제가 있습니다 (위 목록)." >&2; status=1; }
done
exit $status
`;
}

export function installPrePushHook(dir, opts) {
  const hooks = join(dir, '.git', 'hooks');
  mkdirSync(hooks, { recursive: true });
  const hook = join(hooks, 'pre-push');
  writeFileSync(hook, prePushHook(opts));
  chmodSync(hook, 0o755);
  return hook;
}

export const REFUSE_HOOK_TAG = 'installed by scripts/publish-checkout.mjs: this repository is never pushed';

/**
  A pre-push hook for the private source repository that refuses every push.
  Leaves a hook it did not write alone (returns {installed: false, reason}).
*/
export function installRefusePushHook(sourceDir) {
  // a global core.hooksPath would send the hook to a shared folder: pin this repository's own (relative) first
  if (!gitOk(sourceDir, ['config', '--local', '--get', 'core.hooksPath'])) git(sourceDir, ['config', '--local', 'core.hooksPath', '.git/hooks']);
  const hooksRel = git(sourceDir, ['rev-parse', '--git-path', 'hooks']).trim();
  const hooks = isAbsolute(hooksRel) ? hooksRel : join(sourceDir, hooksRel);
  mkdirSync(hooks, { recursive: true });
  const hook = join(hooks, 'pre-push');
  if (existsSync(hook)) {
    const text = readFileSync(hook, 'utf8');
    if (!text.includes(REFUSE_HOOK_TAG) && !text.includes('installed by scripts/install-hooks.sh')) return { installed: false, hook, reason: 'a pre-push hook this tool did not write is there: left alone' };
  }
  writeFileSync(hook, `#!/bin/sh\n# ${REFUSE_HOOK_TAG}\n# (its history holds private values; publish with npm run publish, from the publishing checkout)\necho "이 저장소는 올리지 않습니다 (개인 원본). 공개는 npm run publish 로만 합니다." >&2\nexit 1\n`);
  chmodSync(hook, 0o755);
  return { installed: true, hook };
}

/** Where the pages of a published commit are recorded (inside .git, never published). */
export const pagesRecord = (dir, commit) => join(dir, '.git', 'drsp-publish', `pages-${commit}.json`);

export function savePages(dir, commit, pages) {
  if (!pages || !commit) return;
  const f = pagesRecord(dir, commit);
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(f, JSON.stringify(Object.fromEntries(pages), null, 1) + '\n');
}

export function loadPages(dir, commit) {
  if (!commit) return new Map();
  try {
    return new Map(Object.entries(JSON.parse(readFileSync(pagesRecord(dir, commit), 'utf8'))));
  } catch {
    return null;
  }
}
