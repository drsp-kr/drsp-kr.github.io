// Run with `npm test`. The scan of the repository's files and the hygiene checks
// (scripts/check-repo.mjs), against fixture git repositories in temporary directories.
// Fake private values only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { makeContext } from './check-rules.mjs';
import { checkRepo, checkHygiene, checkHistory, GIT_ENV } from './check-repo.mjs';
import { expectedShare, shareAssets } from './share-images.mjs';
import { sha256 } from './check-dist.mjs';
import { FAKE, FAKE_TERMS } from './check-fixtures.mjs';
import { cvPython } from './check-python.mjs';

const ON = { showNationality: true, showMilitary: true, showAiTools: true };
const OFF = { showNationality: false, showMilitary: false, showAiTools: false };
const FLAG_RULES = [{ flag: 'showMilitary', label: 'military service', pattern: '\\bSergeant\\b' }];
const ctx = (extra = {}) => makeContext({ priv: FAKE, terms: FAKE_TERMS, flags: ON, flagRules: FLAG_RULES, account: 'fakeuser', vaultNames: ['Fake Vault'], ...extra });

const CV = {
  experience: [{ title: 'Baker', dates: '2026', org: 'Some Bakery', place: 'Fakeville, Testland', bullets: ['Baked rye bread'] }],
  earlier: [],
};

/** A git repository with `tracked` added, `untracked` left on disk, and a .gitignore. */
export function repo({ tracked = {}, untracked = {}, ignore = 'site.local.json\nsite.private-terms.json\nnode_modules/\ndist/\n' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'check-repo-'));
  const write = (files) => {
    for (const [name, content] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), content);
    }
  };
  const all = { '.gitignore': ignore, 'src/data/cv.json': JSON.stringify(CV, null, 2), ...tracked };
  write(all);
  execFileSync('git', ['init', '-q'], { cwd: dir });
  execFileSync('git', ['add', '-f', '--', ...Object.keys(all)], { cwd: dir });
  write(untracked);
  return dir;
}
const rulesOf = (list, file) => list.filter((e) => !file || e.file === file).map((e) => e.rule);

test('a clean repository passes', () => {
  const r = checkRepo(repo({ tracked: { 'README.md': 'A site.\n\nFrom 2018 to 2020.' } }), ctx());
  assert.deepEqual(r.errors, []);
});

test('the pragma counts only in test and fixture files, is an error in src/, public/ and Markdown, and every use is listed', () => {
  const line = 'const x = "+44 20 7946 0958"; // privacy-check: allow (fake fixture)\n'; // privacy-check: allow (fake fixture)
  const r = checkRepo(repo({ tracked: {
    'scripts/a.test.mjs': `// fixture\n${line}`,
    'scripts/fixtures/b.txt': line,
    'scripts/tool.mjs': line,
    'src/lib/c.test.ts': line,
    'notes.md': line,
  } }), ctx());
  assert.deepEqual(r.errors.map((e) => [e.file, e.rule]).sort(), [
    ['notes.md', 'phone-like'], ['notes.md', 'pragma-misuse'],
    ['scripts/tool.mjs', 'phone-like'],
    ['src/lib/c.test.ts', 'phone-like'], ['src/lib/c.test.ts', 'pragma-misuse'],
  ]);
  assert.deepEqual(r.pragma.sort(), ['scripts/a.test.mjs:2', 'scripts/fixtures/b.txt:1']);
});

test('the real phone number and private terms are errors even on a pragma line of a test file', () => {
  const r = checkRepo(repo({ tracked: { 'scripts/t.test.mjs': `const p = "${FAKE.phone}"; // privacy-check: allow\nconst o = "Zorblex"; // privacy-check: allow\n` } }), ctx());
  assert.deepEqual(rulesOf(r.errors).sort(), ['phone', 'private-term']);
});

test('the town is fine only in a cv.json place or org field; a bullet of the same entry is scanned strictly', () => {
  assert.deepEqual(checkRepo(repo(), ctx()).errors, []);
  for (const bullet of ['Opened an office in Fakeville in 2026', 'Relocated to Fakeville, Testland']) {
    const cv = { ...CV, experience: [{ ...CV.experience[0], bullets: [bullet] }] };
    const r = checkRepo(repo({ tracked: { 'src/data/cv.json': JSON.stringify(cv, null, 2) } }), ctx());
    assert.deepEqual(r.errors.map((e) => [e.file, e.rule]), [['src/data/cv.json', 'town']], bullet);
  }
  const r = checkRepo(repo({ tracked: { 'src/content/prose/about.md': 'I work in Fakeville.\n', 'scripts/x.test.mjs': '// fixture for Fakeville\n' } }), ctx());
  assert.deepEqual(r.errors.map((e) => [e.file, e.rule]).sort(), [['scripts/x.test.mjs', 'town'], ['src/content/prose/about.md', 'town']]);
});

test('file names are scanned', () => {
  const r = checkRepo(repo({ tracked: { 'notes/fakeville-move.txt': 'x\n' } }), ctx());
  assert.deepEqual(r.errors.map((e) => [e.rule, e.where]), [['town', 'file name']]);
});

test('a phone split by tags, entities or zero-width characters is caught once decoded', () => {
  const d = FAKE.phone.replace(/\D/g, '');
  const r = checkRepo(repo({ tracked: {
    'src/components/A.astro': `<p>+${d.slice(0, 3)}<span>${d.slice(3, 7)}</span>${d.slice(7)}</p>\n`,
    'src/content/prose/b.md': `call &#43;${d.slice(0, 3)}&nbsp;${d.slice(3)}\n`,
    'scripts/c.mjs': `const s = '+${[...d].join('​')}';\n`,
  } }), ctx());
  assert.deepEqual(r.errors.map((e) => [e.file, e.rule]).sort(), [['scripts/c.mjs', 'phone'], ['src/components/A.astro', 'phone'], ['src/content/prose/b.md', 'phone']]);
  assert.ok(r.errors.every((e) => /once decoded/.test(e.where)), JSON.stringify(r.errors));
  assert.ok(!JSON.stringify(r.errors).includes(d.slice(3, 7)), 'the digits behind the tags are masked too');
});

test('untracked files that git would add are scanned; ignored ones are not', () => {
  const r = checkRepo(repo({ untracked: { 'notes.txt': 'see /Users/someone/x\n', 'dist/x.html': 'see /Users/someone/x\n' } }), ctx()); // privacy-check: allow (fake fixture)
  assert.deepEqual(r.errors.map((e) => [e.file, e.rule]), [['notes.txt', 'local-path']]);
});

test('a staged version that differs from the working tree is scanned too', () => {
  const dir = repo({ tracked: { 'notes.txt': 'Polished the Zorblex.\n' } });
  writeFileSync(join(dir, 'notes.txt'), 'Nothing here.\n');
  const r = checkRepo(dir, ctx());
  assert.deepEqual(r.errors.map((e) => [e.file, e.rule, e.where]), [['notes.txt', 'private-term', 'staged version, line 1']]);
});

test('binary files get a byte scan', () => {
  const r = checkRepo(repo({ tracked: { 'public/x.png': Buffer.concat([Buffer.from([0x89, 0, 1]), Buffer.from('made by fakeuser on a Mac'), Buffer.from([0])]) } }), ctx());
  assert.deepEqual(rulesOf(r.errors), ['account-name']);
});

test("the checker's own files have no exemption: generic words need the pragma (test files only), private terms always fail", () => {
  const r = checkRepo(repo({ tracked: {
    'scripts/check-rules.mjs': 'const words = /with my wife/;\n', // privacy-check: allow (fixture)
    'scripts/check-zz.test.mjs': 'const s = "with my wife"; // privacy-check: allow\nconst t = "Zorblex";\n', // privacy-check: allow (fixture)
  } }), ctx());
  assert.deepEqual(r.errors.map((e) => [e.file, e.rule]).sort(), [['scripts/check-rules.mjs', 'family'], ['scripts/check-zz.test.mjs', 'private-term']]);
});

test('flag-gated words are errors in site content when the flag is false, not in tooling', () => {
  const files = { 'src/content/prose/about.md': 'Sergeant in the army.\n', 'scripts/cv_rules.py': 'MILITARY = "Sergeant"\n' };
  assert.deepEqual(checkRepo(repo({ tracked: files }), ctx()).errors, []);
  const r = checkRepo(repo({ tracked: files }), ctx({ flags: OFF }));
  assert.deepEqual(r.errors.map((e) => [e.file, e.rule]), [['src/content/prose/about.md', 'flag:showMilitary']]);
});

test('an em dash in src/content/prose is a warning', () => {
  const r = checkRepo(repo({ tracked: { 'src/content/prose/about.md': 'Work — and more.\n', 'scripts/x.mjs': '// a — b\n' } }), ctx());
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.warnings.map((w) => [w.file, w.rule]), [['src/content/prose/about.md', 'em-dash']]);
});

test('an approved document whose hash does not match is an error naming the file', { skip: !cvPython().ok && 'no CV Python (pymupdf)' }, () => {
  const buf = pdfWith('I thank my wife.'); // privacy-check: allow (fixture)
  const dir = repo({ tracked: { 'public/research/d/thesis.pdf': buf } });
  const approved = [{ path: 'public/research/d/thesis.pdf', sha256: '0'.repeat(64), reason: 'r', acknowledged: new Set() }];
  assert.deepEqual(rulesOf(checkRepo(dir, ctx(), { approved }).errors), ['approved-hash', 'family']);
  const good = [{ ...approved[0], sha256: sha256(buf) }];
  assert.deepEqual(rulesOf(checkRepo(dir, ctx(), { approved: good }).errors), []);
});

/* ---------- history ---------- */

const commit = (dir, msg) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.org', 'commit', '-q', '-m', msg], { cwd: dir });

test('history: a private value removed from the working tree is still found in the commit that added it, masked', () => {
  const dir = repo({ tracked: { 'notes.txt': `Call ${FAKE.phone}\n` } });
  commit(dir, 'add notes');
  writeFileSync(join(dir, 'notes.txt'), 'clean\n');
  execFileSync('git', ['add', 'notes.txt'], { cwd: dir });
  commit(dir, 'clean notes');
  assert.deepEqual(checkRepo(dir, ctx()).errors, []);
  const h = checkHistory(dir, ctx());
  assert.deepEqual(h.errors.map((e) => [e.area, e.file, e.rule]), [['History', 'notes.txt', 'phone']]);
  const first = execFileSync('git', ['rev-list', '--max-parents=0', '--abbrev-commit', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim();
  assert.match(h.errors[0].where, new RegExp(`commit ${first}`));
  assert.ok(!JSON.stringify(h).includes('0142'));
});

test('history: commit messages and identities are scanned', () => {
  const dir = repo({ tracked: { 'a.txt': 'x\n' } });
  commit(dir, 'Polish the Zorblex');
  assert.deepEqual(checkHistory(dir, ctx()).errors.map((e) => [e.file, e.rule]), [['(commit message)', 'private-term']]);
  const who = repo({ tracked: { 'a.txt': 'x\n' } });
  execFileSync('git', ['-c', 'user.name=x', '-c', 'user.email=fakeuser@laptop.local', 'commit', '-q', '-m', 'm'], { cwd: who });
  assert.deepEqual(checkHistory(who, ctx()).errors.map((e) => [e.file, e.rule]), [['(commit author and committer)', 'account-name'], ['(commit author and committer)', 'identity']]);
});

test('history: a range scans only the new commits; a single ref scans what it reaches', () => {
  const dir = repo({ tracked: { 'a.txt': 'Polished the Zorblex\n' } });
  commit(dir, 'old');
  const old = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim();
  writeFileSync(join(dir, 'a.txt'), 'clean\n');
  execFileSync('git', ['add', 'a.txt'], { cwd: dir });
  commit(dir, 'new');
  assert.deepEqual(checkHistory(dir, ctx(), { revs: [`${old}..HEAD`] }).errors, []);
  assert.equal(checkHistory(dir, ctx(), { revs: ['HEAD'] }).errors.length, 1);
  execFileSync('git', ['checkout', '-q', '--orphan', 'clean'], { cwd: dir });
  commit(dir, 'one clean root');
  const root = checkHistory(dir, ctx(), { revs: ['clean'] });
  assert.deepEqual(root.errors, []);
  assert.equal(root.commits, 1);
});

/* ---------- hygiene ---------- */

const hyg = (dir, extra = {}) => checkHygiene(dir, ctx(), { pdfCheck: false, posts: null, ...extra });

test('hygiene: a clean repository passes', async () => {
  const dir = repo({ tracked: { 'src/content/posts/.sync-posts-owned': 'x', 'src/content/posts/.gitkeep': '', 'public/posts/.sync-posts-owned': 'x' }, untracked: { 'site.local.json': '{}' } });
  assert.deepEqual((await hyg(dir)).errors, []);
});

test('hygiene: site.local.json must be git-ignored and not tracked', async () => {
  const tracked = repo({ tracked: { 'site.local.json': '{}' } });
  assert.deepEqual(rulesOf((await hyg(tracked)).errors), ['local-config']);
  const unignored = repo({ ignore: 'site.local.json\ndist/\n', untracked: { 'site.local.json': '{}' } });
  assert.deepEqual((await hyg(unignored)).errors.map((e) => e.label), ['site.private-terms.json is not git-ignored: add it to .gitignore']);
  const terms = repo({ tracked: { 'site.private-terms.json': '{}' } });
  assert.deepEqual(rulesOf((await hyg(terms)).errors), ['local-config']);
});

test('hygiene: no .docx in public/cv/ or anywhere tracked', async () => {
  const dir = repo({ tracked: { 'public/cv/cv.docx': 'PK' } });
  assert.deepEqual(rulesOf((await hyg(dir)).errors), ['docx']);
  const ignoredOnDisk = repo({ ignore: 'site.local.json\nsite.private-terms.json\npublic/cv/*.docx\n', untracked: { 'public/cv/cv.docx': 'PK' } });
  assert.deepEqual(rulesOf((await hyg(ignoredOnDisk)).errors), ['docx']);
});

test('hygiene: mockups/ and .superpowers/ are not tracked', async () => {
  const dir = repo({ tracked: { 'mockups/a/index.html': 'x', '.superpowers/notes.md': 'x' } });
  assert.deepEqual(rulesOf((await hyg(dir)).errors).sort(), ['untracked-folder', 'untracked-folder']);
});

const POST = (draft) => `---\ntitle: A post\ndate: 2026-11-01\nsummary: A summary.\ndraft: ${draft}\nslug: SLUG\n---\n\nText of the post.\n`;

function vault() {
  const v = mkdtempSync(join(tmpdir(), 'check-vault-'));
  mkdirSync(join(v, 'posts'));
  mkdirSync(join(v, 'attach'));
  writeFileSync(join(v, 'posts', 'public.md'), POST(false).replace('SLUG', 'public-post'));
  writeFileSync(join(v, 'posts', 'private.md'), POST(true).replace('SLUG', 'private-post'));
  return { postsDir: join(v, 'posts'), attachDir: join(v, 'attach') };
}

test('hygiene: posts in the site are only those the sync writes from draft: false posts', async () => {
  const posts = vault();
  const markers = { 'src/content/posts/.sync-posts-owned': 'x', 'public/posts/.sync-posts-owned': 'x' };
  const synced = '---\ntitle: A post\ndate: 2026-11-01\nlang: en\nsummary: A summary.\n---\n\nText of the post.\n';
  const ok = repo({ tracked: { ...markers, 'src/content/posts/public-post.md': synced } });
  assert.deepEqual((await hyg(ok, { posts })).errors, []);
  const draft = repo({ tracked: { ...markers, 'src/content/posts/public-post.md': synced, 'src/content/posts/private-post.md': synced } });
  assert.deepEqual((await hyg(draft, { posts })).errors.map((e) => [e.rule, e.file]), [['posts', 'src/content/posts/private-post.md']]);
  const edited = repo({ tracked: { ...markers, 'src/content/posts/public-post.md': synced.replace('Text', 'Edited text') } });
  assert.deepEqual(rulesOf((await hyg(edited, { posts })).errors), ['posts']);
  const noSource = repo({ tracked: { ...markers, 'src/content/posts/public-post.md': synced } });
  assert.deepEqual(rulesOf((await hyg(noSource, { posts: null })).errors), ['posts']);
});

test('hygiene: a share image is accepted only on a published post, under its own name, as a clean 1200x630 JPEG', async () => {
  const posts = vault();
  const synced = '---\ntitle: A post\ndate: 2026-11-01\nlang: en\nsummary: A summary.\n---\n\nText of the post.\n';
  const font = 'public/fonts/open-sans-latin-wght-normal.woff2';
  const seg = (m, data) => Buffer.concat([Buffer.from([0xff, m, 0, data.length + 2]), data]);
  const jpeg = (w, extra = []) => Buffer.concat([Buffer.from([0xff, 0xd8]), ...extra, seg(0xc0, Buffer.from([8, 630 >> 8, 630 & 255, w >> 8, w & 255, 1, 1, 0x11, 0])), seg(0xda, Buffer.from([1, 1, 0, 0, 63, 0])), Buffer.from([0x12, 0x34, 0xff, 0xd9])]);
  const base = repo({ tracked: { [font]: 'font' } });
  const { name } = expectedShare(synced, shareAssets(base));
  const errorsWith = async (files) => {
    const dir = repo({ tracked: { [font]: 'font', 'src/content/posts/public-post.md': synced } });
    for (const [f, bytes] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, f)), { recursive: true });
      writeFileSync(join(dir, f), bytes);
    }
    return (await hyg(dir, { posts })).errors.map((e) => e.label);
  };
  assert.deepEqual(await errorsWith({ [`public/posts/public-post/${name}`]: jpeg(1200) }), []);
  assert.match((await errorsWith({ 'public/posts/public-post/share-00000000.jpg': jpeg(1200) }))[0], /outdated or unknown/);
  assert.match((await errorsWith({ [`public/posts/public-post/${name}`]: jpeg(800) }))[0], /1200x630/);
  assert.match((await errorsWith({ [`public/posts/public-post/${name}`]: jpeg(1200, [seg(0xfe, Buffer.from('a note'))]) }))[0], /metadata/);
  assert.match((await errorsWith({ [`public/posts/private-post/${name}`]: jpeg(1200) }))[0], /not written by the sync/);
  assert.match((await errorsWith({ 'public/posts/public-post/other.jpg': jpeg(1200) }))[0], /not written by the sync/);
});

test('hygiene: a post the sync took down (gone from the working tree, still in the index) is not an error', async () => {
  const posts = vault();
  const markers = { 'src/content/posts/.sync-posts-owned': 'x', 'public/posts/.sync-posts-owned': 'x' };
  const synced = '---\ntitle: A post\ndate: 2026-11-01\nlang: en\nsummary: A summary.\n---\n\nText of the post.\n';
  const dir = repo({ tracked: { ...markers, 'src/content/posts/public-post.md': synced, 'src/content/posts/old-post.md': synced, 'public/posts/old-post/old-post-1.png': 'x' } });
  rmSync(join(dir, 'src/content/posts/old-post.md'));
  rmSync(join(dir, 'public/posts/old-post'), { recursive: true });
  assert.deepEqual((await hyg(dir, { posts })).errors, []);
  // a deletion already staged is the same
  execFileSync('git', ['-C', dir, 'add', '-A', '--', 'src/content/posts', 'public/posts']);
  assert.deepEqual((await hyg(dir, { posts })).errors, []);
});

/* ---------- compressed files in history ---------- */

const noPy = !cvPython().ok && 'no CV Python (pymupdf)';

/** A PDF whose page text sits in a Flate-compressed stream (pymupdf compresses on save). */
function pdfWith(text, meta = {}) {
  const tmp = mkdtempSync(join(tmpdir(), 'check-pdf-'));
  const file = join(tmp, 'x.pdf');
  const code = 'import fitz,sys,json\nd=fitz.open()\np=d.new_page()\np.insert_text((72,72),sys.argv[2])\nd.set_metadata(json.loads(sys.argv[3]))\nd.save(sys.argv[1],deflate=True,garbage=3)';
  const r = spawnSync(cvPython().path, ['-c', code, file, text, JSON.stringify({ title: 'T', ...meta })]);
  assert.equal(r.status, 0, String(r.stderr));
  return readFileSync(file);
}

test('history: a PDF holding a private value in a compressed stream, then replaced, is caught in the range and the full scan', { skip: noPy }, () => {
  const dir = repo({ tracked: { 'a.txt': 'x\n' } });
  commit(dir, 'base');
  const base = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim();
  const leaky = pdfWith(`Call ${FAKE.phone} about the Zorblex`);
  assert.ok(!leaky.includes(Buffer.from('Zorblex')), 'the fixture text is compressed');
  writeFileSync(join(dir, 'public-note.pdf'), leaky);
  execFileSync('git', ['add', '-A'], { cwd: dir });
  commit(dir, 'add a pdf');
  writeFileSync(join(dir, 'public-note.pdf'), pdfWith('Nothing here'));
  execFileSync('git', ['add', '-A'], { cwd: dir });
  commit(dir, 'replace the pdf');
  assert.deepEqual(checkRepo(dir, ctx()).errors, []);
  for (const revs of [['HEAD'], [`${base}..HEAD`]]) {
    const h = checkHistory(dir, ctx(), { revs });
    assert.deepEqual([...new Set(h.errors.map((e) => e.rule))].sort(), ['phone', 'private-term'], revs[0]);
    assert.ok(!JSON.stringify(h).includes('Zorblex') && !JSON.stringify(h).includes('0142'));
  }
  const meta = repo({ tracked: { 'm.pdf': pdfWith('Fine', { author: 'fakeuser' }) } });
  commit(meta, 'pdf with a telling author');
  assert.deepEqual(checkHistory(meta, ctx()).errors.map((e) => e.rule), ['account-name']);
});

test('the working tree: a PDF is scanned by its extracted text too; the town is fine on a cv.json heading line only', { skip: noPy }, () => {
  const cv = { fields: [], headings: ['Some Bakery, Fakeville, Testland'] };
  const head = repo({ tracked: { 'public/cv/x.pdf': pdfWith('Some Bakery, Fakeville, Testland') } });
  assert.deepEqual(checkRepo(head, ctx(), { cv }).errors, []);
  const prose = repo({ tracked: { 'public/cv/x.pdf': pdfWith('I keep bees in Fakeville') } });
  assert.deepEqual(checkRepo(prose, ctx(), { cv }).errors.map((e) => e.rule), ['town']);
});

test('an approved document blob counts as approved only when its hash is the registered one', { skip: noPy }, () => {
  const text = 'I thank my wife.'; // privacy-check: allow (fixture)
  const buf = pdfWith(text);
  const entry = { path: 'public/research/d/thesis.pdf', sha256: sha256(buf), reason: 'r', acknowledged: new Set() };
  const dir = repo({ tracked: { 'public/research/d/thesis.pdf': buf } });
  commit(dir, 'thesis');
  assert.deepEqual(checkHistory(dir, ctx(), { approved: [entry] }).errors, []);
  writeFileSync(join(dir, 'public/research/d/thesis.pdf'), pdfWith(`${text} Zorblex`));
  execFileSync('git', ['add', '-A'], { cwd: dir });
  commit(dir, 'other version');
  assert.deepEqual(checkHistory(dir, ctx(), { approved: [entry] }).errors.map((e) => e.rule).sort(), ['family', 'private-term']);
});

test('an archive or office file cannot be inspected: an error in the working tree and in history', () => {
  const zip = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(40, 1)]);
  const gz = Buffer.concat([Buffer.from([0x1f, 0x8b, 0x08, 0x00]), Buffer.alloc(40, 2)]);
  const dir = repo({ tracked: { 'notes/old.docx': zip, 'notes/data.bin': gz, 'notes/a.7z': Buffer.from('x') } });
  assert.deepEqual(checkRepo(dir, ctx()).errors.map((e) => [e.file, e.rule]).sort(), [['notes/a.7z', 'archive'], ['notes/data.bin', 'archive'], ['notes/old.docx', 'archive']]);
  commit(dir, 'archives');
  for (const f of ['notes/old.docx', 'notes/data.bin', 'notes/a.7z']) execFileSync('git', ['rm', '-q', f], { cwd: dir });
  commit(dir, 'removed');
  assert.deepEqual(checkHistory(dir, ctx()).errors.map((e) => e.rule), ['archive', 'archive', 'archive']);
});

/* ---------- tags, other refs, identities ---------- */

const git = (dir, args, env = {}) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', env: { ...process.env, ...env } });

test('history: an annotated tag is scanned, its message and its tagger', () => {
  const dir = repo({ tracked: { 'a.txt': 'x\n' } });
  commit(dir, 'clean');
  git(dir, ['-c', 'user.name=T', '-c', 'user.email=t@example.org', 'tag', '-a', 'v1', '-m', 'Release for the Zorblex']);
  git(dir, ['-c', 'user.name=T', '-c', 'user.email=fakeuser@example.org', 'tag', '-a', 'v2', '-m', 'Release']);
  const h = checkHistory(dir, ctx(), { revs: ['--all'] });
  assert.deepEqual(h.errors.map((e) => [e.file, e.rule]).sort(), [['(tag v1)', 'private-term'], ['(tag v2)', 'account-name']]);
  const one = checkHistory(dir, ctx(), { revs: [git(dir, ['rev-parse', 'v1']).trim()] });
  assert.deepEqual(one.errors.map((e) => e.rule), ['private-term'], 'a tag pushed alone (the hook passes its object id)');
  assert.ok(!JSON.stringify(h).includes('Zorblex'));
});

test('history: a machine-made identity (.local, .lan, .home or "(none)") is an error for author, committer and tagger', () => {
  for (const email of ['someone@Box.local', 'someone@router.lan', 'someone@pc.home', 'someone@pc.(none)']) {
    const dir = repo({ tracked: { 'a.txt': 'x\n' } });
    execFileSync('git', ['-c', 'user.name=x', '-c', `user.email=${email}`, 'commit', '-q', '-m', 'm'], { cwd: dir });
    assert.deepEqual(checkHistory(dir, ctx()).errors.map((e) => [e.file, e.rule]), [['(commit author and committer)', 'identity']], email);
  }
  const dir = repo({ tracked: { 'a.txt': 'x\n' } });
  commit(dir, 'clean');
  git(dir, ['-c', 'user.name=T', '-c', 'user.email=t@mac.local', 'tag', '-a', 'v1', '-m', 'r']);
  assert.deepEqual(checkHistory(dir, ctx(), { revs: ['--all'] }).errors.map((e) => [e.file, e.rule]), [['(tag v1)', 'identity']]);
});

test('history: a file version over 50MB is an error, never skipped in silence', () => {
  const dir = repo({ tracked: { 'big.bin': Buffer.alloc(50 * 1024 * 1024 + 1, 0x41) } });
  commit(dir, 'big');
  assert.deepEqual(checkHistory(dir, ctx()).errors.map((e) => [e.file, e.rule]), [['big.bin', 'too-large']]);
});

test('repository markup: an encoded value in an attribute and a joined town in a file name are caught', () => {
  const d = FAKE.phone.replace(/\D/g, '');
  const r = checkRepo(repo({ tracked: { 'src/components/C.astro': `<a href="tel:%2B${d}">call</a>\n`, 'public/posts/IMG_fakeville_01.txt': 'x\n' } }), ctx());
  assert.deepEqual(r.errors.map((e) => [e.file, e.rule]).sort(), [['public/posts/IMG_fakeville_01.txt', 'town'], ['src/components/C.astro', 'phone']]);
});

/* ---------- replace refs, grafts, shallow clones ---------- */

test('history: a replace ref or graft cannot hide a commit, and its presence is an error', () => {
  const dir = repo({ tracked: { 'a.txt': 'Polished the Zorblex\n' } });
  commit(dir, 'dirty');
  writeFileSync(join(dir, 'a.txt'), 'clean\n');
  execFileSync('git', ['add', '-A'], { cwd: dir });
  commit(dir, 'clean');
  git(dir, ['replace', '--graft', 'HEAD']);
  for (const revs of [['HEAD'], ['--all']]) {
    const h = checkHistory(dir, ctx(), { revs });
    assert.ok(h.commits >= 2, 'both commits are counted (with --all also the replacement object)');
    assert.ok(h.errors.some((e) => e.rule === 'private-term'), 'the dirty commit is still scanned');
    assert.ok(h.errors.some((e) => e.rule === 'replace-refs'), 'the replace ref is reported');
  }
  const graft = repo({ tracked: { 'a.txt': 'x\n' } });
  commit(graft, 'one');
  writeFileSync(join(graft, '.git', 'info', 'grafts'), '0000000000000000000000000000000000000000\n');
  assert.ok(checkHistory(graft, ctx()).errors.some((e) => e.rule === 'replace-refs'));
});

test('history: a shallow clone is an error (its history is incomplete)', () => {
  const dir = repo({ tracked: { 'a.txt': 'x\n' } });
  commit(dir, 'one');
  writeFileSync(join(dir, 'a.txt'), 'y\n');
  execFileSync('git', ['add', '-A'], { cwd: dir });
  commit(dir, 'two');
  const clone = mkdtempSync(join(tmpdir(), 'check-shallow-'));
  execFileSync('git', ['clone', '-q', '--depth', '1', `file://${dir}`, clone]);
  assert.ok(checkHistory(clone, ctx()).errors.some((e) => e.rule === 'shallow'));
});

test('a PDF saved with ASCII-armoured streams is handled as a PDF, not as text', { skip: noPy }, () => {
  const tmp = mkdtempSync(join(tmpdir(), 'check-pdf-'));
  const file = join(tmp, 'x.pdf');
  const code = 'import fitz,sys\nd=fitz.open()\np=d.new_page()\np.insert_text((72,72),sys.argv[2])\nd.save(sys.argv[1],deflate=True,ascii=True)';
  assert.equal(spawnSync(cvPython().path, ['-c', code, file, 'About the Zorblex']).status, 0);
  const buf = readFileSync(file);
  assert.ok(!buf.includes(Buffer.from('Zorblex')) && !buf.includes(0), 'the fixture is ASCII and hides the text');
  for (const name of ['public/a.pdf', 'notes/a.dat']) {
    const r = checkRepo(repo({ tracked: { [name]: buf } }), ctx());
    assert.ok(r.errors.some((e) => e.rule === 'private-term'), name);
  }
});

test('the gate reads git with replace refs off and a graft file that can never exist (no deprecation hint)', () => {
  assert.equal(GIT_ENV.GIT_NO_REPLACE_OBJECTS, '1');
  assert.equal(GIT_ENV.GIT_GRAFT_FILE, '/dev/null/no-grafts');
});

test('a portrait in public/ with EXIF, GPS or XMP is an error; a clean one passes', async () => {
  const { skeletonJpeg, withMetadata } = await import('./image-fixtures.mjs');
  const bad = checkRepo(repo({ tracked: { 'public/portrait.jpg': withMetadata(skeletonJpeg()) } }), ctx());
  assert.ok(rulesOf(bad.errors, 'public/portrait.jpg').includes('portrait-metadata'));
  const good = checkRepo(repo({ tracked: { 'public/portrait.jpg': skeletonJpeg() } }), ctx());
  assert.deepEqual(rulesOf(good.errors, 'public/portrait.jpg'), []);
});
