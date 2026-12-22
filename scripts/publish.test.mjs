// Run with `npm test`. scripts/publish.mjs end to end in temporary folders: a fake source
// repository (with a fake "machine" identity), a fake publishing checkout and a fake bare
// remote. The checks are the gate's real rules (check-repo.mjs) with fake private values, and
// the publishing checkout's real pre-push hook runs the real scripts/check.mjs range mode on
// every push. Nothing here touches the network or the real repositories.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, writeFileSync } from 'node:fs';
const readlinkOf = (p) => readlinkSync(p);
import { hostname, tmpdir, userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import { explainGateFailure, finalResult, linkNodeModules, publishDirOf, pushRejectedByRemote, runPublish } from './publish.mjs';
import { MARKER, REFUSE_HOOK_TAG, installRefusePushHook } from './publish-checkout.mjs';
import { makeContext } from './check-rules.mjs';
import { checkHistory, checkHygiene, checkRepo } from './check-repo.mjs';
import { runRefresh } from './refresh.mjs';
import { syncPosts } from './sync-posts.mjs';
import { FAKE, FAKE_CV_DATA, FAKE_TERMS } from './check-fixtures.mjs';

const NEUTRAL = { name: 'Sinmyung Park', email: '0+example@users.noreply.github.com' };
const WHO = `${NEUTRAL.name} <${NEUTRAL.email}>`;
const MACHINE = { name: 'Machine User', email: 'machine.user@host.example', account: 'machineacct', host: 'machinehost' };
const CLEAN_ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/.test(k)));
const git = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', env: CLEAN_ENV });
const put = (root, rel, text) => {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), text);
};
const post = (title, body = 'Some text.') => `---\ntitle: ${title}\ndate: 2026-01-01\nlang: en\nsummary: A summary.\n---\n\n${body}\n`;

function world() {
  const root = mkdtempSync(join(tmpdir(), 'publish-e2e-'));
  const home = join(root, 'home');
  const src = join(home, 'Documents', 'site');
  const publishDir = join(home, 'Documents', 'site-publish');
  const remote = join(root, 'remote.git');
  const cv = join(root, 'cvsrc');
  mkdirSync(src, { recursive: true });
  mkdirSync(cv);
  writeFileSync(join(cv, 'cv_data.py'), FAKE_CV_DATA);
  const files = {
    '.gitignore': 'site.local.json\nsite.private-terms.json\nnode_modules/\ndist/\n.astro/\n',
    'astro.config.mjs': "export default { site: 'https://example.github.io' };\n",
    'site.privacy.json': JSON.stringify({ showNationality: true, showMilitary: true, showAiTools: true }),
    'src/pages/index.astro': '<h1>Home</h1>\n',
    'src/data/cv.json': JSON.stringify({ name: 'Sinmyung Park', profile: 'Researcher.' }),
    'src/content/posts/.sync-posts-owned': '',
    'public/posts/.sync-posts-owned': '',
    'scripts/run.sh': '#!/bin/sh\necho ok\n',
  };
  for (const [k, v] of Object.entries(files)) put(src, k, v);
  git(src, 'init', '-q', '-b', 'main');
  git(src, 'config', 'user.name', MACHINE.name);
  git(src, 'config', 'user.email', MACHINE.email);
  git(src, 'add', '-A');
  git(src, 'commit', '-q', '-m', 'start');
  const config = (identity) => writeFileSync(join(src, 'site.local.json'), JSON.stringify({ cvSource: cv, publishDir, publishIdentity: identity }));
  config({ name: 'Sinmyung Park', email: '<id>+<login>@users.noreply.github.com' });
  writeFileSync(join(src, 'site.private-terms.json'), JSON.stringify(FAKE_TERMS));
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote], { env: CLEAN_ENV });

  const c = makeContext({ priv: FAKE, terms: FAKE_TERMS, flags: { showNationality: true, showMilitary: true, showAiTools: true }, account: userInfo().username, host: hostname() });
  const calls = [];
  const gates = [];
  let posts = {};
  const deps = {
    siteDir: src,
    home,
    machine: MACHINE,
    // the refresh: the vault's public posts, as the sync would write them
    refresh: async (dir) => {
      calls.push('refresh');
      for (const f of execFileSync('ls', [join(dir, 'src/content/posts')], { encoding: 'utf8' }).split('\n').filter((n) => n.endsWith('.md'))) rmSync(join(dir, 'src/content/posts', f));
      for (const [slug, text] of Object.entries(posts)) put(dir, `src/content/posts/${slug}.md`, text);
      return { ok: true, pdf: {} };
    },
    // the day-to-day check: the gate's real repository rules on the working tree
    dayGate: async (dir) => {
      calls.push('dayGate');
      return { ok: checkRepo(dir, c).errors.length === 0 };
    },
    // the full check on the publishing checkout: working tree and ALL of its history
    publishGate: async (dir) => {
      calls.push('publishGate');
      gates.push({ dir, head: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim(), commits: checkHistory(dir, c, { revs: ['HEAD'] }).commits });
      const ok = checkRepo(dir, c).errors.length === 0 && checkHistory(dir, c, { revs: ['HEAD'] }).errors.length === 0;
      return { ok, passed: ok };
    },
  };
  const lines = [];
  const publish = async (...argv) => {
    lines.length = 0;
    const code = await runPublish(argv, { ...deps, out: (s) => lines.push(s) });
    return { code, text: lines.join('\n') };
  };
  return { root, home, src, publishDir, remote, config, calls, gates, publish, setPosts: (p) => (posts = p) };
}

const identities = (dir, rev = 'HEAD') => [...new Set(git(dir, 'log', '--format=%an <%ae>%n%cn <%ce>', rev).split('\n').filter(Boolean))];

test('end to end: init, first publication, change a post, take it down; only neutral commits reach the remote; a planted private value stops the run', { timeout: 120000 }, async () => {
  const w = world();

  // init refuses until a real identity is configured
  let r = await w.publish('--init');
  assert.equal(r.code, 1);
  assert.match(r.text, /noreply/);
  assert.equal(existsSync(w.publishDir), false);

  w.config(NEUTRAL);
  r = await w.publish('--init');
  assert.equal(r.code, 0, r.text);
  assert.match(r.text, /깨끗한 첫 커밋 1개/);
  assert.equal(git(w.publishDir, 'rev-list', '--count', 'HEAD').trim(), '1');
  assert.deepEqual(identities(w.publishDir), [WHO]);
  assert.ok(existsSync(join(w.publishDir, '.git', MARKER)));
  assert.ok(existsSync(join(w.publishDir, 'scripts/run.sh')) && !existsSync(join(w.publishDir, 'site.local.json')));
  assert.match(readFileSync(join(w.src, '.git', 'hooks', 'pre-push'), 'utf8'), new RegExp(REFUSE_HOOK_TAG));
  assert.equal(git(w.publishDir, 'config', 'user.email').trim(), NEUTRAL.email);

  // init again refuses: the checkout exists
  r = await w.publish('--init');
  assert.equal(r.code, 1);

  // nothing changed and no remote yet: says so, exits 0
  r = await w.publish('--yes');
  assert.equal(r.code, 0, r.text);
  assert.match(r.text, /바뀐 것이 없어 올릴 것이 없습니다/);
  assert.match(r.text, /아직 공개 전/);

  // a new post, no remote yet: committed and checked, then stops gracefully
  w.setPosts({ first: post('First post') });
  r = await w.publish();
  assert.equal(r.code, 0);
  assert.match(r.text, /새 글 1개: "First post"/);
  assert.match(r.text, /npm run publish -- --yes/);
  assert.equal(git(w.publishDir, 'rev-list', '--count', 'HEAD').trim(), '1', 'without --yes nothing is committed there');
  r = await w.publish('--yes');
  assert.equal(r.code, 0, r.text);
  assert.match(r.text, /전체 검사를 통과했고 공개 준비가 끝났습니다/);
  assert.match(r.text, /아직 공개 전/);
  assert.equal(git(w.publishDir, 'rev-list', '--count', 'HEAD').trim(), '2');
  assert.equal(git(w.src, 'status', '--porcelain').trim(), '', 'the generated post is committed in the source');

  // the first publication: add the remote (the one-time step), then publish
  git(w.publishDir, 'remote', 'add', 'origin', w.remote);
  r = await w.publish('--yes');
  assert.equal(r.code, 0, r.text);
  assert.match(r.text, /아직 공개된 것이 없는 상태와 비교해/);
  assert.match(r.text, /올렸습니다\. 사이트 주소: https:\/\/example\.github\.io\//);
  assert.match(r.text, /1~2분/);
  assert.equal(git(w.remote, 'rev-list', '--count', 'main').trim(), '2');

  // change the post
  w.setPosts({ first: post('First post', 'Edited text.') });
  r = await w.publish('--dry-run');
  assert.equal(r.code, 0);
  assert.match(r.text, /지금 공개된 사이트와 비교해/);
  assert.match(r.text, /고친 글 1개: "First post"/);
  assert.match(r.text, /시험 실행/);
  assert.equal(git(w.remote, 'rev-list', '--count', 'main').trim(), '2', 'a dry run pushes nothing');
  r = await w.publish('--yes');
  assert.equal(r.code, 0, r.text);
  assert.equal(git(w.remote, 'rev-list', '--count', 'main').trim(), '3');
  assert.match(git(w.remote, 'show', 'main:src/content/posts/first.md'), /Edited text/);

  // take it down
  w.setPosts({});
  r = await w.publish('--yes');
  assert.equal(r.code, 0, r.text);
  assert.match(r.text, /내리는 글 1개: "First post"/);
  assert.equal(git(w.remote, 'rev-list', '--count', 'main').trim(), '4');
  assert.equal(spawnSync('git', ['-C', w.remote, 'cat-file', '-e', 'main:src/content/posts/first.md'], { env: CLEAN_ENV }).status !== 0, true);

  // nothing changed now
  r = await w.publish('--yes');
  assert.equal(r.code, 0);
  assert.match(r.text, /바뀐 것이 없어/);
  assert.doesNotMatch(r.text, /공개 전/);

  // a planted private value stops the run before anything reaches the remote
  put(w.src, 'notes/contact.md', `Call me on ${FAKE.phone}.\n`);
  git(w.src, 'add', '-A');
  git(w.src, 'commit', '-q', '-m', 'notes');
  w.calls.length = 0;
  r = await w.publish('--yes');
  assert.equal(r.code, 1);
  assert.match(r.text, /검사에서 문제가 나왔습니다/);
  assert.deepEqual(w.calls, ['refresh', 'dayGate'], 'stopped at the check');
  assert.equal(git(w.remote, 'rev-list', '--count', 'main').trim(), '4');
  git(w.src, 'rm', '-q', 'notes/contact.md');
  git(w.src, 'commit', '-q', '-m', 'remove notes');

  // the remote history: only neutral commits, nothing of the source's history
  assert.deepEqual(identities(w.remote, 'main'), [WHO]);
  assert.doesNotMatch(git(w.remote, 'log', '--format=%B', 'main'), /start|notes/);
  assert.equal(spawnSync('git', ['-C', w.remote, 'cat-file', '-e', git(w.src, 'rev-parse', 'HEAD~2').trim()], { env: CLEAN_ENV }).status !== 0, true, 'no source commit in the remote');
});

test('the publishing checkout\'s pre-push hook refuses a private value or another identity pushed by hand', { timeout: 120000 }, async () => {
  const w = world();
  w.config(NEUTRAL);
  assert.equal((await w.publish('--init')).code, 0);
  git(w.publishDir, 'remote', 'add', 'origin', w.remote);
  assert.equal((await w.publish('--yes')).code, 0, 'the clean root commit is pushed');
  const push = () => spawnSync('git', ['-C', w.publishDir, 'push', '-q', 'origin', 'HEAD:refs/heads/main'], { encoding: 'utf8', env: CLEAN_ENV });

  // a private value committed straight into the checkout
  put(w.publishDir, 'leak.md', `Phone ${FAKE.phone}\n`);
  git(w.publishDir, 'add', 'leak.md');
  git(w.publishDir, 'commit', '-q', '-m', 'leak');
  let p = push();
  assert.notEqual(p.status, 0);
  assert.match(p.stderr, /올리지 않았습니다/);
  git(w.publishDir, 'reset', '-q', '--hard', 'HEAD~1');

  // a commit with the machine identity
  put(w.publishDir, 'harmless.md', 'Hello\n');
  git(w.publishDir, 'add', 'harmless.md');
  execFileSync('git', ['-C', w.publishDir, '-c', `user.name=${MACHINE.name}`, '-c', `user.email=${MACHINE.email}`, 'commit', '-q', '-m', 'x'], { env: CLEAN_ENV });
  p = push();
  assert.notEqual(p.status, 0);
  assert.match(p.stderr, /공개용 이름·주소가 아닌 커밋/);
  git(w.publishDir, 'reset', '-q', '--hard', 'HEAD~1');

  // an annotated tag (its tagger is the machine identity) and a lightweight tag
  execFileSync('git', ['-C', w.publishDir, '-c', `user.name=${MACHINE.name}`, '-c', `user.email=${MACHINE.email}`, 'tag', '-a', 'v1', '-m', 'private note'], { env: CLEAN_ENV });
  p = spawnSync('git', ['-C', w.publishDir, 'push', '-q', 'origin', 'v1'], { encoding: 'utf8', env: CLEAN_ENV });
  assert.notEqual(p.status, 0);
  assert.match(p.stderr, /브랜치만 올립니다/);
  p = spawnSync('git', ['-C', w.publishDir, 'push', '-q', '--tags', 'origin'], { encoding: 'utf8', env: CLEAN_ENV });
  assert.notEqual(p.status, 0);
  git(w.publishDir, 'tag', 'light');
  p = spawnSync('git', ['-C', w.publishDir, 'push', '-q', 'origin', 'light'], { encoding: 'utf8', env: CLEAN_ENV });
  assert.notEqual(p.status, 0);
  // a tag object pushed to a branch name
  p = spawnSync('git', ['-C', w.publishDir, 'push', '-q', 'origin', 'v1:refs/heads/tagged'], { encoding: 'utf8', env: CLEAN_ENV });
  assert.notEqual(p.status, 0);
  assert.match(p.stderr, /커밋이 아닌 것/);
  // deleting the remote branch
  p = spawnSync('git', ['-C', w.publishDir, 'push', '-q', 'origin', ':refs/heads/main'], { encoding: 'utf8', env: CLEAN_ENV });
  assert.notEqual(p.status, 0);
  assert.equal(spawnSync('git', ['-C', w.remote, 'tag'], { encoding: 'utf8', env: CLEAN_ENV }).stdout.trim(), '', 'no tag reached the remote');
  assert.equal(git(w.remote, 'for-each-ref', '--format=%(refname)').trim(), 'refs/heads/main');
  assert.equal(git(w.remote, 'rev-list', '--count', 'main').trim(), '1');
  assert.deepEqual(identities(w.remote, 'main'), [WHO]);
});

test('finalResult reads the RESULT line only when it is the last line', () => {
  assert.equal(finalResult('a\nRESULT: PASSED FOR PUBLISHING (x).\n\n'), 'RESULT: PASSED FOR PUBLISHING (x).');
  assert.equal(finalResult('RESULT: PASSED FOR PUBLISHING (x).\nlater output\n'), '');
  assert.equal(finalResult(''), '');
});

test('a failing full check with no commit made in this run says so and returns the checkout to what is published', { timeout: 60000 }, async () => {
  const w = world();
  w.config(NEUTRAL);
  assert.equal((await w.publish('--init')).code, 0);
  git(w.publishDir, 'remote', 'add', 'origin', w.remote);
  assert.equal((await w.publish('--yes')).code, 0);
  const published = git(w.publishDir, 'rev-parse', 'HEAD').trim();
  const base = { siteDir: w.src, home: w.home, machine: MACHINE, dayGate: async () => ({ ok: true }) };
  const lines = [];
  // a prepared commit whose push failed
  let code = await runPublish(['--yes'], {
    ...base, out: (s) => lines.push(s),
    refresh: async (dir) => {
      put(dir, 'src/content/posts/p.md', post('A post'));
      return { ok: true, pdf: {} };
    },
    publishGate: async () => ({ ok: true, passed: true }),
    push: async () => ({ ok: false }),
  });
  assert.equal(code, 1);
  assert.notEqual(git(w.publishDir, 'rev-parse', 'HEAD').trim(), published);
  // the next run makes no commit (nothing new) and its full check fails
  lines.length = 0;
  code = await runPublish(['--yes'], { ...base, out: (s) => lines.push(s), refresh: async () => ({ ok: true, pdf: {} }), publishGate: async () => ({ ok: false, passed: false }) });
  assert.equal(code, 1);
  const text = lines.join('\n');
  assert.match(text, /이번 실행에서는 새 커밋을 만들지 않았습니다/);
  assert.doesNotMatch(text, /방금 만든 공개용 커밋은 되돌렸습니다/);
  assert.equal(git(w.publishDir, 'rev-parse', 'HEAD').trim(), published, 'back to what is published');
  assert.equal(git(w.remote, 'rev-parse', 'main').trim(), published);
});

test('publish refuses a remote on the source repository, uncommitted changes, and an unsafe publishing folder', { timeout: 60000 }, async () => {
  const w = world();
  w.config(NEUTRAL);
  git(w.src, 'remote', 'add', 'origin', w.remote);
  let r = await w.publish('--dry-run');
  assert.equal(r.code, 1);
  assert.match(r.text, /원격 저장소가 연결되어 있습니다/);
  r = await w.publish('--init');
  assert.equal(r.code, 1);
  git(w.src, 'remote', 'remove', 'origin');

  put(w.src, 'stray.txt', 'x');
  r = await w.publish('--dry-run');
  assert.equal(r.code, 1);
  assert.match(r.text, /커밋하지 않은 변경이 있습니다 \(stray\.txt\)/);
  rmSync(join(w.src, 'stray.txt'));

  // a folder that exists at publishDir but was not made by this tool is never touched
  mkdirSync(w.publishDir, { recursive: true });
  writeFileSync(join(w.publishDir, 'mine.txt'), 'keep');
  r = await w.publish('--dry-run');
  assert.equal(r.code, 1);
  assert.match(r.text, /공개용 폴더/);
  r = await w.publish('--init');
  assert.equal(r.code, 1);
  assert.equal(readFileSync(join(w.publishDir, 'mine.txt'), 'utf8'), 'keep');

  // the publishing folder may not be inside the source
  writeFileSync(join(w.src, 'site.local.json'), JSON.stringify({ publishDir: join(w.src, 'pub'), publishIdentity: NEUTRAL }));
  r = await w.publish('--init');
  assert.equal(r.code, 1);
  assert.match(r.text, /이 저장소 자체이거나 그 안에/);
});

test('a failing full check undoes the publishing commit and pushes nothing', { timeout: 60000 }, async () => {
  const w = world();
  w.config(NEUTRAL);
  assert.equal((await w.publish('--init')).code, 0);
  git(w.publishDir, 'remote', 'add', 'origin', w.remote);
  w.setPosts({ p: post('A post') });
  const lines = [];
  const code = await runPublish(['--yes'], {
    siteDir: w.src, home: w.home, machine: MACHINE, out: (s) => lines.push(s),
    refresh: async (dir) => {
      put(dir, 'src/content/posts/p.md', post('A post'));
      return { ok: true, pdf: {} };
    },
    dayGate: async () => ({ ok: true }),
    publishGate: async () => ({ ok: false, passed: false }),
  });
  assert.equal(code, 1);
  assert.match(lines.join('\n'), /되돌렸습니다/);
  assert.equal(git(w.publishDir, 'rev-list', '--count', 'HEAD').trim(), '1');
  assert.equal(spawnSync('git', ['-C', w.remote, 'rev-parse', '--verify', '-q', 'main'], { env: CLEAN_ENV }).status !== 0, true, 'nothing pushed');
});

test('a stale PDF stops a publication unless --allow-stale-pdf, and the dry run only warns', { timeout: 60000 }, async () => {
  const w = world();
  w.config(NEUTRAL);
  const lines = [];
  const deps = {
    siteDir: w.src, home: w.home, machine: MACHINE, out: (s) => lines.push(s),
    refresh: async () => ({ ok: true, pdf: { cv: { state: 'stale', line: 'CV PDF: 원본이 바뀌어 PDF가 오래되었습니다. 다시 만들려면: npm run cv:pdf' } } }),
    dayGate: async () => ({ ok: true }),
  };
  assert.equal(await runPublish(['--yes'], deps), 1);
  assert.match(lines.join('\n'), /PDF가 원본과 맞지 않습니다/);
  lines.length = 0;
  assert.equal(await runPublish(['--dry-run'], deps), 0);
  assert.match(lines.join('\n'), /주의: CV PDF/);
});

test('end to end: a tracked export-subst attribute stops the run; injected signing configuration is neutralised', { timeout: 120000 }, async () => {
  const w = world();
  w.config(NEUTRAL);
  assert.equal((await w.publish('--init')).code, 0);
  git(w.publishDir, 'remote', 'add', 'origin', w.remote);
  assert.equal((await w.publish('--yes')).code, 0);
  const pushed = git(w.remote, 'rev-parse', 'main').trim();

  put(w.src, '.gitattributes', 'stamp.txt export-subst\n');
  put(w.src, 'stamp.txt', 'Built by $Format:%ae$\n');
  git(w.src, 'add', '-A');
  git(w.src, 'commit', '-q', '-m', 'stamp');
  let r = await w.publish('--yes');
  assert.equal(r.code, 1);
  assert.match(r.text, /\.gitattributes/);
  assert.equal(git(w.remote, 'rev-parse', 'main').trim(), pushed, 'nothing pushed');
  assert.equal(git(w.publishDir, 'rev-parse', 'HEAD').trim(), pushed, 'no commit in the checkout');
  git(w.src, 'rm', '-q', '.gitattributes');
  git(w.src, 'commit', '-q', '-m', 'no attributes');

  // signing injected through the environment: commit.gpgsign with a signer that would fail
  const saved = { ...process.env };
  Object.assign(process.env, { GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: 'commit.gpgsign', GIT_CONFIG_VALUE_0: 'true', GIT_CONFIG_KEY_1: 'gpg.program', GIT_CONFIG_VALUE_1: '/nonexistent/gpg' });
  try {
    r = await w.publish('--yes');
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
  }
  assert.equal(r.code, 0, r.text);
  assert.match(r.text, /올렸습니다/);
  const head = git(w.remote, 'cat-file', 'commit', 'main');
  assert.doesNotMatch(head.slice(0, head.indexOf('\n\n')), /^gpgsig/m, 'not signed');
  assert.equal(git(w.remote, 'show', 'main:stamp.txt'), 'Built by $Format:%ae$\n', 'the file as committed, nothing substituted');
  assert.deepEqual(identities(w.remote, 'main'), [WHO]);
});


/* ---------- further cases ---------- */

const signer = (root) => {
  const f = join(root, 'fake-gpg');
  writeFileSync(f, '#!/bin/sh\ncat >/dev/null\necho "[GNUPG:] SIG_CREATED D 1 8 00 0 X" >&2\nprintf -- "-----BEGIN PGP SIGNATURE-----\\nfake\\n-----END PGP SIGNATURE-----\\n"\n');
  execFileSync('chmod', ['755', f]);
  return f;
};
const neutralEnv = { ...CLEAN_ENV, GIT_AUTHOR_NAME: NEUTRAL.name, GIT_AUTHOR_EMAIL: NEUTRAL.email, GIT_COMMITTER_NAME: NEUTRAL.name, GIT_COMMITTER_EMAIL: NEUTRAL.email };

test('the documented leak recovery works: a new clean root, force-pushed, passes the hook (which checks all of it)', { timeout: 120000 }, async () => {
  const w = world();
  w.config(NEUTRAL);
  assert.equal((await w.publish('--init')).code, 0);
  git(w.publishDir, 'remote', 'add', 'origin', w.remote);
  w.setPosts({ a: post('A post') });
  assert.equal((await w.publish('--yes')).code, 0);
  assert.equal(git(w.remote, 'rev-list', '--count', 'main').trim(), '2');
  // PUBLISHING.md: move the checkout aside, publish:init, add the remote, force-push
  execFileSync('mv', [w.publishDir, `${w.publishDir}.leaked`]);
  assert.equal((await w.publish('--init')).code, 1, 'without --new-history init refuses after a publication');
  const r = await w.publish('--init', '--new-history');
  assert.equal(r.code, 0, r.text);
  git(w.publishDir, 'remote', 'add', 'origin', w.remote);
  const p = spawnSync('git', ['-C', w.publishDir, 'push', '--force', 'origin', 'HEAD:refs/heads/main'], { encoding: 'utf8', env: CLEAN_ENV });
  assert.equal(p.status, 0, p.stderr);
  assert.match(p.stderr + p.stdout, /RESULT: REF /, 'the hook checked the whole new history');
  assert.equal(git(w.remote, 'rev-list', '--count', 'main').trim(), '1');
  assert.equal(git(w.remote, 'rev-parse', 'main').trim(), git(w.publishDir, 'rev-parse', 'HEAD').trim());
  // and a replaced history holding a private value is still refused
  put(w.publishDir, 'leak.md', `Phone ${FAKE.phone}\n`);
  git(w.publishDir, 'add', 'leak.md');
  execFileSync('git', ['-C', w.publishDir, 'commit', '-q', '-m', 'leak'], { env: neutralEnv });
  const q = spawnSync('git', ['-C', w.publishDir, 'push', '--force', 'origin', 'HEAD:refs/heads/main'], { encoding: 'utf8', env: CLEAN_ENV });
  assert.notEqual(q.status, 0);
  assert.equal(git(w.remote, 'rev-list', '--count', 'main').trim(), '1');
});

test('the checkout\'s hook refuses a signed commit, an extra header and the deletion of a non-current branch', { timeout: 120000 }, async () => {
  const w = world();
  w.config(NEUTRAL);
  assert.equal((await w.publish('--init')).code, 0);
  git(w.publishDir, 'remote', 'add', 'origin', w.remote);
  assert.equal((await w.publish('--yes')).code, 0);
  const push = (...args) => spawnSync('git', ['-C', w.publishDir, 'push', '-q', 'origin', ...args], { encoding: 'utf8', env: CLEAN_ENV });

  put(w.publishDir, 'x.md', 'x\n');
  git(w.publishDir, 'add', 'x.md');
  execFileSync('git', ['-C', w.publishDir, '-c', `gpg.program=${signer(w.root)}`, '-c', 'user.signingkey=X', 'commit', '-q', '-S', '-m', 'signed'], { env: neutralEnv });
  let p = push('HEAD:refs/heads/main');
  assert.notEqual(p.status, 0);
  assert.match(p.stderr, /서명이나 다른 머리글/);
  git(w.publishDir, 'reset', '-q', '--hard', 'HEAD~1');

  const raw = git(w.publishDir, 'cat-file', 'commit', 'HEAD');
  const parent = git(w.publishDir, 'rev-parse', 'HEAD').trim();
  const forged = execFileSync('git', ['-C', w.publishDir, 'hash-object', '-t', 'commit', '-w', '--stdin'], {
    input: raw.replace(/^tree .*\n(parent .*\n)?/, (m) => `${m.split('\n')[0]}\nparent ${parent}\n`).replace('\n\n', `\nx-note ${MACHINE.email}\n\n`), encoding: 'utf8', env: CLEAN_ENV,
  }).trim();
  p = push(`${forged}:refs/heads/main`);
  assert.notEqual(p.status, 0);
  assert.match(p.stderr, /서명이나 다른 머리글/);

  assert.equal(push('HEAD:refs/heads/extra').status, 0, 'a clean branch may be pushed');
  p = push(':refs/heads/extra');
  assert.notEqual(p.status, 0);
  assert.match(p.stderr, /원격 브랜치를 지우지 않습니다/);
  assert.match(git(w.remote, 'for-each-ref', '--format=%(refname)'), /refs\/heads\/extra/, 'the branch is still there');
  assert.deepEqual(identities(w.remote, '--all'), [WHO]);
});

test('a refusal by the checkout\'s hook during npm run publish has its own message (not network or login)', { timeout: 120000 }, async () => {
  const w = world();
  w.config(NEUTRAL);
  assert.equal((await w.publish('--init')).code, 0);
  git(w.publishDir, 'remote', 'add', 'origin', w.remote);
  // the hook's check fails closed without the private-terms list; the fake checks here do not read it
  rmSync(join(w.src, 'site.private-terms.json'));
  const r = await w.publish('--yes');
  assert.equal(r.code, 1);
  assert.match(r.text, /마지막 안전 검사/);
  assert.doesNotMatch(r.text, /인터넷 연결/);
  assert.equal(spawnSync('git', ['-C', w.remote, 'rev-parse', '--verify', '-q', 'main'], { env: CLEAN_ENV }).status !== 0, true);
});

test('a publish run removes foreign hooks from the checkout and refuses one whose git directory is not its own', { timeout: 120000 }, async () => {
  const w = world();
  w.config(NEUTRAL);
  assert.equal((await w.publish('--init')).code, 0);
  put(w.publishDir, '.git/hooks/post-commit', '#!/bin/sh\n');
  w.setPosts({ a: post('A post') });
  assert.equal((await w.publish('--yes')).code, 0);
  assert.deepEqual(readdirSync(join(w.publishDir, '.git/hooks')), ['pre-push']);
  put(w.publishDir, '.git/objects/info/alternates', join(w.src, '.git', 'objects') + '\n');
  w.setPosts({ a: post('A post', 'Changed.') });
  const r = await w.publish('--yes');
  assert.equal(r.code, 1);
  assert.match(r.text, /alternates/);
});

/** Every byte of the source repository's git directory that matters: config, refs, hooks, objects. */
function snapshot(src) {
  const gd = join(src, '.git');
  const out = {};
  const walkDir = (d, rel) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      const r = rel ? `${rel}/${n}` : n;
      // the index and logs change with any git command; drsp-published.json is the tool's own record of a publication
      if (['index', 'logs', 'ORIG_HEAD', 'FETCH_HEAD', 'COMMIT_EDITMSG', 'drsp-published.json'].includes(r)) continue;
      if (statSync(p).isDirectory()) walkDir(p, r);
      else out[r] = readFileSync(p).toString('base64');
    }
  };
  walkDir(gd, '');
  return out;
}

test('hostile GIT_* variables cannot redirect publish:init or publish --yes to the private repository', { timeout: 180000 }, async () => {
  const w = world();
  w.config(NEUTRAL);
  // the refusing hook is in place before the snapshot (publish:init rewrites it with the same bytes)
  installRefusePushHook(w.src);
  const before = snapshot(w.src);
  const gd = join(w.src, '.git');
  const hostile = {
    GIT_DIR: gd, GIT_COMMON_DIR: gd, GIT_WORK_TREE: w.src, GIT_INDEX_FILE: join(gd, 'index'),
    GIT_OBJECT_DIRECTORY: join(gd, 'objects'), GIT_ALTERNATE_OBJECT_DIRECTORIES: join(gd, 'objects'), GIT_NAMESPACE: 'elsewhere',
  };
  const saved = { ...process.env };
  const withHostile = async (...argv) => {
    Object.assign(process.env, hostile);
    try {
      return await w.publish(...argv);
    } finally {
      for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
      Object.assign(process.env, saved);
    }
  };
  let r = await withHostile('--init');
  assert.equal(r.code, 0, r.text);
  assert.deepEqual(snapshot(w.src), before, 'the private repository is byte for byte unchanged after publish:init');
  assert.equal(w.gates.at(-1).dir, w.publishDir);
  assert.equal(w.gates.at(-1).commits, 1, 'the full check ran on the checkout (1 commit), not on the source');
  assert.equal(git(w.publishDir, 'config', 'user.email').trim(), NEUTRAL.email);
  assert.equal(spawnSync('git', ['-C', w.src, 'config', '--get', 'user.useConfigOnly'], { env: CLEAN_ENV }).status, 1, 'no checkout setting in the source');

  // a new source commit made beforehand (clean environment), then publish --yes under the hostile variables
  put(w.src, 'src/pages/about.astro', '<h1>About</h1>\n');
  git(w.src, 'add', '-A');
  git(w.src, 'commit', '-q', '-m', 'about');
  git(w.publishDir, 'remote', 'add', 'origin', w.remote);
  const before2 = snapshot(w.src);
  r = await withHostile('--yes');
  assert.equal(r.code, 0, r.text);
  assert.match(r.text, /올렸습니다/);
  assert.deepEqual(snapshot(w.src), before2, 'the private repository is byte for byte unchanged after publish --yes');
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(w.src, '.git', 'drsp-published.json'), 'utf8'))).sort(), ['first', 'last', 'remote']);
  assert.equal(w.gates.at(-1).head, git(w.publishDir, 'rev-parse', 'HEAD').trim());
  assert.equal(w.gates.at(-1).commits, 2);
  assert.equal(git(w.remote, 'rev-parse', 'main^{tree}').trim(), git(w.src, 'rev-parse', 'HEAD^{tree}').trim(), 'the published tree is the source tree');
  assert.deepEqual(identities(w.remote, 'main'), [WHO]);
});

test('publish stops before pushing a checkout commit with an extra header, and keeps the source\'s refusing hook in place', { timeout: 120000 }, async () => {
  const w = world();
  w.config(NEUTRAL);
  assert.equal((await w.publish('--init')).code, 0);
  git(w.publishDir, 'remote', 'add', 'origin', w.remote);
  assert.equal((await w.publish('--yes')).code, 0);
  // the source's refusing hook removed: the next run puts it back
  const hook = join(w.src, '.git', 'hooks', 'pre-push');
  rmSync(hook);
  w.setPosts({ a: post('A post') });
  assert.equal((await w.publish('--yes')).code, 0);
  assert.match(readFileSync(hook, 'utf8'), new RegExp(REFUSE_HOOK_TAG));
  // a foreign hook there: the run stops
  writeFileSync(hook, '#!/bin/sh\nexit 0\n');
  w.setPosts({ a: post('A post', 'Edited.') });
  let r = await w.publish('--yes');
  assert.equal(r.code, 1);
  assert.match(r.text, /거절하는 pre-push hook을 둘 수 없습니다/);
  rmSync(hook);
  w.setPosts({ a: post('A post') });
  // a forged checkout HEAD (same tree, an extra header): publish refuses before the push
  const raw = git(w.publishDir, 'cat-file', 'commit', 'HEAD');
  const forged = execFileSync('git', ['-C', w.publishDir, 'hash-object', '-t', 'commit', '-w', '--stdin'], { input: raw.replace('\n\n', `\nx-note ${MACHINE.email}\n\n`), encoding: 'utf8', env: CLEAN_ENV }).trim();
  git(w.publishDir, 'update-ref', 'refs/heads/main', forged);
  const pushed = git(w.remote, 'rev-parse', 'main').trim();
  r = await w.publish('--yes');
  assert.equal(r.code, 1, r.text);
  assert.match(r.text, /공개용 폴더의 기록에 서명이나 다른 머리글/);
  assert.equal(git(w.remote, 'rev-parse', 'main').trim(), pushed);
});

/* ---------- the three routine flows with the real sync and the real hygiene check ---------- */

const GIF = Buffer.from('R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==', 'base64');
const vaultPost = ({ title = 'A post', draft = 'false', slug = null, body = 'Some text.', date = '2026-01-01' } = {}) => `---\ntitle: ${title}\ndate: ${date}\nsummary: A summary.\ndraft: ${draft}\n${slug ? `slug: ${slug}\n` : ''}---\n\n${body}\n`;

/** world() with a fake vault: the refresh is the real one (real sync), the day-to-day check runs the real hygiene rules. */
function vaultWorld() {
  const w = world();
  const postsDir = join(w.root, 'notes', 'posts');
  const attachDir = join(w.root, 'notes', 'files');
  mkdirSync(postsDir, { recursive: true });
  mkdirSync(attachDir, { recursive: true });
  writeFileSync(join(attachDir, 'fig.gif'), GIF);
  const c = makeContext({ priv: FAKE, terms: FAKE_TERMS, flags: { showNationality: true, showMilitary: true, showAiTools: true }, account: userInfo().username, host: hostname() });
  const opts = { posts: { postsDir, attachDir }, pdfCheck: false };
  const lines = [];
  const deps = {
    siteDir: w.src, home: w.home, machine: MACHINE, out: (s) => lines.push(s),
    refresh: (siteDir, out) => runRefresh({
      siteDir, out,
      exportCv: () => ({ ok: true }),
      sync: () => syncPosts({ postsDir, attachDir, outDir: join(siteDir, 'src/content/posts'), publicDir: join(siteDir, 'public/posts') }),
      share: async () => [],
      status: () => ({}),
    }),
    dayGate: async (dir) => ({ ok: checkRepo(dir, c).errors.length === 0 && (await checkHygiene(dir, c, opts)).errors.length === 0 }),
    publishGate: async (dir) => {
      const ok = checkRepo(dir, c).errors.length === 0 && (await checkHygiene(dir, c, opts)).errors.length === 0 && checkHistory(dir, c, { revs: ['HEAD'] }).errors.length === 0;
      return { ok, passed: ok };
    },
  };
  const publish = async (...argv) => {
    lines.length = 0;
    const code = await runPublish(argv, deps);
    return { code, text: lines.join('\n') };
  };
  const has = (path) => spawnSync('git', ['-C', w.remote, 'cat-file', '-e', `main:${path}`], { env: CLEAN_ENV }).status === 0;
  return { ...w, postsDir, attachDir, publish, has };
}

test('the routine flows with the real sync and hygiene check: publish a post, take it down by draft, by deletion and by a slug change', { timeout: 180000 }, async () => {
  const w = vaultWorld();
  w.config(NEUTRAL);
  assert.equal((await w.publish('--init')).code, 0);
  git(w.publishDir, 'remote', 'add', 'origin', w.remote);

  // publish a post with an image
  writeFileSync(join(w.postsDir, 'first.md'), vaultPost({ title: 'First post', body: '![[fig.gif|A figure]]' }));
  let r = await w.publish('--yes');
  assert.equal(r.code, 0, r.text);
  assert.match(r.text, /새 글 1개: "First post"/);
  assert.ok(w.has('src/content/posts/first.md') && w.has('public/posts/first/first-1.gif'));

  // take it down: draft switched back
  writeFileSync(join(w.postsDir, 'first.md'), vaultPost({ title: 'First post', draft: 'true', body: '![[fig.gif|A figure]]' }));
  r = await w.publish('--yes');
  assert.equal(r.code, 0, r.text);
  assert.match(r.text, /내리는 글 1개: "First post"/);
  assert.ok(!w.has('src/content/posts/first.md') && !w.has('public/posts/first/first-1.gif'));

  // publish again, then take it down by deleting the file
  writeFileSync(join(w.postsDir, 'first.md'), vaultPost({ title: 'First post' }));
  assert.equal((await w.publish('--yes')).code, 0);
  assert.ok(w.has('src/content/posts/first.md'));
  rmSync(join(w.postsDir, 'first.md'));
  r = await w.publish('--yes');
  assert.equal(r.code, 0, r.text);
  assert.ok(!w.has('src/content/posts/first.md'));

  // a slug change: the old address goes, the new one comes
  writeFileSync(join(w.postsDir, 'second.md'), vaultPost({ title: 'Second post', slug: 'old-slug' }));
  assert.equal((await w.publish('--yes')).code, 0);
  writeFileSync(join(w.postsDir, 'second.md'), vaultPost({ title: 'Second post', slug: 'new-slug' }));
  r = await w.publish('--yes');
  assert.equal(r.code, 0, r.text);
  assert.ok(w.has('src/content/posts/new-slug.md') && !w.has('src/content/posts/old-slug.md'));

  // a take-down whose deletion was already staged by hand
  writeFileSync(join(w.postsDir, 'second.md'), vaultPost({ title: 'Second post', slug: 'new-slug', draft: 'true' }));
  await syncPosts({ postsDir: w.postsDir, attachDir: w.attachDir, outDir: join(w.src, 'src/content/posts'), publicDir: join(w.src, 'public/posts') });
  git(w.src, 'add', '-A', '--', 'src/content/posts');
  r = await w.publish('--yes');
  assert.equal(r.code, 0, r.text);
  assert.ok(!w.has('src/content/posts/new-slug.md'));
  assert.equal(git(w.src, 'status', '--porcelain').trim(), '');
  assert.deepEqual(identities(w.remote, 'main'), [WHO]);
});

test('a post that fails validation is skipped with its name and the rest is published', { timeout: 120000 }, async () => {
  const w = vaultWorld();
  w.config(NEUTRAL);
  assert.equal((await w.publish('--init')).code, 0);
  git(w.publishDir, 'remote', 'add', 'origin', w.remote);
  writeFileSync(join(w.postsDir, 'good.md'), vaultPost({ title: 'Good post' }));
  writeFileSync(join(w.postsDir, 'bad.md'), vaultPost({ title: 'Bad post', date: '27/11/2026' }));
  writeFileSync(join(w.postsDir, 'unclear.md'), vaultPost({ title: 'Unclear post', draft: '"false"' }));
  const r = await w.publish('--yes');
  assert.equal(r.code, 0, r.text);
  assert.match(r.text, /bad\.md/);
  assert.match(r.text, /올라가지 않습니다/);
  assert.match(r.text, /unclear\.md/);
  assert.match(r.text, /`draft: false`라고 적어야 올라갑니다/);
  assert.match(r.text, /올렸습니다/);
  assert.ok(w.has('src/content/posts/good.md') && !w.has('src/content/posts/bad.md'));
});

/* ---------- the publishing folder: required, moved, lost; the remote changed elsewhere ---------- */

test('publishDir is required: no default folder', async () => {
  assert.equal(publishDirOf({}), null);
  assert.equal(publishDirOf({ publishDir: '  ' }), null);
  assert.equal(publishDirOf({ publishDir: '~/x' }, '/h'), '/h/x');
  const w = world();
  writeFileSync(join(w.src, 'site.local.json'), JSON.stringify({ publishIdentity: NEUTRAL }));
  for (const argv of [['--dry-run'], ['--init']]) {
    const r = await w.publish(...argv);
    assert.equal(r.code, 1);
    assert.match(r.text, /publishDir/);
  }
});

test('a change made on the remote elsewhere is named as such, before anything is committed; the push rejection has its own message', { timeout: 120000 }, async () => {
  const w = world();
  w.config(NEUTRAL);
  assert.equal((await w.publish('--init')).code, 0);
  git(w.publishDir, 'remote', 'add', 'origin', w.remote);
  assert.equal((await w.publish('--yes')).code, 0);
  // someone adds a README on the remote (as the GitHub web page would)
  const other = join(w.root, 'other');
  execFileSync('git', ['clone', '-q', w.remote, other], { env: CLEAN_ENV });
  put(other, 'README.md', 'Hello\n');
  git(other, 'add', '-A');
  execFileSync('git', ['-C', other, 'commit', '-q', '-m', 'Add README'], { env: neutralEnv });
  git(other, 'push', '-q', 'origin', 'HEAD:main');
  const remoteHead = git(w.remote, 'rev-parse', 'main').trim();
  w.setPosts({ p: post('A post') });
  const before = git(w.publishDir, 'rev-parse', 'HEAD').trim();
  for (const argv of [['--dry-run'], ['--yes']]) {
    const r = await w.publish(...argv);
    assert.equal(r.code, 1, r.text);
    assert.match(r.text, /GitHub 저장소가 다른 곳에서 바뀌었습니다/);
    assert.match(r.text, /다시 실행하지 말고/);
    assert.doesNotMatch(r.text, /인터넷 연결/);
  }
  assert.equal(git(w.publishDir, 'rev-parse', 'HEAD').trim(), before, 'nothing committed in the checkout');
  assert.equal(git(w.remote, 'rev-parse', 'main').trim(), remoteHead, 'nothing pushed');
  // the push output of a rejection is recognised
  assert.equal(pushRejectedByRemote(' ! [rejected]        HEAD -> main (fetch first)\nerror: failed to push some refs'), true);
  assert.equal(pushRejectedByRemote(' ! [rejected]        HEAD -> main (non-fast-forward)'), true);
  assert.equal(pushRejectedByRemote('fatal: unable to access: Could not resolve host'), false);
  const lines = [];
  w.setPosts({ p: post('A post') });
  // the documented recovery: after looking at what changed there, force-push from the checkout
  const f = spawnSync('git', ['-C', w.publishDir, 'push', '--force', 'origin', 'HEAD:refs/heads/main'], { encoding: 'utf8', env: CLEAN_ENV });
  assert.equal(f.status, 0, f.stderr);
  const code = await runPublish(['--yes'], { siteDir: w.src, home: w.home, machine: MACHINE, out: (s) => lines.push(s), refresh: async (dir) => { put(dir, 'src/content/posts/p.md', post('A post')); return { ok: true, pdf: {} }; }, dayGate: async () => ({ ok: true }), publishGate: async () => ({ ok: true, passed: true }), push: async () => ({ ok: false, rejected: true }) });
  assert.equal(code, 1);
  assert.match(lines.join('\n'), /GitHub 저장소가 다른 곳에서 바뀌었습니다/);
});

test('a lost publishing folder after a publication is not "not public yet": it points to publish:recover, which restores it', { timeout: 180000 }, async () => {
  const w = world();
  w.config(NEUTRAL);
  assert.equal((await w.publish('--init')).code, 0);
  git(w.publishDir, 'remote', 'add', 'origin', w.remote);
  w.setPosts({ a: post('A post') });
  assert.equal((await w.publish('--yes')).code, 0);
  rmSync(w.publishDir, { recursive: true, force: true });
  let r = await w.publish('--yes');
  assert.equal(r.code, 1);
  assert.match(r.text, /공개용 폴더가 없어졌습니다/);
  assert.match(r.text, /npm run publish:recover/);
  assert.doesNotMatch(r.text, /아직 공개 전|First publication/);
  r = await w.publish('--init');
  assert.equal(r.code, 1, 'publish:init refuses: the site was published before');
  assert.match(r.text, /publish:recover/);
  r = await w.publish('--recover');
  assert.equal(r.code, 0, r.text);
  assert.match(r.text, /되살렸습니다/);
  assert.ok(existsSync(join(w.publishDir, '.git', MARKER)));
  assert.equal(git(w.publishDir, 'config', 'user.email').trim(), NEUTRAL.email);
  assert.match(readFileSync(join(w.publishDir, '.git', 'hooks', 'pre-push'), 'utf8'), /--range/);
  w.setPosts({ a: post('A post', 'Edited.') });
  r = await w.publish('--yes');
  assert.equal(r.code, 0, r.text);
  assert.match(r.text, /올렸습니다/);
  assert.match(git(w.remote, 'show', 'main:src/content/posts/a.md'), /Edited/);
  // recover refuses when the folder is there
  r = await w.publish('--recover');
  assert.equal(r.code, 1);
});

test('a moved publishing checkout keeps its pre-push hook working', { timeout: 120000 }, async () => {
  const w = world();
  w.config(NEUTRAL);
  assert.equal((await w.publish('--init')).code, 0);
  git(w.publishDir, 'remote', 'add', 'origin', w.remote);
  assert.equal((await w.publish('--yes')).code, 0);
  const moved = `${w.publishDir}-moved`;
  execFileSync('mv', [w.publishDir, moved]);
  put(moved, 'leak.md', `Phone ${FAKE.phone}\n`);
  git(moved, 'add', 'leak.md');
  execFileSync('git', ['-C', moved, 'commit', '-q', '-m', 'leak'], { env: neutralEnv });
  const p = spawnSync('git', ['-C', moved, 'push', '-q', 'origin', 'HEAD:refs/heads/main'], { encoding: 'utf8', env: CLEAN_ENV });
  assert.notEqual(p.status, 0);
  assert.match(p.stderr, /올릴 커밋을 검사했더니 문제가 있습니다/);
  assert.equal(git(w.remote, 'rev-list', '--count', 'main').trim(), '1');
});

test('the identity checks and the hook see through git replace', { timeout: 120000 }, async () => {
  const w = world();
  w.config(NEUTRAL);
  assert.equal((await w.publish('--init')).code, 0);
  git(w.publishDir, 'remote', 'add', 'origin', w.remote);
  assert.equal((await w.publish('--yes')).code, 0);
  // a commit by the machine identity, replaced (for git's eyes) by a neutral one
  put(w.publishDir, 'x.md', 'x\n');
  git(w.publishDir, 'add', 'x.md');
  execFileSync('git', ['-C', w.publishDir, '-c', `user.name=${MACHINE.name}`, '-c', `user.email=${MACHINE.email}`, 'commit', '-q', '-m', 'x'], { env: CLEAN_ENV });
  const real = git(w.publishDir, 'rev-parse', 'HEAD').trim();
  const fake = execFileSync('git', ['-C', w.publishDir, 'commit-tree', `${real}^{tree}`, '-p', `${real}~1`, '-m', 'x'], { encoding: 'utf8', env: neutralEnv }).trim();
  git(w.publishDir, 'replace', real, fake);
  assert.match(git(w.publishDir, 'log', '-1', '--format=%ae'), /noreply/, 'git itself is fooled');
  const p = spawnSync('git', ['-C', w.publishDir, 'push', '-q', 'origin', 'HEAD:refs/heads/main'], { encoding: 'utf8', env: CLEAN_ENV });
  assert.notEqual(p.status, 0);
  assert.match(p.stderr, /공개용 이름·주소가 아닌 커밋/);
  const { historyIdentities } = await import('./publish.mjs');
  assert.ok(historyIdentities(w.publishDir).includes(`${MACHINE.name} <${MACHINE.email}>`));
});

test('a moved site folder: a stale node_modules link is replaced; a full check that throws undoes the commit', { timeout: 120000 }, async () => {
  const w = world();
  const dir = join(w.root, 'co');
  mkdirSync(dir);
  const old = join(w.root, 'old-site');
  execFileSync('ln', ['-s', join(old, 'node_modules'), join(dir, 'node_modules')]);
  linkNodeModules(dir, w.src);
  assert.equal(readlinkOf(join(dir, 'node_modules')), join(w.src, 'node_modules'));
  linkNodeModules(dir, w.src);
  assert.equal(readlinkOf(join(dir, 'node_modules')), join(w.src, 'node_modules'));

  w.config(NEUTRAL);
  assert.equal((await w.publish('--init')).code, 0);
  git(w.publishDir, 'remote', 'add', 'origin', w.remote);
  assert.equal((await w.publish('--yes')).code, 0);
  const head = git(w.publishDir, 'rev-parse', 'HEAD').trim();
  const lines = [];
  const code = await runPublish(['--yes'], { siteDir: w.src, home: w.home, machine: MACHINE, out: (s) => lines.push(s), refresh: async (d) => { put(d, 'src/content/posts/q.md', post('Q')); return { ok: true, pdf: {} }; }, dayGate: async () => ({ ok: true }), publishGate: async () => { throw new Error('boom'); } });
  assert.equal(code, 1);
  assert.match(lines.join('\n'), /방금 만든 공개용 커밋은 되돌렸습니다/);
  assert.equal(git(w.publishDir, 'rev-parse', 'HEAD').trim(), head);
});

test('a failing check is explained by its cause: packages, build, browser, approved document', () => {
  assert.match(explainGateFailure("Error [ERR_MODULE_NOT_FOUND]: Cannot find package 'astro'"), /npm ci/);
  assert.match(explainGateFailure('[build] Could not resolve x\nnpm error code 1'), /빌드/);
  assert.match(explainGateFailure('  rule: no-chromium (no Chromium found)\nRESULT: FAILED'), /npx playwright-core install chromium/);
  assert.match(explainGateFailure('  rule: approved-hash (the file differs)\nRESULT: FAILED'), /npm run approved:hash/);
  assert.match(explainGateFailure('  rule: phone-like\nRESULT: FAILED (1 error(s))'), /검사에서 문제가 나왔습니다/);
});

test('a prepared commit, a remote edited elsewhere, the documented force-push: the next publish goes through', { timeout: 180000 }, async () => {
  const w = world();
  w.config(NEUTRAL);
  assert.equal((await w.publish('--init')).code, 0);
  git(w.publishDir, 'remote', 'add', 'origin', w.remote);
  assert.equal((await w.publish('--yes')).code, 0);
  // a push that fails on the network leaves a prepared commit in the checkout
  const lines = [];
  const code = await runPublish(['--yes'], { siteDir: w.src, home: w.home, machine: MACHINE, out: (s) => lines.push(s), refresh: async (d) => { put(d, 'src/content/posts/p.md', post('P')); return { ok: true, pdf: {} }; }, dayGate: async () => ({ ok: true }), publishGate: async () => ({ ok: true, passed: true }), push: async () => ({ ok: false }) });
  assert.equal(code, 1);
  assert.match(lines.join('\n'), /인터넷 연결/);
  // someone adds a README on the remote
  const other = join(w.root, 'other');
  execFileSync('git', ['clone', '-q', w.remote, other], { env: CLEAN_ENV });
  put(other, 'README.md', 'Hello\n');
  git(other, 'add', '-A');
  execFileSync('git', ['-C', other, 'commit', '-q', '-m', 'Add README'], { env: neutralEnv });
  git(other, 'push', '-q', 'origin', 'HEAD:main');
  w.setPosts({ p: post('P') });
  let r = await w.publish('--yes');
  assert.equal(r.code, 1);
  assert.match(r.text, /다른 곳에서 바뀌었습니다/);
  // PUBLISHING.md: force-push from the checkout
  const f = spawnSync('git', ['-C', w.publishDir, 'push', '--force', 'origin', 'HEAD:refs/heads/main'], { encoding: 'utf8', env: CLEAN_ENV });
  assert.equal(f.status, 0, f.stderr);
  r = await w.publish('--yes');
  assert.equal(r.code, 0, r.text);
  assert.doesNotMatch(r.text, /다른 곳에서 바뀌었습니다/);
  // and a later change publishes normally
  w.setPosts({ p: post('P', 'Edited.') });
  r = await w.publish('--yes');
  assert.equal(r.code, 0, r.text);
  assert.match(r.text, /올렸습니다/);
  assert.match(git(w.remote, 'show', 'main:src/content/posts/p.md'), /Edited/);
});

test('a failed publish:recover removes the folder it cloned, so it can be run again', { timeout: 180000 }, async () => {
  const w = world();
  w.config(NEUTRAL);
  assert.equal((await w.publish('--init')).code, 0);
  git(w.publishDir, 'remote', 'add', 'origin', w.remote);
  assert.equal((await w.publish('--yes')).code, 0);
  // a commit with another identity reaches the remote (as an edit on the web page could)
  const other = join(w.root, 'other');
  execFileSync('git', ['clone', '-q', w.remote, other], { env: CLEAN_ENV });
  put(other, 'README.md', 'Hello\n');
  git(other, 'add', '-A');
  execFileSync('git', ['-C', other, '-c', `user.name=${MACHINE.name}`, '-c', `user.email=${MACHINE.email}`, 'commit', '-q', '-m', 'x'], { env: CLEAN_ENV });
  git(other, 'push', '-q', 'origin', 'HEAD:main');
  rmSync(w.publishDir, { recursive: true, force: true });
  for (let i = 0; i < 2; i += 1) {
    const r = await w.publish('--recover');
    assert.equal(r.code, 1);
    assert.match(r.text, /정해진 공개용 이름·주소가 아닌 커밋/, 'the same refusal again, not "the folder exists"');
    assert.match(r.text, /받아 온 폴더는 지웠습니다/);
    assert.equal(existsSync(w.publishDir), false);
  }
});
