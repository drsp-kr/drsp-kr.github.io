#!/usr/bin/env node
/*
  npm run publish: the one command for going live (after the first publication).

    npm run publish                  refresh, check, and show what will change; stops there
    npm run publish -- --yes         ... then commit, prepare the publishing checkout, check it
                                     in full and push from it
    npm run publish -- --dry-run     refresh, check and the summary only; never commits or pushes
    npm run publish:init             (once) create the publishing checkout with one clean root
                                     commit and run the full check on it; never pushes. Refused
                                     once the site has been published, unless --new-history
                                     (only for the history replacement after a leak)
    npm run publish:recover          after a publication, when the publishing checkout is lost:
                                     clone the public repository back into publishDir, set it up
                                     again and run the full check on it; never pushes
    --allow-stale-pdf                publish although a PDF is older than its source

  This repository (the private source) is never pushed: its history holds
  private values and every commit carries the machine's identity. The public
  repository is a separate local "publishing checkout" (publishDir in the
  git-ignored site.local.json, required; there is no default) holding only the
  publishable files of HEAD, with its own history under the neutral identity
  publishIdentity ({name, email}, a GitHub noreply address). After the first
  successful push, a record of the publication (remote address and dates) is
  kept in this repository's .git folder, so a lost checkout is told apart
  from a site that is not public yet. See PUBLISHING.md.

  Steps of a publication; each stops the run with a Korean message on failure:
    1. this repository has no remote, and no uncommitted changes but generated ones
    2. npm run refresh (CV data, posts; PDF staleness)
    3. the day-to-day check on the working tree (npm run check -- --head-only)
    4. the summary against what is published (the publishing checkout's origin/main,
       fetched first, else its last commit, else nothing); a remote changed
       elsewhere (origin/main not an ancestor of the checkout) stops here;
       nothing changed -> exit 0
    5. without --yes (or with --dry-run): stop
    6. commit the generated files here
    7. export HEAD (git archive) into the publishing checkout, commit there with the
       neutral identity, run the FULL check there (PASSED FOR PUBLISHING), then push;
       no remote there yet -> stop, saying the site is not published yet
    8. print the site address
*/
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  BRANCH, MARKER, MARKER_CONTENT, REFUSE_HOOK_TAG, cleanGitEnv, cleanHooks, commitHeaderProblems, gitDirProblem, scrubProcessEnv, worktreeProblem, commitCheckout, configureCheckout, ensureExclude, exportTree, formatSummary, git, headOf, initCheckout, installPrePushHook,
  installRefusePushHook, loadPages, machineIdentity, pageHashes, readBlob, remoteRef, remotesOf, savePages, summarise, syncTree, targetProblem,
  resetCheckout, treeMap, undoLastCommit, validateIdentity, worktreeTree,
} from './publish-checkout.mjs';
import { GENERATED_PATHSPECS, isGenerated } from './refresh.mjs';

const SITE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const GUIDE = '처음 공개는 비서와 함께 한 번만 합니다 (PUBLISHING.md의 "First publication").';

/* ---------- configuration ---------- */

export function loadConfig(siteDir) {
  const f = join(siteDir, 'site.local.json');
  if (!existsSync(f)) return {};
  return JSON.parse(readFileSync(f, 'utf8'));
}

/** The publishing checkout's folder from site.local.json (required: there is no default), or null. */
export function publishDirOf(config, home = homedir()) {
  const p = typeof config?.publishDir === 'string' ? config.publishDir.trim() : '';
  return p ? resolve(p.replace(/^~(?=$|\/)/, home)) : null;
}

/* ---------- the record of a publication (in this repository's .git, never published) ---------- */

export const PUBLISHED_RECORD = 'drsp-published.json';
const recordPath = (siteDir) => resolve(siteDir, git(siteDir, ['rev-parse', '--git-path', PUBLISHED_RECORD]).trim());

/** {remote, first, last} once a push succeeded, else null. */
export function publishedRecord(siteDir) {
  try {
    const r = JSON.parse(readFileSync(recordPath(siteDir), 'utf8'));
    return r && typeof r.remote === 'string' && r.remote ? r : null;
  } catch {
    return null;
  }
}

function recordPublication(siteDir, publishDir) {
  const was = publishedRecord(siteDir);
  let remote = '';
  try {
    remote = git(publishDir, ['remote', 'get-url', 'origin']).trim();
  } catch {
    remote = was?.remote ?? '';
  }
  const now = new Date().toISOString();
  writeFileSync(recordPath(siteDir), JSON.stringify({ remote, first: was?.first ?? now, last: now }, null, 2) + '\n');
}

/** The last commit pushed from the checkout (inside its .git, never published), or null. */
const pushedFile = (dir) => join(dir, '.git', 'drsp-publish', 'pushed');
export function readPushed(dir) {
  try {
    const v = readFileSync(pushedFile(dir), 'utf8').trim();
    return /^[0-9a-f]{40,64}$/.test(v) ? v : null;
  } catch {
    return null;
  }
}
function writePushed(dir, commit) {
  mkdirSync(dirname(pushedFile(dir)), { recursive: true });
  writeFileSync(pushedFile(dir), `${commit}\n`);
}

const LOST = (dir) => `멈췄습니다: 공개용 폴더가 없어졌습니다 (${dir}). 사이트는 이미 공개되어 있으니, 그 폴더가 옮겨졌거나 지워진 것입니다. 처음 공개(npm run publish:init)를 다시 하지 마세요. 폴더를 옮겼다면 제자리로 돌려놓거나 site.local.json의 publishDir를 고치고, 지워졌다면 npm run publish:recover 로 GitHub에서 되살립니다 (비서에게 알려 주세요). 아무것도 올리지 않았습니다.`;
const REMOTE_CHANGED = '멈췄습니다: GitHub 저장소가 다른 곳에서 바뀌었습니다 (이 도구가 올리지 않은 커밋이 GitHub에 있습니다. 예: GitHub 웹페이지에서 README를 추가했거나 파일을 고친 경우). 아무것도 올리지 않았습니다. 다시 실행하지 말고 비서에게 화면을 보여 주세요 (PUBLISHING.md의 "The remote was changed elsewhere").';
const PACKAGES = '멈췄습니다: 필요한 꾸러미(node_modules)가 설치되어 있지 않습니다. 사이트 폴더에서 npm ci 를 한 번 실행한 뒤 다시 하세요. 아무것도 올리지 않았습니다.';

/**
  The Korean message for a failed check, from its output: packages not
  installed, the build failed (no RESULT line), no browser for the
  accessibility pass, an approved document changed; else the general one.
*/
export function explainGateFailure(text, { publishing = false } = {}) {
  const general = publishing
    ? '멈췄습니다: 공개용 폴더의 전체 검사를 통과하지 못했습니다 (위 목록). 아무것도 올리지 않았습니다.'
    : '멈췄습니다: 검사에서 문제가 나왔습니다 (위 Errors 목록). 아무것도 올리지 않았습니다.';
  if (typeof text !== 'string') return general;
  if (/ERR_MODULE_NOT_FOUND|Cannot find (?:package|module)|astro: (?:command )?not found|command not found: astro/.test(text)) return PACKAGES;
  if (!/^RESULT: /m.test(text)) return '멈췄습니다: 사이트를 만들지(빌드) 못했습니다 (위 메시지). 아무것도 올리지 않았습니다. 비서에게 화면을 보여 주세요.';
  if (/rule: no-chromium\b/.test(text)) return '멈췄습니다: 접근성 검사에 쓰는 브라우저(Chromium)를 찾지 못했습니다. 사이트 폴더에서 npx playwright-core install chromium 을 한 번 실행한 뒤 다시 하세요. 아무것도 올리지 않았습니다.';
  if (/rule: approved-hash\b/.test(text)) return '멈췄습니다: 공개하기로 정한 문서(학위논문 PDF)가 등록된 파일과 달라졌습니다. 아무것도 올리지 않았습니다. 되돌리거나 다시 승인해야 합니다: 비서에게 알려 주세요 (npm run approved:hash 가 새 값과 고칠 곳을 보여 줍니다).';
  return general;
}

export function siteUrl(siteDir) {
  const f = join(siteDir, 'astro.config.mjs');
  const m = existsSync(f) ? readFileSync(f, 'utf8').match(/\bsite:\s*['"]([^'"]+)['"]/) : null;
  return (m ? m[1] : 'https://drsp-kr.github.io').replace(/\/?$/, '/');
}

/** Paths with uncommitted changes (tracked or untracked, not ignored). */
export function dirtyPaths(dir) {
  const out = git(dir, ['status', '--porcelain', '-z', '--untracked-files=all']);
  const paths = [];
  const parts = out.split('\0').filter(Boolean);
  for (let i = 0; i < parts.length; i += 1) {
    const code = parts[i].slice(0, 2);
    paths.push(parts[i].slice(3));
    if (code[0] === 'R' || code[0] === 'C') i += 1; // the rename's source
  }
  return paths;
}

/** Why this repository may not take part (it has a remote), or ''. */
export function sourceProblem(siteDir) {
  const remotes = remotesOf(siteDir);
  if (remotes.length) {
    return `이 저장소(개인 원본)에 원격 저장소가 연결되어 있습니다 (${remotes.join(', ')}). 이 저장소의 기록에는 개인 정보가 있어 절대 올리지 않습니다. 연결을 지우세요: git remote remove ${remotes[0]}`;
  }
  return '';
}

/* ---------- the real steps (replaced in tests) ---------- */

function realRefresh(siteDir, out) {
  return import('./refresh.mjs').then((m) => m.runRefresh({ siteDir, out }));
}

function run(cmd, args, opts) {
  return new Promise((done) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], env: cleanGitEnv(), ...opts });
    let text = '';
    child.stdout.on('data', (d) => {
      text += d;
      process.stdout.write(d);
    });
    child.stderr.on('data', (d) => {
      text += d;
      process.stderr.write(d);
    });
    child.on('close', (code) => done({ code, text }));
    child.on('error', (e) => done({ code: -1, text: String(e.message) }));
  });
}

/** npm run check -- --head-only: build + built site + working tree + hygiene + accessibility. */
async function realDayGate(siteDir) {
  const r = await run('npm', ['run', 'check', '--', '--head-only'], { cwd: siteDir });
  return { ok: r.code === 0 && finalResult(r.text).startsWith('RESULT: DAY-TO-DAY PASS ONLY'), text: r.text };
}

/** The gate's RESULT line, only when it is the last non-empty line of the output; else ''. */
export function finalResult(text) {
  const last = String(text).split('\n').map((l) => l.trim()).filter(Boolean).pop() ?? '';
  return last.startsWith('RESULT: ') ? last : '';
}

/**
  The full check on the publishing checkout: build there (its node_modules is
  a link to this repository's, excluded in .git/info/exclude), then
  scripts/check.mjs with every check and ALL of its history, reading the
  private values from this repository's local files.
*/
/**
  The checkout's node_modules is a link to this repository's. A link to
  anywhere else (the site folder was moved or renamed: the old link dangles)
  is replaced; a real folder there is left alone.
*/
export function linkNodeModules(dir, siteDir) {
  const nm = join(dir, 'node_modules');
  const want = join(siteDir, 'node_modules');
  let st = null;
  try {
    st = lstatSync(nm);
  } catch {
    st = null;
  }
  if (st && !st.isSymbolicLink()) return;
  if (st && readlinkSync(nm) === want) return;
  if (st) unlinkSync(nm);
  symlinkSync(want, nm, 'dir');
}

async function realPublishGate(dir, siteDir) {
  linkNodeModules(dir, siteDir);
  const b = await run(process.execPath, [join(dir, 'node_modules', 'astro', 'bin', 'astro.mjs'), 'build'], { cwd: dir });
  if (b.code !== 0) return { ok: false, passed: false, text: b.text };
  const c = await run(process.execPath, [join(siteDir, 'scripts', 'check.mjs'), '--dir', dir, '--config', join(siteDir, 'site.local.json'), '--terms', join(siteDir, 'site.private-terms.json')], { cwd: siteDir });
  const passed = c.code === 0 && finalResult(c.text).startsWith('RESULT: PASSED FOR PUBLISHING');
  return { ok: passed, passed, text: c.text };
}

/** The full check, where a check that throws counts as a failure (never as unchecked). */
async function safeGate(gate, dir, siteDir) {
  try {
    return await gate(dir, siteDir);
  } catch (e) {
    return { ok: false, passed: false, text: `RESULT: FAILED, the check stopped (${String(e?.message ?? e).split('\n')[0]}).` };
  }
}

function realPush(dir) {
  const r = spawnSync('git', ['-C', dir, 'push', 'origin', 'HEAD:refs/heads/main'], { stdio: ['ignore', 'inherit', 'pipe'], encoding: 'utf8', env: cleanGitEnv() });
  process.stderr.write(r.stderr ?? '');
  return { ok: r.status === 0, refused: pushRefusedByHook(r.stderr), rejected: pushRejectedByRemote(r.stderr) };
}

/** Bring origin/main up to date in the checkout: {ok}. */
function realFetch(dir) {
  const r = spawnSync('git', ['-C', dir, 'fetch', '-q', '--no-tags', 'origin'], { stdio: ['ignore', 'ignore', 'pipe'], encoding: 'utf8', env: cleanGitEnv() });
  return { ok: r.status === 0 };
}

/** True when a push's error output shows the checkout's pre-push hook refused it (its messages start so). */
export const pushRefusedByHook = (stderr) => /올리지 않았습니다:|failed to push some refs[\s\S]*pre-push|pre-push hook declined/.test(String(stderr ?? ''));
/** True when the remote refused the push because it holds commits the checkout does not (changed elsewhere). */
export const pushRejectedByRemote = (stderr) => /\[rejected\]|\(fetch first\)|non-fast-forward|Updates were rejected/.test(String(stderr ?? ''));
const isAncestor = (dir, a, b) => spawnSync('git', ['-C', dir, 'merge-base', '--is-ancestor', a, b], { env: cleanGitEnv() }).status === 0;

/** The source repository refuses every push (the hook publish:init installs); reinstalled when missing. '' or a Korean reason. */
export function sourceHookProblem(siteDir) {
  const hooksRel = git(siteDir, ['rev-parse', '--git-path', 'hooks']).trim();
  const hook = join(resolve(siteDir, hooksRel), 'pre-push');
  if (existsSync(hook) && readFileSync(hook, 'utf8').includes(REFUSE_HOOK_TAG)) return '';
  const r = installRefusePushHook(siteDir);
  return r.installed ? '' : `이 저장소(개인 원본)에 모든 push를 거절하는 pre-push hook을 둘 수 없습니다 (${r.reason}).`;
}

/* ---------- the run ---------- */

function parseArgs(argv) {
  const a = { yes: false, dryRun: false, init: false, recover: false, newHistory: false, allowStalePdf: false };
  for (const v of argv) {
    if (v === '--yes') a.yes = true;
    else if (v === '--dry-run') a.dryRun = true;
    else if (v === '--init') a.init = true;
    else if (v === '--recover') a.recover = true;
    else if (v === '--new-history') a.newHistory = true;
    else if (v === '--allow-stale-pdf') a.allowStalePdf = true;
    else throw new Error(`모르는 옵션입니다: ${v} (쓸 수 있는 것: --yes, --dry-run, --allow-stale-pdf)`);
  }
  if (a.yes && a.dryRun) throw new Error('--yes 와 --dry-run 은 함께 쓸 수 없습니다.');
  return a;
}

/** Every commit of the checkout carries exactly the identity (author and committer). */
export function historyIdentities(dir) {
  if (!headOf(dir)) return [];
  return [...new Set(git(dir, ['log', '--format=%an <%ae>%n%cn <%ce>']).split('\n').filter(Boolean))];
}

const today = () => new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 10); // Uganda time (UTC+3)

/**
  Run a publication (or --init). Every step is injectable:
    deps.siteDir, deps.home, deps.out(line), deps.refresh(siteDir, out) -> {ok, pdf},
    deps.dayGate(siteDir) -> {ok}, deps.publishGate(dir, siteDir) -> {ok, passed},
    deps.push(dir) -> {ok, refused, rejected}, deps.fetch(dir) -> {ok},
    deps.machine -> {name, email, account, host},
    deps.hook -> {node, check} for the publishing checkout's pre-push hook.
  Returns the exit code.
*/
export async function runPublish(argv, deps = {}) {
  // every GIT_* variable that could point git at another repository is removed first,
  // for this process (in-process checks) and every child it starts
  scrubProcessEnv();
  const siteDir = deps.siteDir ?? SITE;
  const home = deps.home ?? homedir();
  const out = deps.out ?? ((s) => console.log(s));
  const stop = (msg, code = 1) => {
    out('');
    out(msg);
    return code;
  };
  let a;
  try {
    a = parseArgs(argv);
  } catch (e) {
    return stop(e.message);
  }
  const refresh = deps.refresh ?? realRefresh;
  const dayGate = deps.dayGate ?? realDayGate;
  const publishGate = deps.publishGate ?? realPublishGate;
  const push = deps.push ?? realPush;
  const fetch = deps.fetch ?? realFetch;
  const machine = deps.machine ?? machineIdentity(siteDir);

  const problem = sourceProblem(siteDir);
  if (problem) return stop(`멈췄습니다: ${problem}`);
  let config;
  try {
    config = loadConfig(siteDir);
  } catch {
    return stop('멈췄습니다: site.local.json을 읽지 못했습니다 (JSON 형식을 확인하세요).');
  }
  const publishDir = publishDirOf(config, home);
  if (!publishDir) return stop('멈췄습니다: site.local.json에 공개용 폴더 위치(publishDir)가 없습니다. 사이트 폴더 옆의 "<사이트 폴더 이름>-publish" 같은 절대 경로를 적어 주세요 (site.local.example.json 참고). 아무것도 올리지 않았습니다.');
  const record = publishedRecord(siteDir);
  const hookOpts = {
    node: deps.hook?.node ?? process.execPath,
    check: deps.hook?.check ?? join(SITE, 'scripts', 'check.mjs'),
    config: join(siteDir, 'site.local.json'),
    terms: join(siteDir, 'site.private-terms.json'),
  };

  if (a.init) {
    if (record && !a.newHistory) {
      return stop('멈췄습니다: 이 사이트는 이미 공개되어 있어 처음 공개(publish:init)는 다시 하지 않습니다. 공개용 폴더를 잃어버렸다면 npm run publish:recover 를 쓰세요. (개인 정보가 새어 나가 공개 기록을 새로 만들어야 할 때만: npm run publish:init -- --new-history, PUBLISHING.md 참고)');
    }
    return runInit({ siteDir, home, out, stop, config, publishDir, machine, publishGate, hookOpts });
  }
  if (a.recover) return runRecover({ siteDir, home, out, stop, config, publishDir, machine, publishGate, hookOpts, record });
  if (!existsSync(publishDir) && record) return stop(LOST(publishDir));

  // 1. nothing uncommitted but generated files
  const dirty = dirtyPaths(siteDir).filter((p) => !isGenerated(p));
  if (dirty.length) {
    return stop(`멈췄습니다: 커밋하지 않은 변경이 있습니다 (${dirty.slice(0, 5).join(', ')}${dirty.length > 5 ? ` 외 ${dirty.length - 5}개` : ''}). 먼저 커밋하거나 되돌린 뒤 다시 실행하세요. 아무것도 올리지 않았습니다.`);
  }

  // 2. refresh
  out('== 1단계: 새로 가져오기 (npm run refresh) ==');
  const r = await refresh(siteDir, out);
  if (!r.ok) {
    return stop({
      cv: '멈췄습니다: CV 내용을 만들지 못했습니다 (위 메시지). CV 원본(cv_data.py)을 확인하거나 비서에게 화면을 보여 주세요. 아무것도 올리지 않았습니다.',
      posts: '멈췄습니다: 글을 가져오지 못했습니다 (위 메시지). site.local.json의 글 폴더(postsDir)와 첨부 폴더(attachDir) 위치를 확인하세요. 아무것도 올리지 않았습니다.',
      takedown: '멈췄습니다: 내려야 할 글을 사이트 폴더에서 지우지 못했습니다 (위 오류). 아무것도 올리지 않았습니다. 비서에게 화면을 보여 주세요.',
      packages: PACKAGES,
    }[r.step] ?? '멈췄습니다: 새로 가져오기에서 문제가 있었습니다 (위 메시지). 아무것도 올리지 않았습니다.');
  }
  const stale = Object.values(r.pdf ?? {}).filter((s) => s.state === 'stale' || s.state === 'pdf-changed');
  if (stale.length && !a.allowStalePdf && !a.dryRun) {
    return stop(`멈췄습니다: PDF가 원본과 맞지 않습니다.\n${stale.map((s) => `  ${s.line}`).join('\n')}\nPDF를 다시 만든 뒤 다시 실행하세요. (PDF를 그대로 두고 올리려면 --allow-stale-pdf)`);
  }

  // 3. the day-to-day check
  out('');
  out('== 2단계: 검사 (npm run check -- --head-only) ==');
  const g = await dayGate(siteDir);
  if (!g.ok) return stop(explainGateFailure(g.text));
  out('검사 통과 (날마다 하는 검사). 올리기 직전에 공개용 폴더에서 전체 검사를 한 번 더 합니다.');

  // 4. what will change
  const checkoutOk = existsSync(publishDir) && !targetProblem(publishDir, { source: siteDir, home });
  if (existsSync(publishDir) && !checkoutOk) return stop(`멈췄습니다: ${targetProblem(publishDir, { source: siteDir, home })} (${publishDir})`);
  const remotes = checkoutOk ? remotesOf(publishDir) : [];
  if (checkoutOk && remotes.includes('origin') && !fetch(publishDir).ok) out('참고: GitHub에서 지금 상태를 받아오지 못했습니다 (인터넷 연결이나 로그인). 아래 비교는 지난번에 받아 온 상태 기준입니다.');
  const published = checkoutOk && remotes.includes('origin') ? remoteRef(publishDir) : null;
  const checkoutHead = checkoutOk ? headOf(publishDir) : null;
  // the remote holds a commit this tool did not push (an edit on github.com, a README added there):
  // origin/main is not the last commit pushed from here (or, with no record of it, not in this checkout's history)
  // (a commit that is in the checkout's history, such as one force-pushed from here by hand, is not foreign)
  const lastPushed = checkoutOk ? readPushed(publishDir) : null;
  const inCheckout = Boolean(published && checkoutHead && isAncestor(publishDir, published, checkoutHead));
  if (published && published !== lastPushed && !inCheckout) return stop(REMOTE_CHANGED);
  // what is on the remote now came from this checkout: remember it
  if (published && published === checkoutHead && published !== lastPushed) writePushed(publishDir, published);
  let baseline = null;
  let against = '아직 공개된 것이 없는 상태';
  if (published) {
    baseline = published;
    against = '지금 공개된 사이트';
  } else if (!remotes.length && checkoutHead) {
    baseline = checkoutHead;
    against = '아직 공개 전, 공개용 폴더에 마지막으로 준비한 상태';
  }
  const oldTree = treeMap(publishDir, baseline);
  const newTree = treeMap(siteDir, worktreeTree(siteDir));
  const newPages = pageHashes(join(siteDir, 'dist'));
  const oldPages = baseline ? loadPages(publishDir, baseline) : new Map();
  const s = summarise({
    oldTree, newTree,
    readOld: (p) => readBlob(publishDir, oldTree.get(p)),
    readNew: (p) => readBlob(siteDir, newTree.get(p)),
    oldPages: oldPages && newPages ? oldPages : null,
    newPages: oldPages && newPages ? newPages : null,
  });
  out('');
  out('== 3단계: 바뀌는 것 ==');
  for (const l of formatSummary(s, { against, pagesWhy: newPages ? 'no-record' : 'no-build' })) out(l);
  const pendingPush = Boolean(published && checkoutHead && checkoutHead !== published);
  if (pendingPush) out('  (지난번에 준비했지만 아직 올리지 못한 내용이 있습니다. 이번에 함께 올립니다.)');
  if (stale.length) for (const x of stale) out(`  주의: ${x.line}`);
  const skipped = r.postErrors ?? [];
  if (skipped.length) out(`  올라가지 않는 글 ${skipped.length}개 (오류, 1단계 메시지 참고): ${skipped.map((e) => e.file).join(', ')}. 고친 뒤 다시 실행하면 올라갑니다.`);
  const notYet = !checkoutOk || !remotes.length;
  if (s.nothing && !pendingPush) {
    return stop(`바뀐 것이 없어 올릴 것이 없습니다.${notYet ? ` 사이트는 아직 공개 전입니다. ${GUIDE}` : ''}`, 0);
  }

  // 5. stop unless --yes
  if (a.dryRun) return stop('시험 실행(--dry-run)이라 여기서 멈춥니다. 커밋하거나 올린 것은 없습니다.', 0);
  if (!a.yes) return stop('여기서 멈춥니다. 위 내용대로 올리려면: npm run publish -- --yes', 0);

  // the checkout and its identity are checked before anything is committed
  const id = validateIdentity(config.publishIdentity, machine);
  if (checkoutOk && !id.ok) return stop(`멈췄습니다: ${id.reason}`);

  // 6. commit the generated files here
  const generated = dirtyPaths(siteDir).filter(isGenerated);
  if (generated.length) {
    // whole folders and files (an already-deleted or already-staged path cannot fail the pathspec);
    // step 1 made sure nothing else is changed, staged or not, so the commit takes exactly these
    git(siteDir, ['add', '-A', '--', ...GENERATED_PATHSPECS.filter((p) => existsSync(join(siteDir, p)) || git(siteDir, ['ls-files', '--', p]).trim())]);
    git(siteDir, ['commit', '-q', '-m', 'content: refresh the generated files for publication (npm run publish)']);
    out('');
    out(`이 저장소에 새로 가져온 파일 ${generated.length}개를 커밋했습니다.`);
  }

  // 7. the publishing checkout
  if (!checkoutOk) return stop(`검사까지 마쳤지만 사이트는 아직 공개 전입니다: 공개용 폴더(${publishDir})가 아직 없습니다. ${GUIDE}`, 0);
  const repoProblem = gitDirProblem(publishDir, siteDir) || sourceHookProblem(siteDir);
  if (repoProblem) return stop(`멈췄습니다: ${repoProblem}`);
  // the checkout's identity, ignore list and hooks, set again on every run (paths may have moved)
  try {
    configureCheckout(publishDir, id);
    cleanHooks(publishDir);
    ensureExclude(publishDir);
    installPrePushHook(publishDir, { ...hookOpts, identity: id });
  } catch (e) {
    return stop(`멈췄습니다: 공개용 폴더를 준비하지 못했습니다: ${e.message}`);
  }
  const made = updateCheckout({ siteDir, publishDir, home, id, message: `Update the site (${today()})` });
  if (made.error) return stop(`멈췄습니다: 공개용 폴더를 준비하지 못했습니다: ${made.error}`);
  out('');
  out('== 4단계: 공개용 폴더 전체 검사 (기록 전체 포함) ==');
  const pg = await safeGate(publishGate, publishDir, siteDir);
  if (!pg.ok || !pg.passed) {
    const said = [explainGateFailure(pg.text, { publishing: true })];
    if (made.commit) {
      undoLastCommit(publishDir, made.hadParent);
      said.push('방금 만든 공개용 커밋은 되돌렸습니다.');
    } else said.push('이번 실행에서는 새 커밋을 만들지 않았습니다.');
    const live = remotesOf(publishDir).includes('origin') ? remoteRef(publishDir) : null;
    if (live && headOf(publishDir) !== live) {
      resetCheckout(publishDir, live);
      said.push('검사를 통과하지 못한 준비 커밋도 지금 공개된 상태(origin/main)로 되돌렸습니다.');
    } else if (!made.commit && headOf(publishDir) && headOf(publishDir) !== live) {
      said.push('공개용 폴더의 마지막 커밋은 검사를 통과하지 못한 채 남아 있습니다. 다음 실행의 전체 검사와 pre-push hook이 이것을 올리지 못하게 막습니다.');
    }
    return stop(said.join(' '));
  }
  savePages(publishDir, headOf(publishDir), pageHashes(join(publishDir, 'dist')));
  const ids = historyIdentities(publishDir);
  const who = `${id.name} <${id.email}>`;
  if (ids.some((x) => x !== who)) return stop('멈췄습니다: 공개용 폴더의 기록에 정해진 공개용 이름·주소가 아닌 커밋이 있습니다. 올리지 않았습니다. 비서에게 알려 주세요.');
  if (git(publishDir, ['rev-list', 'HEAD']).split('\n').filter(Boolean).some((c) => commitHeaderProblems(git(publishDir, ['cat-file', 'commit', c])).length)) return stop('멈췄습니다: 공개용 폴더의 기록에 서명이나 다른 머리글(mergetag 등)이 붙은 커밋이 있습니다. 올리지 않았습니다. 비서에게 알려 주세요.');
  if (!remotesOf(publishDir).includes('origin')) {
    return stop(`전체 검사를 통과했고 공개 준비가 끝났습니다. 하지만 사이트는 아직 공개 전입니다: 공개용 폴더에 GitHub 저장소(origin)가 연결되어 있지 않습니다. ${GUIDE}`, 0);
  }

  // 8. push
  out('');
  out('== 5단계: 올리기 ==');
  const p = await push(publishDir);
  if (!p.ok && p.refused) return stop('올리지 않았습니다: 마지막 안전 검사(공개용 폴더의 pre-push hook)가 막았습니다 (위 메시지). 다시 실행하지 말고 비서에게 화면을 보여 주세요.');
  if (!p.ok && p.rejected) return stop(REMOTE_CHANGED.replace('아무것도 올리지 않았습니다.', 'GitHub가 이번 올리기를 거절했습니다. 아무것도 올라가지 않았습니다.'));
  if (!p.ok) return stop('올리지 못했습니다: 인터넷 연결이나 GitHub 로그인을 확인한 뒤 npm run publish -- --yes 를 다시 실행하세요. 준비한 내용은 남아 있어 이어서 올립니다.');
  try {
    writePushed(publishDir, headOf(publishDir));
    recordPublication(siteDir, publishDir);
  } catch {
    out('참고: 공개 기록을 남기지 못했습니다 (사이트는 올라갔습니다).');
  }
  return stop(`올렸습니다. 사이트 주소: ${siteUrl(siteDir)}\nGitHub가 사이트에 반영하는 데 1~2분 걸립니다.`, 0);
}

/** Export HEAD into the checkout and commit it there: {commit|null, hadParent} or {error}. */
function updateCheckout({ siteDir, publishDir, home, id, message }) {
  let exp;
  try {
    const rev = git(siteDir, ['rev-parse', 'HEAD']).trim();
    const tree = git(siteDir, ['rev-parse', `${rev}^{tree}`]).trim();
    exp = exportTree(siteDir, rev);
    syncTree(exp.dir, publishDir, { source: siteDir, home });
    const hadParent = Boolean(headOf(publishDir));
    const commit = commitCheckout(publishDir, id, message, { source: siteDir, home, sourceDir: siteDir, tree });
    // the published commit's tree is the source commit's tree, and the files on disk are that tree
    const why = (git(publishDir, ['rev-parse', 'HEAD^{tree}']).trim() !== tree && '공개용 커밋의 tree가 원본과 다릅니다.') || worktreeProblem(publishDir, tree);
    if (why) {
      if (commit) undoLastCommit(publishDir, hadParent);
      return { error: why };
    }
    return { commit, hadParent, tree };
  } catch (e) {
    return { error: e.message };
  } finally {
    if (exp) rmSync(exp.dir, { recursive: true, force: true });
  }
}

async function runInit({ siteDir, home, out, stop, config, publishDir, machine, publishGate, hookOpts }) {
  out(`공개용 폴더 만들기: ${publishDir}`);
  const id = validateIdentity(config.publishIdentity, machine);
  if (!id.ok) return stop(`멈췄습니다: ${id.reason}`);
  const dirty = dirtyPaths(siteDir);
  if (dirty.length) return stop(`멈췄습니다: 이 저장소에 커밋하지 않은 변경이 있습니다 (${dirty.slice(0, 5).join(', ')}). 공개용 폴더는 마지막 커밋으로 만듭니다: 먼저 커밋하세요.`);
  const problem = targetProblem(publishDir, { source: siteDir, home, requireMarker: false });
  if (problem) return stop(`멈췄습니다: ${problem}`);
  try {
    initCheckout(publishDir, id, { source: siteDir, home });
  } catch (e) {
    return stop(`멈췄습니다: ${e.message}`);
  }
  const dirProblem = gitDirProblem(publishDir, siteDir);
  if (dirProblem) {
    if (existsSync(join(publishDir, '.git', MARKER))) rmSync(publishDir, { recursive: true, force: true });
    return stop(`멈췄습니다: ${dirProblem}`);
  }
  const removeAll = () => {
    if (!targetProblem(publishDir, { source: siteDir, home }) && existsSync(join(publishDir, '.git', MARKER))) rmSync(publishDir, { recursive: true, force: true });
  };
  installPrePushHook(publishDir, { ...hookOpts, identity: id });
  const refuse = installRefusePushHook(siteDir);
  out(refuse.installed ? '이 저장소(개인 원본)에는 모든 push를 거절하는 pre-push hook을 두었습니다.' : `참고: 이 저장소의 pre-push hook은 그대로 두었습니다 (${refuse.reason}).`);
  const made = updateCheckout({ siteDir, publishDir, home, id, message: `Publish the site (${today()})` });
  if (made.error || !made.commit) {
    removeAll();
    return stop(`멈췄습니다: 첫 커밋을 만들지 못해 공개용 폴더를 지웠습니다: ${made.error ?? '내보낼 파일이 없습니다'}`);
  }
  out('');
  out('== 공개용 폴더 전체 검사 (기록 전체 포함) ==');
  const pg = await safeGate(publishGate, publishDir, siteDir);
  if (!pg.ok || !pg.passed) {
    removeAll();
    return stop(`${explainGateFailure(pg.text, { publishing: true })} 만들던 공개용 폴더는 지웠습니다.`);
  }
  savePages(publishDir, headOf(publishDir), pageHashes(join(publishDir, 'dist')));
  const ids = historyIdentities(publishDir);
  const count = git(publishDir, ['rev-list', '--count', 'HEAD']).trim();
  if (ids.length !== 1 || ids[0] !== `${id.name} <${id.email}>` || count !== '1') {
    removeAll();
    return stop('멈췄습니다: 첫 커밋의 이름·주소가 정해진 것과 달라 공개용 폴더를 지웠습니다.');
  }
  return stop(`공개용 폴더를 만들었습니다: 깨끗한 첫 커밋 1개, 전체 검사 통과 (PASSED FOR PUBLISHING).\n아직 공개 전입니다. 나머지 순서는 PUBLISHING.md의 "First publication"에 있습니다 (비서가 사용자의 지시를 받은 뒤 합니다).`, 0);
}

/**
  publish:recover: the publishing checkout was lost after a publication.
  Clone the public repository (the recorded remote) into publishDir, make it
  the tool's checkout again (marker, identity, ignore list, hooks), refuse a
  history with another identity or extra headers, and run the full check.
  Never pushes, never commits.
*/
async function runRecover({ siteDir, home, out, stop, config, publishDir, machine, publishGate, hookOpts, record }) {
  const id = validateIdentity(config.publishIdentity, machine);
  if (!id.ok) return stop(`멈췄습니다: ${id.reason}`);
  if (!record) return stop('멈췄습니다: 이 저장소에는 공개한 기록이 없습니다. 아직 공개 전이라면 되살릴 것이 없습니다 (처음 공개는 PUBLISHING.md의 "First publication"). 공개한 적이 있다면 비서가 PUBLISHING.md의 "The checkout was lost" 순서대로 되살립니다.');
  if (existsSync(publishDir) && readdirSync(publishDir).length) return stop(`멈췄습니다: 공개용 폴더(${publishDir})가 이미 있습니다. 되살릴 필요가 없거나, 다른 것이 그 자리에 있습니다. 건드리지 않았습니다.`);
  const problem = targetProblem(publishDir, { source: siteDir, home, requireMarker: false });
  if (problem) return stop(`멈췄습니다: ${problem}`);
  out(`공개용 폴더 되살리기: ${record.remote} -> ${publishDir}`);
  mkdirSync(publishDir, { recursive: true });
  // an empty template and no hooks at all while cloning: nothing but git's own files
  const c = spawnSync('git', ['-c', 'core.hooksPath=/dev/null', 'clone', '-q', '--template=', '--branch', BRANCH, '--no-tags', record.remote, publishDir], { stdio: ['ignore', 'inherit', 'pipe'], encoding: 'utf8', env: cleanGitEnv() });
  if (c.status !== 0) {
    rmSync(publishDir, { recursive: true, force: true });
    return stop(`멈췄습니다: GitHub에서 받아 오지 못했습니다 (인터넷 연결이나 로그인을 확인하세요). ${String(c.stderr ?? '').trim().split('\n').pop()}`);
  }
  // anything below that refuses removes the folder this run cloned (it was empty or absent), so a retry starts afresh
  const fail = (msg) => {
    rmSync(publishDir, { recursive: true, force: true });
    return stop(`${msg} 받아 온 폴더는 지웠습니다 (다시 실행할 수 있습니다).`);
  };
  writeFileSync(join(publishDir, '.git', MARKER), JSON.stringify(MARKER_CONTENT, null, 2) + '\n');
  const dirProblem = gitDirProblem(publishDir, siteDir);
  if (dirProblem) return fail(`멈췄습니다: ${dirProblem}`);
  configureCheckout(publishDir, id);
  cleanHooks(publishDir);
  ensureExclude(publishDir);
  installPrePushHook(publishDir, { ...hookOpts, identity: id });
  const who = `${id.name} <${id.email}>`;
  if (historyIdentities(publishDir).some((x) => x !== who)) return fail('멈췄습니다: 받아 온 공개 기록에 정해진 공개용 이름·주소가 아닌 커밋이 있습니다 (GitHub에서 누가 고쳤을 수 있습니다). 비서에게 알려 주세요. 올린 것은 없습니다.');
  if (git(publishDir, ['rev-list', 'HEAD']).split('\n').filter(Boolean).some((x) => commitHeaderProblems(git(publishDir, ['cat-file', 'commit', x])).length)) return fail('멈췄습니다: 받아 온 공개 기록에 서명이나 다른 머리글이 붙은 커밋이 있습니다. 비서에게 알려 주세요. 올린 것은 없습니다.');
  out('');
  out('== 되살린 공개용 폴더 전체 검사 (기록 전체 포함) ==');
  const pg = await safeGate(publishGate, publishDir, siteDir);
  if (!pg.ok || !pg.passed) return fail(`${explainGateFailure(pg.text, { publishing: true })} 비서에게 화면을 보여 주세요.`);
  savePages(publishDir, headOf(publishDir), pageHashes(join(publishDir, 'dist')));
  writePushed(publishDir, headOf(publishDir));
  return stop('되살렸습니다: 공개용 폴더를 GitHub의 공개 기록으로 다시 만들었고 전체 검사를 통과했습니다 (PASSED FOR PUBLISHING). 이제 평소처럼 npm run publish 를 쓰면 됩니다.', 0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runPublish(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((e) => {
      console.error(`publish: 예상하지 못한 문제로 멈췄습니다: ${e.message}`);
      process.exitCode = 1;
    });
}
