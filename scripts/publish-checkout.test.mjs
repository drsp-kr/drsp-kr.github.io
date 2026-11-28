// Run with `npm test`. The pure helpers of scripts/publish-checkout.mjs, in temporary folders. Fake values only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  MARKER, MARKER_CONTENT, cleanGitEnv, cleanHooks, commitHeaderProblems, commitProblem, gitDirProblem, scrubProcessEnv, worktreeProblem, commitCheckout, cvFieldsChanged, exportTree, hasSignature, initCheckout, decideFiles, diffTrees, formatSummary, pageHashes, postTitle, prePushHook, summarise, syncTree,
  targetProblem, validateIdentity, installRefusePushHook,
} from './publish-checkout.mjs';

const tmp = (p = 'pc-') => mkdtempSync(join(tmpdir(), p));
const put = (root, rel, text = rel) => {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), text);
};
const checkout = () => {
  const dir = tmp('pc-target-');
  put(dir, `.git/${MARKER}`, JSON.stringify(MARKER_CONTENT));
  put(dir, '.git/config', '[core]\n');
  return dir;
};
const MACHINE = { name: 'Machine User', email: 'machine.user@host.example', account: 'machineacct', host: 'machinehost.local' };
const ID = { name: 'Sinmyung Park', email: '0+example@users.noreply.github.com' };

test('decideFiles keeps regular files and refuses links, submodules and never-published paths', () => {
  const e = (path, mode = '100644', type = 'blob') => ({ path, mode, type, sha: 'a'.repeat(40) });
  const r = decideFiles([
    e('src/pages/index.astro'), e('scripts/x.sh', '100755'), e('link', '120000'), e('vendor/lib', '160000', 'commit'),
    e('site.local.json'), e('site.private-terms.json'), e('public/cv/cv.docx'), e('.superpowers/notes.md'), e('mockups/a.html'), e('.env'),
    e('dist/index.html'), e('a/node_modules/x.js'),
  ]);
  assert.deepEqual(r.files.map((f) => f.path), ['src/pages/index.astro', 'scripts/x.sh']);
  assert.deepEqual(r.refused.map((x) => x.path).sort(), ['.env', '.superpowers/notes.md', 'a/node_modules/x.js', 'dist/index.html', 'link', 'mockups/a.html', 'public/cv/cv.docx', 'site.local.json', 'site.private-terms.json', 'vendor/lib']);
  assert.match(r.refused.find((x) => x.path === 'link').why, /symbolic link/);
});

test('validateIdentity refuses a missing, empty, placeholder or non-noreply identity', () => {
  assert.equal(validateIdentity(undefined, MACHINE).ok, false);
  assert.match(validateIdentity(undefined, MACHINE).reason, /publishIdentity/);
  assert.equal(validateIdentity({ name: '', email: ID.email }, MACHINE).ok, false);
  assert.equal(validateIdentity({ name: 'Sinmyung Park', email: '<id>+<login>@users.noreply.github.com' }, MACHINE).ok, false);
  assert.equal(validateIdentity({ name: 'Sinmyung Park', email: 'someone@example.com' }, MACHINE).ok, false);
  assert.equal(validateIdentity({ name: 'Sinmyung Park', email: 'example@users.noreply.github.com' }, MACHINE).ok, false, 'the old form without the id is refused');
  assert.equal(validateIdentity({ name: 'A <b>', email: ID.email }, MACHINE).ok, false);
});

test('validateIdentity refuses the machine identity and the account or host name', () => {
  const same = { ...MACHINE, email: ID.email };
  assert.match(validateIdentity(ID, same).reason, /기본 git 주소/);
  assert.equal(validateIdentity({ name: 'X', email: '0+machineacct@users.noreply.github.com' }, MACHINE).ok, false);
  assert.equal(validateIdentity({ name: 'X', email: '0+machinehost@users.noreply.github.com' }, MACHINE).ok, false);
  assert.equal(validateIdentity({ name: 'machineacct', email: ID.email }, MACHINE).ok, false);
  assert.equal(validateIdentity({ name: 'Jane Doe', email: ID.email }, { ...MACHINE, account: 'janedoe' }).ok, true, 'a name with a space is not the account name');
  const ok = validateIdentity({ name: ' Sinmyung Park ', email: ID.email }, MACHINE);
  assert.deepEqual(ok, { ok: true, name: 'Sinmyung Park', email: ID.email });
});

test('targetProblem refuses the root, the home folder, the source, inside it, its ancestors, and folders without the marker', () => {
  const home = tmp('pc-home-');
  const source = join(home, 'Documents', 'site');
  mkdirSync(source, { recursive: true });
  assert.match(targetProblem('relative/path', { source, home }), /절대 경로/);
  assert.match(targetProblem('/', { source, home }), /최상위|홈/);
  assert.match(targetProblem(home, { source, home }), /홈/);
  assert.match(targetProblem(source, { source, home }), /이 저장소 자체/);
  assert.match(targetProblem(join(source, 'publish'), { source, home }), /이 저장소 자체/);
  assert.match(targetProblem(join(home, 'Documents'), { source, home }), /상위 폴더/);
  const bare = join(home, 'Documents', 'other');
  mkdirSync(join(bare, '.git'), { recursive: true });
  assert.match(targetProblem(bare, { source, home }), /표시 파일/);
  writeFileSync(join(bare, '.git', MARKER), '{"createdBy":"someone else"}');
  assert.match(targetProblem(bare, { source, home }), /표시 파일/);
  writeFileSync(join(bare, '.git', MARKER), JSON.stringify(MARKER_CONTENT));
  assert.equal(targetProblem(bare, { source, home }), '');
  assert.equal(targetProblem(join(home, 'Documents', 'new'), { source, home, requireMarker: false }), '');
});

test('syncTree adds, updates and deletes files, keeps .git and build folders, and prunes empty folders', () => {
  const src = tmp('pc-src-');
  put(src, 'a.txt', 'new a');
  put(src, 'keep/b.txt', 'b');
  put(src, 'run.sh', '#!/bin/sh\n');
  chmodSync(join(src, 'run.sh'), 0o755);
  const target = checkout();
  put(target, 'a.txt', 'old a');
  put(target, 'keep/b.txt', 'b');
  put(target, 'gone/deep/c.txt', 'c');
  put(target, 'old.md', 'removed post');
  put(target, 'node_modules/x/index.js', 'x');
  put(target, 'dist/index.html', 'built');
  const r = syncTree(src, target, { source: tmp('pc-elsewhere-'), home: tmp('pc-home-') });
  assert.deepEqual(r, { added: ['run.sh'], updated: ['a.txt'], deleted: ['gone/deep/c.txt', 'old.md'] });
  assert.equal(readFileSync(join(target, 'a.txt'), 'utf8'), 'new a');
  assert.equal(existsSync(join(target, 'gone')), false, 'empty folders pruned');
  assert.equal(existsSync(join(target, 'old.md')), false);
  assert.equal(statSync(join(target, 'run.sh')).mode & 0o111, 0o111);
  assert.equal(readFileSync(join(target, '.git', 'config'), 'utf8'), '[core]\n', '.git untouched');
  assert.ok(existsSync(join(target, '.git', MARKER)));
  assert.ok(existsSync(join(target, 'node_modules/x/index.js')) && existsSync(join(target, 'dist/index.html')));
  const again = syncTree(src, target, { source: tmp('pc-elsewhere-'), home: tmp('pc-home-') });
  assert.deepEqual(again, { added: [], updated: [], deleted: [] });
});

test('syncTree never touches a nested .git name and removes links without following them', () => {
  const src = tmp('pc-src-');
  put(src, 'a.txt', 'a');
  const target = checkout();
  const outside = tmp('pc-outside-');
  put(outside, 'precious.txt', 'keep me');
  symlinkSync(join(outside, 'precious.txt'), join(target, 'a.txt'));
  symlinkSync(outside, join(target, 'linkdir'));
  syncTree(src, target, { source: tmp('pc-elsewhere-'), home: tmp('pc-home-') });
  assert.equal(readFileSync(join(outside, 'precious.txt'), 'utf8'), 'keep me', 'the link target is untouched');
  assert.equal(readFileSync(join(target, 'a.txt'), 'utf8'), 'a');
  assert.equal(existsSync(join(target, 'linkdir')), false);
  const bad = tmp('pc-src-');
  put(bad, '.git/config', 'x');
  assert.throws(() => syncTree(bad, checkout(), { source: tmp('pc-elsewhere-'), home: tmp('pc-home-') }), /reserved path/);
});

test('syncTree refuses a folder that is not a publishing checkout, the source and the home folder', () => {
  const src = tmp('pc-src-');
  put(src, 'a.txt', 'a');
  const plain = tmp('pc-plain-');
  put(plain, 'important.txt', 'do not delete');
  assert.throws(() => syncTree(src, plain, { source: tmp('pc-elsewhere-') }), /공개용 폴더/);
  assert.equal(readFileSync(join(plain, 'important.txt'), 'utf8'), 'do not delete');
  const home = tmp('pc-home-');
  put(home, `.git/${MARKER}`, JSON.stringify(MARKER_CONTENT));
  assert.throws(() => syncTree(src, home, { source: tmp('pc-elsewhere-'), home }), /홈/);
  const repo = checkout();
  assert.throws(() => syncTree(src, repo, { source: repo, home: tmp('pc-home-') }), /이 저장소/);
});

test('diffTrees and diffPages name added, removed and changed paths', () => {
  const d = diffTrees(new Map([['a', '1'], ['b', '2'], ['c', '3']]), new Map([['a', '1'], ['b', '9'], ['d', '4']]));
  assert.deepEqual(d, { added: ['d'], removed: ['c'], changed: ['b'] });
});

test('postTitle reads the frontmatter title, quoted or not', () => {
  assert.equal(postTitle('---\ntitle: Plain title\ndate: 2026-01-01\n---\nbody', 's'), 'Plain title');
  assert.equal(postTitle("---\ntitle: 'It''s quoted'\n---\n", 's'), "It's quoted");
  assert.equal(postTitle('no frontmatter', 'the-slug'), 'the-slug');
});

test('cvFieldsChanged names the fields and never returns their values', () => {
  const a = JSON.stringify({ name: 'X', profile: 'old', experience: [{ title: 'A' }] });
  const b = JSON.stringify({ name: 'X', profile: 'new secret words', experience: [{ title: 'A' }], honours: ['h'] });
  assert.deepEqual(cvFieldsChanged(a, b), ['profile', 'honours']);
});

test('summarise and formatSummary: posts by title, CV fields by name only, PDFs, pages and other files', () => {
  const md = (t) => `---\ntitle: ${t}\ndate: 2026-01-01\n---\ntext\n`;
  const files = {
    old: { 'src/content/posts/kept.md': md('Kept post'), 'src/content/posts/gone.md': md('Gone post'), 'public/posts/kept/kept-1.png': 'p1', 'src/data/cv.json': JSON.stringify({ profile: 'Phone 0000 secret' }), 'public/cv/Sinmyung-Park-CV.pdf': 'pdf1', 'scripts/tool.mjs': 'a', 'src/styles/base.css': 'a' },
    new: { 'src/content/posts/kept.md': md('Kept post'), 'src/content/posts/new.md': md('A new post'), 'public/posts/kept/kept-1.png': 'p2', 'src/data/cv.json': JSON.stringify({ profile: 'Another secret' }), 'public/cv/Sinmyung-Park-CV.pdf': 'pdf2', 'scripts/tool.mjs': 'b', 'src/styles/base.css': 'b' },
  };
  const map = (o) => new Map(Object.entries(o).map(([k, v]) => [k, v]));
  const s = summarise({
    oldTree: map(files.old), newTree: map(files.new),
    readOld: (p) => files.old[p], readNew: (p) => files.new[p],
    oldPages: new Map([['/', '1'], ['/writing/gone/', '2']]), newPages: new Map([['/', '9'], ['/writing/new/', '3']]),
  });
  assert.deepEqual(s.posts.added.map((p) => p.title), ['A new post']);
  assert.deepEqual(s.posts.updated.map((p) => p.title), ['Kept post'], 'an image change updates its post');
  assert.deepEqual(s.posts.removed.map((p) => p.title), ['Gone post']);
  assert.deepEqual(s.cv, { changed: true, fields: ['profile'] });
  assert.deepEqual(s.pdfs.map((p) => p.name), ['CV PDF']);
  assert.deepEqual(s.siteCode, ['src/styles/base.css']);
  assert.deepEqual(s.tools, ['scripts/tool.mjs']);
  const text = formatSummary(s, { against: '지금 공개된 사이트' }).join('\n');
  assert.match(text, /새 글 1개: "A new post"/);
  assert.match(text, /고친 글 1개: "Kept post"/);
  assert.match(text, /내리는 글 1개: "Gone post"/);
  assert.match(text, /CV 내용: 바뀜 \(바뀐 항목: profile\)/);
  assert.match(text, /CV PDF 바뀜, 학위논문 PDF 그대로/);
  assert.match(text, /새로 생기는 쪽 1개: \/writing\/new\//);
  assert.match(text, /없어지는 쪽 1개: \/writing\/gone\//);
  assert.match(text, /내용이 바뀌는 쪽 1개: \//);
  assert.doesNotMatch(text, /secret|0000/, 'no CV value is printed');
});

test('formatSummary words a first publication as first uploads', () => {
  const s = summarise({ oldTree: new Map(), newTree: new Map([['src/data/cv.json', '1'], ['src/pages/a.astro', '2'], ['README.md', '3']]), readOld: () => null, readNew: (p) => (p.endsWith('.json') ? '{"name":"N"}' : '') });
  const text = formatSummary(s, { against: '아직 공개된 것이 없는 상태' }).join('\n');
  assert.match(text, /CV 내용: 처음 올라감 \(항목: name\)/);
  assert.match(text, /사이트 코드·디자인 파일 1개 처음 올라감/);
  assert.match(text, /도구·문서 파일 1개 처음 올라감/);
});

test('formatSummary says when nothing changed', () => {
  const m = new Map([['a', '1']]);
  const s = summarise({ oldTree: m, newTree: new Map(m), readOld: () => '', readNew: () => '' });
  assert.equal(s.nothing, true);
  assert.deepEqual(formatSummary(s), ['지금 공개된 사이트와 비교해 바뀐 것이 없습니다.']);
});

test('pageHashes maps built files to routes', () => {
  const dist = tmp('pc-dist-');
  put(dist, 'index.html', 'home');
  put(dist, 'about/index.html', 'about');
  put(dist, '404.html', 'nf');
  put(dist, 'robots.txt', 'r');
  assert.deepEqual([...pageHashes(dist).keys()].sort(), ['/', '/404.html', '/about/']);
  assert.equal(pageHashes(join(dist, 'missing')), null);
});

test('prePushHook quotes its paths and checks the identity and the pushed range', () => {
  const h = prePushHook({ node: '/n o/node', check: "/a b/it's/check.mjs", dir: '/p', config: '/c', terms: '/t', identity: ID });
  assert.match(h, /CHECK='\/a b\/it'\\''s\/check\.mjs'/);
  assert.match(h, /WHO='Sinmyung Park <0\+example@users\.noreply\.github\.com>'/);
  assert.match(h, /--repo \$mode "\$revs"/);
  assert.match(h, /grep -v -x -F/);
});

/* ---------- git-backed helpers ---------- */

const CLEAN = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/.test(k)));
const g = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', env: CLEAN });
function repo(files) {
  const dir = tmp('pc-repo-');
  for (const [k, v] of Object.entries(files)) put(dir, k, v);
  g(dir, 'init', '-q', '-b', 'main');
  g(dir, 'add', '-A');
  g(dir, '-c', 'user.name=Machine User', '-c', 'user.email=machine.user@host.example', 'commit', '-q', '-m', 'x');
  return dir;
}

test('exportTree refuses a tracked .gitattributes with export-subst, ident or filter', () => {
  for (const attr of ['*.txt export-subst', '*.md ident', '*.js filter=lfs diff=lfs']) {
    const src = repo({ '.gitattributes': `${attr}\n`, 'a.txt': 'by $Format:%ae$\n' });
    assert.throws(() => exportTree(src), /\.gitattributes/, attr);
  }
  const ok = repo({ '.gitattributes': '*.pdf binary\n', 'a.txt': 'plain\n' });
  const e = exportTree(ok);
  assert.equal(readFileSync(join(e.dir, 'a.txt'), 'utf8'), 'plain\n');
});

test('exportTree verifies every exported file against its blob id (attributes outside the tree count too)', () => {
  const src = repo({ 'a.txt': 'by $Format:%ae$\n', 'b.txt': 'plain\n' });
  put(src, '.git/info/attributes', '*.txt export-subst\n');
  assert.throws(() => exportTree(src), /blob/);
  rmSync(join(src, '.git/info/attributes'));
  const e = exportTree(src);
  for (const f of e.files) {
    assert.equal(execFileSync('git', ['hash-object', '--no-filters', join(e.dir, f.path)], { encoding: 'utf8', env: CLEAN }).trim(), f.sha);
  }
  assert.equal(readFileSync(join(e.dir, 'a.txt'), 'utf8'), 'by $Format:%ae$\n', 'no machine email substituted');
});

test('cleanGitEnv strips injected configuration; a commit in the checkout is never signed', () => {
  const saved = { ...process.env };
  try {
    Object.assign(process.env, { GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: 'commit.gpgsign', GIT_CONFIG_VALUE_0: 'true', GIT_CONFIG_KEY_1: 'gpg.program', GIT_CONFIG_VALUE_1: '/nonexistent/gpg', GIT_CONFIG: '/nonexistent/config', GIT_CONFIG_GLOBAL: '/nonexistent/global' });
    const env = cleanGitEnv();
    assert.equal(Object.keys(env).some((k) => /^GIT_CONFIG/.test(k)), false);
    const { dir, c } = publishOnce(repo({ 'a.txt': 'a' }));
    assert.ok(c);
    assert.equal(hasSignature(dir, 'HEAD'), false);
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
});

test('hasSignature sees a gpgsig header', () => {
  const dir = repo({ 'a.txt': 'a' });
  const signer = join(tmp('pc-signer-'), 'fake-gpg');
  writeFileSync(signer, '#!/bin/sh\ncat >/dev/null\necho "[GNUPG:] SIG_CREATED D 1 8 00 0 X" >&2\nprintf -- "-----BEGIN PGP SIGNATURE-----\\nfake\\n-----END PGP SIGNATURE-----\\n"\n');
  chmodSync(signer, 0o755);
  put(dir, 'b.txt', 'b');
  g(dir, 'add', '-A');
  g(dir, '-c', 'user.name=M', '-c', 'user.email=m@example.org', '-c', `gpg.program=${signer}`, '-c', 'user.signingkey=X', 'commit', '-q', '-S', '-m', 'signed');
  assert.equal(hasSignature(dir, 'HEAD'), true);
  assert.equal(hasSignature(dir, 'HEAD~1'), false);
});

test('validateIdentity also refuses the global git email', () => {
  assert.equal(validateIdentity(ID, { ...MACHINE, emails: ['other@example.org', ID.email.toUpperCase()] }).ok, false);
  assert.equal(validateIdentity(ID, { ...MACHINE, emails: ['other@example.org'] }).ok, true);
});

test('the pre-push hook refuses refs outside refs/heads, non-commit objects, deletions and signed commits', () => {
  const h = prePushHook({ node: '/n', check: '/c', dir: '/p', config: '/c', terms: '/t', identity: ID });
  assert.match(h, /refs\/heads\/\*\)/);
  assert.match(h, /cat-file -t/);
  assert.match(h, /gpgsig/);
});


/* ---------- the published commit is the source tree, exactly ---------- */

const signerScript = () => {
  const f = join(tmp('pc-signer-'), 'fake-gpg');
  writeFileSync(f, '#!/bin/sh\ncat >/dev/null\necho "[GNUPG:] SIG_CREATED D 1 8 00 0 X" >&2\nprintf -- "-----BEGIN PGP SIGNATURE-----\\nfake\\n-----END PGP SIGNATURE-----\\n"\n');
  chmodSync(f, 0o755);
  return f;
};

/** Run fn with a temporary HOME holding this global git config (and no other git environment). */
function withGlobalConfig(text, fn) {
  const saved = { ...process.env };
  const home = tmp('pc-gh-');
  writeFileSync(join(home, '.gitconfig'), text);
  try {
    process.env.HOME = home;
    process.env.XDG_CONFIG_HOME = join(home, '.config');
    return fn();
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
}

/** export the source HEAD, sync it into a fresh checkout and commit its tree there. */
function publishOnce(src, { dir: given, message = 'first', before } = {}) {
  const home = tmp('pc-home-');
  const dir = given ?? join(home, 'pub');
  if (!given) initCheckout(dir, ID, { source: src, home });
  if (before) before(dir);
  const tree = g(src, 'rev-parse', 'HEAD^{tree}').trim();
  const e = exportTree(src, 'HEAD');
  syncTree(e.dir, dir, { source: src, home: tmp('pc-h2-') });
  const c = commitCheckout(dir, ID, message, { source: src, home: tmp('pc-h3-'), sourceDir: src, tree });
  return { dir, c, tree };
}

test('the checkout commit has exactly the source tree, the message and four headers, and no source commit object', () => {
  const src = repo({ 'a.txt': 'a\n', 'docs/b.md': 'b\n' });
  const { dir, c, tree } = publishOnce(src, { message: 'Publish the site (2026-01-01)' });
  assert.equal(g(dir, 'rev-parse', 'HEAD^{tree}').trim(), tree);
  assert.equal(g(dir, 'log', '-1', '--format=%B'), 'Publish the site (2026-01-01)\n\n');
  assert.deepEqual(commitHeaderProblems(g(dir, 'cat-file', 'commit', c)), []);
  assert.equal(worktreeProblem(dir, tree), '');
  const commits = g(dir, 'cat-file', '--batch-all-objects', '--batch-check=%(objecttype) %(objectname)').split('\n').filter((l) => l.startsWith('commit ')).map((l) => l.slice(7));
  assert.deepEqual(commits, [c], 'the only commit object is the checkout\'s own');
  assert.equal(spawnOk(dir, 'cat-file', '-e', g(src, 'rev-parse', 'HEAD').trim()), false);
  assert.equal(existsSync(join(dir, '.git/objects/info/alternates')), false);
  assert.equal(gitDirProblem(dir, src), '');
  // the same tree again: no new commit
  assert.equal(commitCheckout(dir, ID, 'again', { source: src, home: tmp('pc-h4-'), sourceDir: src, tree }), null);
});
const spawnOk = (dir, ...args) => {
  try {
    execFileSync('git', ['-C', dir, ...args], { stdio: 'ignore', env: CLEAN });
    return true;
  } catch {
    return false;
  }
};

test('hooks in the checkout and a global commit template change nothing: message and tree exact', () => {
  const src = repo({ 'a.txt': 'a\n' });
  const evil = '#!/bin/sh\necho "machine.user@host.example" >> "$1"\nexit 0\n';
  const { dir, tree } = publishOnce(src, {
    message: 'Exact message',
    before: (d) => {
      for (const h of ['prepare-commit-msg', 'commit-msg', 'pre-commit', 'post-commit']) {
        put(d, `.git/hooks/${h}`, evil);
        chmodSync(join(d, '.git/hooks', h), 0o755);
      }
      g(d, 'config', 'commit.template', join(d, '.git', 'hooks', 'commit-msg'));
    },
  });
  assert.equal(g(dir, 'log', '-1', '--format=%B'), 'Exact message\n\n');
  assert.equal(g(dir, 'rev-parse', 'HEAD^{tree}').trim(), tree);
  assert.deepEqual(cleanHooks(dir).sort(), ['commit-msg', 'post-commit', 'pre-commit', 'prepare-commit-msg']);
  assert.deepEqual(readdirSync(join(dir, '.git/hooks')), [], 'every hook but pre-push removed');
  put(dir, '.git/hooks/pre-push', '#!/bin/sh\n');
  assert.deepEqual(cleanHooks(dir), []);
  assert.ok(existsSync(join(dir, '.git/hooks/pre-push')));
});

test('initCheckout copies nothing from a global init.templateDir', () => {
  const t = tmp('pc-tpl-');
  put(t, 'hooks/prepare-commit-msg', '#!/bin/sh\necho machine >> "$1"\n');
  put(t, 'info/exclude', '*.md\n');
  withGlobalConfig(`[init]\n\ttemplateDir = ${t}\n`, () => {
    const home = tmp('pc-home-');
    const dir = join(home, 'pub');
    initCheckout(dir, ID, { source: tmp('pc-elsewhere-'), home });
    assert.equal(existsSync(join(dir, '.git/hooks/prepare-commit-msg')), false);
    assert.doesNotMatch(readFileSync(join(dir, '.git/info/exclude'), 'utf8'), /\*\.md/);
  });
});

test('a global or local commit.gpgsign with a working signer still gives an unsigned commit', () => {
  const signer = signerScript();
  withGlobalConfig(`[commit]\n\tgpgsign = true\n[gpg]\n\tprogram = ${signer}\n[user]\n\tsigningkey = X\n`, () => {
    const { dir } = publishOnce(repo({ 'a.txt': 'a\n' }));
    assert.equal(hasSignature(dir, 'HEAD'), false);
  });
  const src = repo({ 'a.txt': 'a\n' });
  const { dir } = publishOnce(src, {
    before: (d) => {
      g(d, 'config', 'commit.gpgsign', 'true');
      g(d, 'config', 'gpg.program', signer);
      g(d, 'config', 'user.signingkey', 'X');
    },
  });
  assert.equal(hasSignature(dir, 'HEAD'), false);
});

test('a CRLF blob under text=auto with a global core.autocrlf=true is published byte for byte', () => {
  const src = repo({ 'win.txt': 'line one\r\nline two\r\n', 'unix.txt': 'plain\nlines\n' });
  put(src, '.gitattributes', '* text=auto\n');
  g(src, 'add', '.gitattributes');
  g(src, '-c', 'user.name=M', '-c', 'user.email=m@example.org', 'commit', '-q', '-m', 'attrs');
  withGlobalConfig('[core]\n\tautocrlf = true\n', () => {
    const { dir, tree } = publishOnce(src);
    assert.equal(g(dir, 'rev-parse', 'HEAD^{tree}').trim(), tree);
    assert.equal(readFileSync(join(dir, 'win.txt'), 'utf8'), 'line one\r\nline two\r\n');
    assert.equal(readFileSync(join(dir, 'unix.txt'), 'utf8'), 'plain\nlines\n');
    assert.equal(worktreeProblem(dir, tree), '');
  });
});

test('a force-added file that the tracked .gitignore matches is published', () => {
  const src = repo({ '.gitignore': 'kept.log\n', 'a.txt': 'a\n' });
  put(src, 'kept.log', 'tracked on purpose\n');
  g(src, 'add', '-f', 'kept.log');
  g(src, '-c', 'user.name=M', '-c', 'user.email=m@example.org', 'commit', '-q', '-m', 'force');
  const { dir, tree } = publishOnce(src);
  assert.equal(g(dir, 'rev-parse', 'HEAD^{tree}').trim(), tree);
  assert.match(g(dir, 'ls-tree', '--name-only', 'HEAD'), /kept\.log/);
});

test('commitHeaderProblems lists every header but tree, parent, author and committer', () => {
  const base = 'tree ' + 'a'.repeat(40) + '\nauthor A <a@b> 1 +0000\ncommitter A <a@b> 1 +0000\n';
  assert.deepEqual(commitHeaderProblems(`${base}\nmsg\n`), []);
  assert.deepEqual(commitHeaderProblems(`${base}encoding ISO-8859-1\n\nmsg\n`), ['encoding ISO-8859-1']);
  assert.deepEqual(commitHeaderProblems(`${base}mergetag object x\n tagger M <machine.user@host.example> 1 +0000\n\nmsg\n`), ['mergetag object x', ' tagger M <machine.user@host.example> 1 +0000']);
  assert.equal(commitHeaderProblems(`${base}gpgsig -----BEGIN\n x\n\nm\n`).length, 2);
  assert.deepEqual(commitHeaderProblems(`${base}x-note machine\n\nm\n`), ['x-note machine']);
});

test('worktreeProblem notices a changed, an extra and a missing file', () => {
  const src = repo({ 'a.txt': 'a\n', 'b.txt': 'b\n' });
  const { dir, tree } = publishOnce(src);
  writeFileSync(join(dir, 'a.txt'), 'changed\n');
  assert.match(worktreeProblem(dir, tree), /a\.txt/);
  writeFileSync(join(dir, 'a.txt'), 'a\n');
  writeFileSync(join(dir, 'extra.txt'), 'x');
  assert.match(worktreeProblem(dir, tree), /목록/);
  rmSync(join(dir, 'extra.txt'));
  rmSync(join(dir, 'b.txt'));
  assert.match(worktreeProblem(dir, tree), /목록/);
});

test('gitDirProblem refuses alternates and a checkout that is the source', () => {
  const src = repo({ 'a.txt': 'a\n' });
  const { dir } = publishOnce(src);
  put(dir, '.git/objects/info/alternates', join(src, '.git', 'objects') + '\n');
  assert.match(gitDirProblem(dir, src), /alternates/);
  assert.match(gitDirProblem(src, src), /같습니다/);
});

test('cleanGitEnv and scrubProcessEnv keep only the allowlist', () => {
  const base = { GIT_DIR: '/x', GIT_COMMON_DIR: '/x', GIT_WORK_TREE: '/x', GIT_INDEX_FILE: '/x', GIT_OBJECT_DIRECTORY: '/x', GIT_ALTERNATE_OBJECT_DIRECTORIES: '/x', GIT_NAMESPACE: 'n', GIT_NEW_THING: '1', GIT_SSH_COMMAND: 'ssh', GIT_ASKPASS: 'a', GIT_TRACE: '1', PATH: '/bin' };
  assert.deepEqual(Object.keys(cleanGitEnv({}, base)).sort(), ['GIT_ASKPASS', 'GIT_GRAFT_FILE', 'GIT_NO_REPLACE_OBJECTS', 'GIT_SSH_COMMAND', 'GIT_TRACE', 'PATH']);
  const env = { ...base };
  assert.equal(scrubProcessEnv(env).length, 8);
  assert.deepEqual(Object.keys(env).sort(), ['GIT_ASKPASS', 'GIT_SSH_COMMAND', 'GIT_TRACE', 'PATH']);
});

test('a commit encoding set in the checkout or globally adds no encoding header', () => {
  withGlobalConfig('[i18n]\n\tcommitEncoding = ISO-8859-1\n', () => {
    const { dir, c } = publishOnce(repo({ 'a.txt': 'a\n' }));
    assert.deepEqual(commitHeaderProblems(g(dir, 'cat-file', 'commit', c)), []);
  });
});

test('commitProblem refuses an extra header, another tree, parent, identity or message', () => {
  const src = repo({ 'a.txt': 'a\n' });
  const { dir, c, tree } = publishOnce(src, { message: 'm' });
  const ok = { tree, parent: null, identity: ID, message: 'm' };
  assert.equal(commitProblem(dir, c, ok), '');
  const raw = g(dir, 'cat-file', 'commit', c);
  const forge = (text) => execFileSync('git', ['-C', dir, 'hash-object', '-t', 'commit', '-w', '--stdin'], { input: text, encoding: 'utf8', env: CLEAN }).trim();
  const withHeader = forge(raw.replace('\n\n', '\nx-note machine.user@host.example\n\n'));
  assert.match(commitProblem(dir, withHeader, ok), /머리글/);
  const mergetag = forge(raw.replace('\n\n', '\nmergetag object ' + c + '\n tagger M <machine.user@host.example> 1 +0000\n\n'));
  assert.match(commitProblem(dir, mergetag, ok), /머리글/);
  assert.match(commitProblem(dir, c, { ...ok, tree: '0'.repeat(40) }), /tree/);
  assert.match(commitProblem(dir, c, { ...ok, parent: c }), /부모/);
  assert.match(commitProblem(dir, c, { ...ok, identity: { name: 'X', email: ID.email } }), /이름·주소/);
  assert.match(commitProblem(dir, c, { ...ok, message: 'other' }), /메시지/);
});

/* ---------- moved folders, replace refs, dates ---------- */

test('the checkout\'s hooks path is relative, so a moved checkout keeps its hook', () => {
  const { dir } = publishOnce(repo({ 'a.txt': 'a\n' }));
  assert.equal(g(dir, 'config', 'core.hooksPath').trim(), '.git/hooks');
  const moved = `${dir}-moved`;
  execFileSync('mv', [dir, moved]);
  assert.equal(g(moved, 'rev-parse', '--git-path', 'hooks').trim(), '.git/hooks');
});

test('cleanGitEnv turns replace refs and grafts off for every git command', () => {
  const env = cleanGitEnv({}, { PATH: '/bin', GIT_NO_REPLACE_OBJECTS: '0', GIT_GRAFT_FILE: '/elsewhere' });
  assert.equal(env.GIT_NO_REPLACE_OBJECTS, '1');
  assert.equal(env.GIT_GRAFT_FILE, '/dev/null/no-grafts', 'a path that can never exist: no grafts, and no deprecation hint');
});

test('the pre-push hook ignores replace refs and grafts', () => {
  const h = prePushHook({ node: '/n', check: '/c.mjs', config: '/c', terms: '/t', identity: ID });
  assert.match(h, /export GIT_NO_REPLACE_OBJECTS=1/);
  assert.match(h, /export GIT_GRAFT_FILE=\/dev\/null\/no-grafts/);
  assert.doesNotMatch(h, /^DIR='/m, 'the checkout folder is where git runs the hook, not a fixed path');
});

test('a checkout commit carries UTC dates (+0000)', () => {
  const { dir, c } = publishOnce(repo({ 'a.txt': 'a\n' }));
  const raw = g(dir, 'cat-file', 'commit', c);
  assert.match(raw, /^author .* \d+ \+0000$/m);
  assert.match(raw, /^committer .* \d+ \+0000$/m);
});

test('the refusing hook goes into the repository\'s own hooks folder even with a global core.hooksPath', () => {
  const src = repo({ 'a.txt': 'a\n' });
  const home = tmp('pc-ghome-');
  const globalHooks = join(home, 'global-hooks');
  mkdirSync(globalHooks);
  writeFileSync(join(home, '.gitconfig'), `[core]\n\thooksPath = ${globalHooks}\n`);
  const saved = process.env.HOME;
  process.env.HOME = home;
  try {
    const r = installRefusePushHook(src);
    assert.equal(r.installed, true);
    assert.deepEqual(readdirSync(globalHooks), [], 'nothing written to the global folder');
    assert.ok(existsSync(join(src, '.git', 'hooks', 'pre-push')));
    assert.equal(g(src, 'config', '--local', 'core.hooksPath').trim(), '.git/hooks');
  } finally {
    process.env.HOME = saved;
  }
});

test('a grafts file is still ignored, and git prints no "grafts is deprecated" hint', () => {
  const src = repo({ 'a.txt': 'a\n' });
  put(src, 'b.txt', 'b\n');
  g(src, 'add', '-A');
  g(src, '-c', 'user.name=M', '-c', 'user.email=m@example.org', 'commit', '-q', '-m', 'second');
  const head = g(src, 'rev-parse', 'HEAD').trim();
  // a graft that cuts the history after HEAD (HEAD with no parent)
  writeFileSync(join(src, '.git', 'info', 'grafts'), `${head}\n`);
  assert.equal(g(src, 'rev-list', '--count', 'HEAD').trim(), '1', 'plain git follows the graft');
  const code = `import { git } from ${JSON.stringify(new URL('./publish-checkout.mjs', import.meta.url).href)};\nprocess.stdout.write(git(${JSON.stringify(src)}, ['rev-list', '--count', 'HEAD']));`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', env: CLEAN });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), '2', 'the tools see the real history');
  assert.doesNotMatch(r.stderr, /hint:|graft/i);
});
