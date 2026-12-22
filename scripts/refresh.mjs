#!/usr/bin/env node
/*
  npm run refresh: regenerate everything the site takes from the private
  inputs, in order, and say in plain Korean what changed.

    1. scripts/export_cv.py      the CV source -> src/data/cv.json
    2. scripts/sync-posts.mjs    the vault's public posts -> src/content/posts, public/posts;
                                 then scripts/share-images.mjs draws missing link-preview images
                                 (a failure is reported, not an error)
    3. scripts/pdf-sources.mjs   whether the CV PDF and the dissertation PDF are
                                 older than their sources (reported, never rebuilt:
                                 the CV PDF needs Microsoft Word)

  Then the changes against the last commit: posts added, updated and taken
  down (titles), and whether the CV data changed (field names only, never
  values). Nothing is committed. Exit 1 when a step fails or a post has an
  error; 0 otherwise (a stale PDF is reported, not an error, here). In
  runRefresh's result a post with an error does not make ok false: that post
  is skipped (not published) and npm run publish goes on with the rest; only
  a post that could not be taken down stops it.
*/
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { cvPython } from './check-python.mjs';
import { pdfStatus } from './pdf-sources.mjs';
import { headOf, readBlob, summarise, treeMap, worktreeTree } from './publish-checkout.mjs';
import { postHint, sortSkipped } from './post-messages.mjs';

const SITE = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** The files refresh writes (and publish may find uncommitted). */
export const REFRESH_PATHS = [/^src\/data\/cv\.json$/, /^src\/content\/posts\//, /^public\/posts\//];
/** The files the hand-run PDF builders write (npm run cv:pdf, npm run dissertation:pdf). */
export const PDF_PATHS = [/^public\/cv\/Sinmyung-Park-CV\.pdf$/, /^public\/research\/dissertation\/[^/]+\.pdf$/, /^src\/data\/dissertation\.json$/, /^site\.pdf-sources\.json$/];
export const GENERATED = [...REFRESH_PATHS, ...PDF_PATHS];
export const isGenerated = (p) => GENERATED.some((re) => re.test(p));
/** The same files as git pathspecs (folders and files), for `git add -A`: every generated path is under one of them. */
export const GENERATED_PATHSPECS = ['src/data/cv.json', 'src/content/posts', 'public/posts', 'public/cv/Sinmyung-Park-CV.pdf', 'public/research/dissertation', 'src/data/dissertation.json', 'site.pdf-sources.json'];

function runExportCv(siteDir) {
  const py = cvPython();
  const r = spawnSync(py.ok ? py.path : 'python3', ['-B', join(siteDir, 'scripts', 'export_cv.py')], { encoding: 'utf8', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } });
  return { ok: r.status === 0, message: (r.stderr || r.stdout || '').trim().split('\n').slice(-3).join(' ') };
}

async function runSync() {
  const { syncPosts, defaultDirs } = await import('./sync-posts.mjs');
  return syncPosts(defaultDirs());
}

async function runShareImages(siteDir) {
  const { shareImages } = await import('./share-images.mjs');
  return shareImages({ siteDir });
}

/** The changes the refresh made, against HEAD, restricted to the refreshed files. */
export function refreshChanges(siteDir) {
  const only = (m) => new Map([...m].filter(([p]) => REFRESH_PATHS.some((re) => re.test(p))));
  const oldTree = only(treeMap(siteDir, headOf(siteDir)));
  const newTree = only(treeMap(siteDir, worktreeTree(siteDir)));
  return summarise({ oldTree, newTree, readOld: (p) => readBlob(siteDir, oldTree.get(p)), readNew: (p) => readBlob(siteDir, newTree.get(p)) });
}

/**
  The refresh, with its steps injectable for tests. Returns
  {ok, pdf: {kind: {state, line}}, changes, postErrors}.
*/
export async function runRefresh({ siteDir = SITE, out = (s) => console.log(s), exportCv = runExportCv, sync = runSync, share = runShareImages, status = pdfStatus } = {}) {
  out('[1/3] CV 내용 만들기 (CV 원본 -> src/data/cv.json)');
  const cv = exportCv(siteDir);
  if (!cv.ok) {
    out(`  CV 내용을 만들지 못했습니다: ${cv.message}`);
    out('  멈췄습니다. 위 메시지대로 CV 원본이나 site.local.json(cvSource)을 고친 뒤 다시 실행하세요.');
    return { ok: false, step: 'cv' };
  }
  out('  됐습니다.');

  out('[2/3] 글 가져오기 (볼트 -> 사이트)');
  let r;
  try {
    r = await sync(siteDir);
  } catch (e) {
    if (e?.code === 'ERR_MODULE_NOT_FOUND') {
      out(`  글을 가져오지 못했습니다: 필요한 꾸러미가 설치되어 있지 않습니다 (${String(e.message).split('\n')[0]}).`);
      out('  멈췄습니다. 사이트 폴더에서 npm ci 를 한 번 실행한 뒤 다시 하세요.');
      return { ok: false, step: 'packages' };
    }
    out(`  글을 가져오지 못했습니다: ${e.message}`);
    out('  멈췄습니다. site.local.json의 postsDir(글 폴더), attachDir(첨부 폴더)를 확인하세요.');
    return { ok: false, step: 'posts' };
  }
  const { drafts, unclear, errors } = sortSkipped(r.skipped);
  out(`  공개할 글 ${r.published.length}개${drafts.length ? `, 초안이라 올리지 않는 글 ${drafts.length}개` : ''}.`);
  for (const u of unclear) out(`  올리지 않음, ${u.file}: ${postHint(u)} (${u.reason})`);
  for (const w of r.warnings) out(`  참고, ${w.file}: ${w.message}`);
  for (const e of errors) out(`  오류, ${e.file}: ${e.reason} (이 글은 올라가지 않습니다). ${postHint(e)}`);
  // a post that could not be taken down may still be live: that stops the run
  const stuck = errors.filter((e) => e.takedown);
  if (stuck.length) {
    out('  멈췄습니다. 사이트에서 내려야 할 글을 내리지 못했습니다 (위 오류). 비서에게 화면을 보여 주세요.');
    return { ok: false, step: 'takedown', postErrors: errors };
  }

  try {
    const drawn = await share(siteDir);
    if (drawn.length) out(`  공유 그림을 그린 글 ${drawn.length}개: ${drawn.join(', ')}`);
  } catch (e) {
    out(`  참고: 글의 공유 그림을 새로 그리지 못했습니다 (${e.message}). 글은 그대로 올라가고, 새 글은 사이트 공통 그림을 씁니다.`);
  }

  out('[3/3] PDF 확인 (다시 만들지는 않습니다)');
  const pdf = status({ siteDir });
  for (const s of Object.values(pdf)) out(`  ${s.line}`);

  const changes = refreshChanges(siteDir);
  out('');
  out('마지막 커밋과 비교해 바뀐 것:');
  const { added, updated, removed } = changes.posts;
  const t = (ps) => ps.map((p) => `"${p.title}"`).join(', ');
  if (!added.length && !updated.length && !removed.length) out('  글: 바뀐 글이 없습니다.');
  if (added.length) out(`  새 글 ${added.length}개: ${t(added)}`);
  if (updated.length) out(`  고친 글 ${updated.length}개: ${t(updated)}`);
  if (removed.length) out(`  내린 글 ${removed.length}개: ${t(removed)}`);
  out(changes.cv.changed ? `  CV 내용: 바뀜 (바뀐 항목: ${changes.cv.fields.join(', ')})` : '  CV 내용: 바뀌지 않음');
  if (errors.length) {
    out('');
    out(`글 ${errors.length}개에 오류가 있어 그 글만 올라가지 않습니다 (${errors.map((e) => e.file).join(', ')}). 나머지는 그대로 진행할 수 있습니다. 고친 뒤 다시 실행하면 그 글도 올라갑니다.`);
  }
  // a post with an error is skipped (as the sync treats it: not published); the rest goes on
  return { ok: true, step: errors.length ? 'post-errors' : 'done', pdf, changes, postErrors: errors };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runRefresh()
    .then((r) => {
      process.exitCode = r.ok && !r.postErrors?.length ? 0 : 1;
    })
    .catch((e) => {
      console.error(`refresh: ${e.message}`);
      process.exitCode = 1;
    });
}
