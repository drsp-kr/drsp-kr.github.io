// Run with `npm test`. The command (scripts/check.mjs) on fixture repositories, through the
// real private-source path: a fake cv_data.py in a temporary CV folder, named by a fake
// site.local.json, read by scripts/privacy_source.py. Fake values only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { runCheck, vaultNames } from './check.mjs';
import { FAKE, FAKE_CV_DATA, FAKE_TERMS } from './check-fixtures.mjs';
import { SITE, cvPython } from './check-python.mjs';
import { installRefusePushHook } from './publish-checkout.mjs';

const ON = JSON.stringify({ showNationality: true, showMilitary: true, showAiTools: true });

function fixture(files = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'check-cli-'));
  const all = {
    '.gitignore': 'site.local.json\nsite.private-terms.json\ndist/\n',
    'site.privacy.json': ON,
    'src/data/cv.json': JSON.stringify({ experience: [{ title: 'Head', org: 'Some Bakery', place: 'Fakeville, Testland', bullets: [] }], earlier: [] }),
    ...files,
  };
  for (const [name, content] of Object.entries(all)) {
    mkdirSync(join(dir, name, '..'), { recursive: true });
    writeFileSync(join(dir, name), content);
  }
  mkdirSync(join(dir, 'public', 'cv'), { recursive: true });
  copyFileSync(join(SITE, 'public', 'cv', 'Sinmyung-Park-CV.pdf'), join(dir, 'public', 'cv', 'Sinmyung-Park-CV.pdf'));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  execFileSync('git', ['add', '-A'], { cwd: dir });
  return dir;
}

const commit = (dir, msg) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.org', 'commit', '-q', '-m', msg], { cwd: dir });

/** A fake CV folder and a fake private-terms list, named the way the real ones are. */
function fakeSource() {
  const root = mkdtempSync(join(tmpdir(), 'check-src-'));
  const cv = join(root, 'cv');
  mkdirSync(cv);
  writeFileSync(join(cv, 'cv_data.py'), FAKE_CV_DATA);
  const config = join(root, 'site.local.json');
  // the CV Python as this machine has it configured (a copy of the scripts reads it from this file)
  writeFileSync(config, JSON.stringify({ cvSource: cv, ...(cvPython().ok ? { cvPython: cvPython().path } : {}) }));
  const terms = join(root, 'site.private-terms.json');
  writeFileSync(terms, JSON.stringify(FAKE_TERMS));
  return { cv, config, terms, args: ['--config', config, '--terms', terms] };
}

async function check(args) {
  let out = '';
  const code = await runCheck(args, { write: (s) => (out += s) });
  return { code, out };
}
const lastLine = (out) => out.trim().split('\n').pop();

test('without the private values the check fails loudly and says how to proceed', async () => {
  const dir = fixture({ 'README.md': 'A site.\n' });
  const { code, out } = await check(['--repo', '--dir', dir, '--config', join(dir, 'missing.json'), '--terms', join(dir, 'missing-terms.json')]);
  assert.equal(code, 1);
  assert.match(out, /PRIVATE VALUES NOT AVAILABLE/);
  assert.match(out, /site\.private-terms\.json is missing/);
  assert.match(out, /--no-private-source/);
  assert.match(lastLine(out), /^RESULT: FAILED/);
});

test('without only the private-terms list the check fails too', async () => {
  const src = fakeSource();
  const { code, out } = await check(['--repo', '--dir', fixture(), '--config', src.config, '--terms', join(src.cv, 'none.json')]);
  assert.equal(code, 1);
  assert.match(out, /no local private-terms list/);
});

test('--no-private-source: pattern checks only, exit 2 and a result that cannot pass for publishing', async () => {
  const dir = fixture({ 'README.md': 'A site.\n' });
  const { code, out } = await check(['--repo', '--no-private-source', '--dir', dir, '--config', join(dir, 'missing.json')]);
  assert.equal(code, 2, out);
  assert.match(out, /WARNING: --no-private-source/);
  assert.equal(lastLine(out), 'RESULT: PATTERN CHECKS ONLY: NOT VERIFIED FOR PUBLISHING (private values not looked for; 0 error(s), 2 warning(s)).');
  const planted = fixture({ 'src/lib/a.ts': 'const x = "+44 20 7946 0958";\n' }); // privacy-check: allow (fake fixture)
  const r = await check(['--repo', '--no-private-source', '--dir', planted, '--config', join(dir, 'missing.json')]);
  assert.equal(r.code, 1);
  assert.match(r.out, /phone-like/);
});

test('with the private values: a planted phone, the town in prose and a private term fail, masked; the CV folder is left as it was', async () => {
  const src = fakeSource();
  const before = readdirSync(src.cv);
  const dir = fixture({
    'src/lib/a.ts': `const tel = ${JSON.stringify(FAKE.phone.replace(/ /g, '-'))};\n`,
    'src/content/prose/about.md': 'I keep bees in Fakeville. We polished the Zorblex.\n',
  });
  const { code, out } = await check(['--repo', '--dir', dir, ...src.args]);
  assert.equal(code, 1);
  assert.match(out, /Private values: read from the CV source and the local private-terms list/);
  assert.match(out, /src\/lib\/a\.ts, line 1\n\s+rule: phone /);
  assert.match(out, /src\/content\/prose\/about\.md, line 1\n\s+rule: town /);
  assert.match(out, /rule: private-term \(a private term from the local list \(category 1\)\)/);
  for (const secret of [FAKE.phone, FAKE.phone.replace(/ /g, '-'), '0142', 'Fakeville', 'Zorblex']) assert.ok(!out.includes(secret), `${secret} printed`);
  assert.deepEqual(readdirSync(src.cv), before);
  assert.ok(!existsSync(join(src.cv, '__pycache__')));
});

test('the working-tree mode says history was not checked; the range and ref modes check only history', async () => {
  const src = fakeSource();
  const dir = fixture({ 'notes.txt': 'Polished the Zorblex.\n' });
  commit(dir, 'first');
  const first = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim();
  writeFileSync(join(dir, 'notes.txt'), 'clean\n');
  execFileSync('git', ['add', '-A'], { cwd: dir });
  commit(dir, 'second');
  const tree = await check(['--repo', '--dir', dir, ...src.args]);
  assert.match(tree.out, /HISTORY NOT CHECKED: this is not a publishing check/);
  assert.match(lastLine(tree.out), /^RESULT: (WORKING TREE PASSED: history NOT checked|FAILED)/);
  const range = await check(['--repo', '--range', `${first}..HEAD`, '--dir', dir, ...src.args]);
  assert.equal(range.code, 0, range.out);
  assert.match(lastLine(range.out), /^RESULT: RANGE .* PASSED \(1 commit\(s\);/);
  const all = await check(['--repo', '--ref', 'HEAD', '--dir', dir, ...src.args]);
  assert.equal(all.code, 1);
  assert.match(all.out, /HISTORY CONTAINS PRIVATE VALUES: .*one clean root commit/);
  assert.match(all.out, /\[History\] notes\.txt, 1 finding\(s\) in commit [0-9a-f]{7}/);
  assert.ok(!all.out.includes('Zorblex'));
});

test('the committed PDF is checked with check_public_cv.py when the private source is there', { skip: !cvPython().ok && 'no CV Python' }, async () => {
  const src = fakeSource();
  const { out } = await check(['--repo', '--dir', fixture(), ...src.args]);
  // the real PDF does not carry the fake contact line, so the check must run and fail
  assert.match(out, /rule: cv-pdf \(scripts\/check_public_cv\.py failed\)/);
  assert.ok(!out.includes('Fakeville'));
});

test('vault folder names come from the local folders under the home directory', () => {
  const h = homedir();
  const names = vaultNames({ postsDir: join(h, 'Documents', 'Notes Box', 'Section A', 'Sub Part', 'posts'), attachDir: join(h, 'Documents', 'Notes Box', 'files'), cvSource: '/elsewhere/cv' }, h);
  assert.deepEqual(names.sort(), ['Notes Box', 'Section A', 'Sub Part'].sort());
  assert.deepEqual(vaultNames({ cvSource: '/tmp/x' }, h), []);
});

test('the publishing check scans every branch and tag, not only HEAD, and says whether the pre-push hook is installed', async () => {
  const src = fakeSource();
  const dir = fixture({ 'notes.txt': 'clean\n' });
  commit(dir, 'clean');
  execFileSync('git', ['checkout', '-q', '-b', 'side'], { cwd: dir });
  writeFileSync(join(dir, 'side.txt'), 'Polished the Zorblex.\n');
  execFileSync('git', ['add', '-A'], { cwd: dir });
  commit(dir, 'side work');
  execFileSync('git', ['checkout', '-q', '-'], { cwd: dir });
  execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.org', 'tag', '-a', 'v1', '-m', 'About the Zorblex'], { cwd: dir });
  const r = await check(['--dir', dir, ...src.args]);
  assert.match(r.out, /\[History\] side\.txt, 1 finding/, 'another branch');
  assert.match(r.out, /\[History\] \(tag v1\)/, 'a tag');
  assert.match(r.out, /History +\d+ commits, \d+ file versions, 3 refs/);
  assert.match(r.out, /Pre-push hook: none in this repository/);
  assert.match(r.out, /npm run publish:init/, 'names the tool that installs the refusing hook');
  assert.doesNotMatch(r.out, /Pre-push hook: none[^\n]*install-hooks\.sh/);
  assert.ok(!r.out.includes('Zorblex'));
  installRefusePushHook(dir);
  const refused = await check(['--dir', dir, ...src.args]);
  assert.match(refused.out, /Pre-push hook: installed, refuses every push from this repository/);
  rmSync(join(dir, '.git', 'hooks', 'pre-push'));
  execFileSync('sh', [join(SITE, 'scripts', 'install-hooks.sh')], { cwd: dir });
  const again = await check(['--dir', dir, ...src.args]);
  assert.match(again.out, /Pre-push hook: installed, runs this check on every push/);
});

test('the pre-push hook of scripts/install-hooks.sh refuses an annotated tag or another branch that holds a private value', { timeout: 180000 }, () => {
  const src = fakeSource();
  const dir = fixture({ 'notes.txt': 'clean\n', '.gitignore': 'site.local.json\nsite.private-terms.json\ndist/\nnode_modules\nscripts/\nsrc/lib/\n' });
  cpSync(join(SITE, 'scripts'), join(dir, 'scripts'), { recursive: true });
  cpSync(join(SITE, 'src', 'lib'), join(dir, 'src', 'lib'), { recursive: true });
  symlinkSync(join(SITE, 'node_modules'), join(dir, 'node_modules'), 'dir');
  copyFileSync(src.config, join(dir, 'site.local.json'));
  copyFileSync(src.terms, join(dir, 'site.private-terms.json'));
  commit(dir, 'clean');
  execFileSync('sh', ['scripts/install-hooks.sh'], { cwd: dir });
  const bare = mkdtempSync(join(tmpdir(), 'check-bare-'));
  execFileSync('git', ['init', '-q', '--bare', bare]);
  execFileSync('git', ['remote', 'add', 'origin', bare], { cwd: dir });
  const push = (...args) => spawnSync('git', ['push', '-q', 'origin', ...args], { cwd: dir, encoding: 'utf8' });
  const first = push('HEAD:refs/heads/main');
  assert.equal(first.status, 0, `a clean branch goes: ${first.stdout}${first.stderr}`);
  const tag = (name, email, msg) => execFileSync('git', ['-c', 'user.name=T', '-c', `user.email=${email}`, 'tag', '-a', name, '-m', msg], { cwd: dir });
  tag('v1', 't@example.org', 'About the Zorblex');
  const t = push('refs/tags/v1');
  assert.notEqual(t.status, 0, 'a tag message with a private term is refused');
  assert.ok(!`${t.stdout}${t.stderr}`.includes('Zorblex'));
  tag('v2', 't@mac.local', 'A release');
  assert.notEqual(push('refs/tags/v2').status, 0, 'a machine-made tagger identity is refused');
  tag('v3', 't@example.org', 'A release');
  assert.equal(push('refs/tags/v3').status, 0, 'a clean tag goes');
  execFileSync('git', ['checkout', '-q', '-b', 'side'], { cwd: dir });
  writeFileSync(join(dir, 'side.txt'), 'Polished the Zorblex.\n');
  execFileSync('git', ['add', 'side.txt'], { cwd: dir });
  commit(dir, 'side');
  assert.notEqual(push('--all').status, 0, 'another branch pushed with --all is checked');
  const remoteRefs = execFileSync('git', ['for-each-ref', '--format=%(refname)'], { cwd: bare, encoding: 'utf8' }).trim().split('\n').sort();
  assert.deepEqual(remoteRefs, ['refs/heads/main', 'refs/tags/v3']);
});

test('a malformed cv.json or site.privacy.json is reported in fixed words, never quoting the file', async () => {
  const src = fakeSource();
  const secret = 'quiet teapot words'; // no rule matches it, so only an error message could print it
  for (const files of [{ 'src/data/cv.json': `{"experience": [{"place": "${secret}" ` }, { 'site.privacy.json': `{"showNationality": true, "x": ${secret}}` }]) {
    const dir = fixture(files);
    const { code, out } = await check(['--repo', '--dir', dir, ...src.args]);
    assert.equal(code, 1, out);
    assert.ok(!out.includes('teapot'), out);
    assert.match(out, /does not parse/);
  }
  const dir = fixture({ 'src/data/cv.json': `{"name": "${secret}"` });
  const r = spawnSync(process.execPath, [join(SITE, 'scripts', 'check.mjs'), '--dir', dir, ...src.args], { encoding: 'utf8' });
  assert.ok(!`${r.stdout}${r.stderr}`.includes('teapot'), `${r.stdout}${r.stderr}`);
});

test('an unexpected error at the top level prints a fixed message', () => {
  const r = spawnSync(process.execPath, [join(SITE, 'scripts', 'check.mjs'), '--dir', '/nonexistent/Glimmerwick-teapot'], { encoding: 'utf8' });
  assert.notEqual(r.status, 0);
  assert.ok(!`${r.stdout}${r.stderr}`.includes('teapot'), `${r.stdout}${r.stderr}`);
});

test('a publishing checkout (the tool\'s marker) without the pre-push hook gets a warning, not only a note', async () => {
  const src = fakeSource();
  const dir = fixture({ 'notes.txt': 'clean\n' });
  commit(dir, 'clean');
  writeFileSync(join(dir, '.git', 'drsp-publish-checkout.json'), '{"createdBy": "scripts/publish-checkout.mjs"}');
  const r = await check(['--dir', dir, ...src.args]);
  assert.match(r.out, /rule: pre-push-hook/);
  const plain = fixture({ 'notes.txt': 'clean\n' });
  commit(plain, 'clean');
  assert.doesNotMatch((await check(['--dir', plain, ...src.args])).out, /rule: pre-push-hook/);
});
