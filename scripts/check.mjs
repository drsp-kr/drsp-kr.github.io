#!/usr/bin/env node
/*
  The pre-publish gate. Nothing is published unless the publishing check passes.

  Modes (the last line printed says which one ran and what it proves):
    npm run check                    PUBLISHING CHECK: build, then the built
                                     site, the working tree and index, hygiene,
                                     ALL history of every ref (each branch, tag
                                     and other ref, what push --all, --tags or
                                     --mirror could send, and HEAD), and the
                                     accessibility pass. Only this can print
                                     "PASSED FOR PUBLISHING". It also says
                                     whether the pre-push hook is installed.
    npm run check -- --head-only     the same without the history: for day-to-
                                     day work, never a publishing pass.
    npm run check:repo               working tree, index and hygiene only (fast).
    npm run check:repo -- --range A..B   the commits of a range only (the
                                     pre-push hook passes the pushed range).
    npm run check:repo -- --ref R    everything reachable from R (one clean
                                     root commit before publishing).
    npm run check:a11y               the axe and keyboard pass only.

    node scripts/check.mjs [--repo | --a11y] [--head-only] [--range A..B | --ref R]
        [--no-private-source] [--config FILE] [--terms FILE] [--dir DIR] [--dist DIR]

  Exit status: 0 passed, 1 errors found, 2 passed the pattern checks only
  (--no-private-source: NOT VERIFIED FOR PUBLISHING).

  Checks (rules in check-rules.mjs, check-dist.mjs, check-repo.mjs, check-a11y.mjs):
    Built site      every file of dist/: private data, page structure, links,
                    requests to other origins, weight, script handlers,
                    JSON-LD, sitemap, canonical URLs, robots.txt, citation
                    metadata, approved documents, em dashes
    Repository      every tracked and addable file, and the index: private data
    History         every blob, path, commit message and identity in range
    Hygiene         site.local.json and site.private-terms.json ignored, posts
                    only from draft: false, no .docx, mockups/ and .superpowers/
                    untracked, the committed CV PDF passes check_public_cv.py
    Accessibility   axe-core (WCAG 2.1 A/AA) in each theme the built CSS has
    and Keyboard    (light and dark, or the one palette) at 1280 and 375px, with
                    motion and with reduced motion; Tab through every page in
                    each theme; text contrast of home and /cv/ under print media
                    when the site has print styles

  The private values (contact details from the CV source named by cvSource
  in the git-ignored site.local.json, and the git-ignored local list
  site.private-terms.json) are read at run time through
  scripts/privacy_source.py and never stored. When either is missing the
  check fails, unless --no-private-source is given. Every excerpt is masked.
*/
import { existsSync, readFileSync } from 'node:fs';
import { homedir, hostname, userInfo } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BARE, makeContext, sanitize, RULES } from './check-rules.mjs';
import { checkDist, loadApproved, loadCv, ORIGIN } from './check-dist.mjs';
import { checkHistory, checkHygiene, checkRepo, GIT_ENV, prePushHookState, refsOf } from './check-repo.mjs';
import { spawnSync } from 'node:child_process';
import { flagPatterns, privateSource, privateTerms, SITE } from './check-python.mjs';

const GENERIC_DIRS = new Set(['documents', 'desktop', 'downloads', 'library', 'build', 'posts', 'attachments', 'images', 'src', 'cv', 'vault', 'notes', 'files', 'attach']);

/** The vault's folder names worth looking for, from the local config's folders under the home directory. */
export function vaultNames(config, home = homedir()) {
  const paths = [config.postsDir, config.attachDir, config.cvSource]
    .filter((p) => typeof p === 'string' && p.startsWith(home + sep))
    .map((p) => p.slice(home.length + 1).split(sep).filter(Boolean));
  if (!paths.length) return [];
  let common = 0;
  while (paths.every((p) => p.length > common && p[common] === paths[0][common])) common += 1;
  const from = paths.length > 1 && common > 0 ? common - 1 : 1;
  const names = new Set();
  for (const p of paths) {
    for (const name of p.slice(from)) {
      if (GENERIC_DIRS.has(name.toLowerCase())) continue;
      if (/\s/.test(name.trim()) || [...name].length >= 5) names.add(name);
    }
  }
  return [...names];
}

/** A mistake in the command line: its message is the gate's own words. */
class UsageError extends Error {}

function parseArgs(argv) {
  const a = { mode: 'all', headOnly: false, revs: null, noPrivate: false, config: null, terms: null, dir: SITE, dist: null };
  for (let i = 0; i < argv.length; i += 1) {
    const v = argv[i];
    if (v === '--repo') a.mode = 'repo';
    else if (v === '--a11y') a.mode = 'a11y';
    else if (v === '--head-only') a.headOnly = true;
    else if (v === '--range') a.revs = { kind: 'range', spec: argv[++i] };
    else if (v === '--ref') a.revs = { kind: 'ref', spec: argv[++i] };
    else if (v === '--no-private-source') a.noPrivate = true;
    else if (v === '--config') a.config = argv[++i];
    else if (v === '--terms') a.terms = argv[++i];
    else if (v === '--dir') a.dir = resolve(argv[++i]);
    else if (v === '--dist') a.dist = resolve(argv[++i]);
    else throw new UsageError('an unknown option (see the top of scripts/check.mjs)');
  }
  if (a.revs && !a.revs.spec) throw new UsageError('--range and --ref need a value');
  if (a.revs && a.mode !== 'repo') a.mode = 'repo';
  a.config ??= join(a.dir, 'site.local.json');
  a.dist ??= join(a.dir, 'dist');
  return a;
}

/** The site URL from astro.config.mjs (site: '...'), or the default. */
function siteOrigin(dir) {
  const file = join(dir, 'astro.config.mjs');
  const m = existsSync(file) ? readFileSync(file, 'utf8').match(/\bsite:\s*['"]([^'"]+)['"]/) : null;
  return m ? m[1] : ORIGIN;
}

const pad = (s, n) => String(s).padEnd(n);

/** The last line: which check ran and what it proves. */
function resultLine(r, errors, warnings) {
  const counts = `${errors} error(s), ${warnings} warning(s)`;
  if (errors) return `RESULT: FAILED, ${counts}. Do not publish.`;
  if (r.noPrivate) return `RESULT: PATTERN CHECKS ONLY: NOT VERIFIED FOR PUBLISHING (private values not looked for; ${counts}).`;
  if (r.mode === 'all' && !r.headOnly) return `RESULT: PASSED FOR PUBLISHING (built site, working tree, index, all history, accessibility; ${counts}).`;
  if (r.mode === 'all') return `RESULT: DAY-TO-DAY PASS ONLY: history NOT checked, not a publishing check (${counts}).`;
  if (r.mode === 'repo' && r.revs) return `RESULT: ${r.revs.kind === 'range' ? 'RANGE' : 'REF'} ${r.revs.spec} PASSED (${r.historyCommits} commit(s); built site and working tree not checked; ${counts}).`;
  if (r.mode === 'repo') return `RESULT: WORKING TREE PASSED: history NOT checked, not a publishing check (${counts}).`;
  return `RESULT: ACCESSIBILITY PASSED: privacy not checked, not a publishing check (${counts}).`;
}

export function formatReport(r, c) {
  const out = [];
  const line = (s = '') => out.push(sanitize(s, c));
  const name = r.mode === 'all' ? (r.headOnly ? 'npm run check -- --head-only (day-to-day)' : 'npm run check (publishing)') : r.mode === 'repo' ? (r.revs ? `npm run check:repo -- --${r.revs.kind} ${r.revs.spec}` : 'npm run check:repo') : 'npm run check:a11y';
  line(`Pre-publish check: ${name}`);
  if (r.privateOk) line('Private values: read from the CV source and the local private-terms list (used for matching, never printed)');
  else if (r.noPrivate) {
    line('WARNING: --no-private-source: the private contact details and the local private-terms list were NOT read,');
    line('WARNING: so they were NOT looked for. Pattern checks only: this is not enough for publishing.');
  } else line(`PRIVATE VALUES NOT AVAILABLE: ${r.privateReason}`);
  if (r.historyNote) line(r.historyNote);
  line('');
  line(`  ${pad('Area', 15)}${pad('Checked', 48)}${pad('Errors', 8)}Warnings`);
  for (const s of r.sections) line(`  ${pad(s.area, 15)}${pad(s.checked, 48)}${pad(s.errors.length, 8)}${s.warnings.length}`);
  const errors = r.sections.flatMap((s) => s.errors);
  const warnings = r.sections.flatMap((s) => s.warnings);
  if (r.notes.length) {
    line('');
    for (const n of r.notes) line(`  ${n}`);
  }
  const item = (e, i) => {
    line('');
    line(`  ${i + 1}. [${e.area}] ${e.file}${e.where ? `, ${e.where}` : ''}`);
    line(`     rule: ${e.rule}${e.label ? ` (${e.label})` : ''}`);
    if (e.excerpt) line(`     ${e.excerpt}`);
  };
  if (errors.length) {
    line('');
    line(`Errors (${errors.length})`);
    errors.forEach(item);
  }
  if (warnings.length) {
    line('');
    line(`Warnings (${warnings.length})`);
    warnings.forEach(item);
  }
  line('');
  line(resultLine(r, errors.length, warnings.length));
  return out.join('\n');
}

export async function runCheck(argv, { write = (s) => process.stdout.write(s) } = {}) {
  const a = parseArgs(argv);
  const notes = [];
  const sections = [];
  const setup = { area: 'Setup', checked: '', errors: [], warnings: [] };
  const setupErr = (rule, label) => setup.errors.push({ area: 'Setup', file: '(setup)', rule, label });

  let flags = null;
  try {
    flags = JSON.parse(readFileSync(join(a.dir, 'site.privacy.json'), 'utf8'));
    const bad = ['showNationality', 'showMilitary', 'showAiTools'].find((k) => typeof flags?.[k] !== 'boolean');
    if (bad) {
      setupErr('privacy-flags', `site.privacy.json: ${bad} must be true or false`);
      flags = null;
    }
  } catch {
    // a parse error quotes the file: fixed words only
    setupErr('privacy-flags', 'site.privacy.json is missing or does not parse (its content is not shown)');
  }
  flags ??= { showNationality: false, showMilitary: false, showAiTools: false };
  let flagRules = [];
  try {
    flagRules = flagPatterns();
  } catch (e) {
    setupErr('flag-rules', sanitize(e.message, BARE));
  }
  let config = {};
  try {
    config = existsSync(a.config) ? JSON.parse(readFileSync(a.config, 'utf8')) : {};
  } catch {
    setupErr('local-config', 'the local config (site.local.json) does not parse');
  }
  let priv = null;
  let terms = null;
  const reasons = [];
  if (!a.noPrivate) {
    const p = privateSource({ config: a.config });
    if (p.ok) priv = p.value;
    else reasons.push(p.reason);
    const t = privateTerms({ file: a.terms ?? join(a.dir, 'site.private-terms.json') });
    if (t.ok) terms = t.value;
    else reasons.push(t.reason);
    if (reasons.length) setupErr('private-source', 'the private values are not available (see the top of this report)');
  } else {
    setup.warnings.push({ area: 'Setup', file: '(setup)', rule: 'no-private-source', label: 'run with --no-private-source: the private contact details and private terms were not looked for' });
  }
  const privateReason = reasons.length
    ? `${reasons.map((r) => sanitize(r, BARE)).join('; ')}. The strongest checks cannot run, so the check fails. Fix site.local.json (cvSource) and site.private-terms.json (see the .example files), or run with --no-private-source for the pattern checks only (never enough for publishing).`
    : '';
  let owner = '';
  try {
    owner = String(JSON.parse(readFileSync(join(a.dir, 'src', 'data', 'cv.json'), 'utf8')).name ?? '');
  } catch {
    owner = ''; // no cv.json: the owner's name is not looked for in third-person bio forms
  }
  let c;
  try {
    c = makeContext({ priv, terms, flags, flagRules, account: userInfo().username, host: hostname(), vaultNames: vaultNames(config), owner, siteHost: new URL(siteOrigin(a.dir)).hostname });
  } catch (e) {
    setupErr('private-terms', sanitize(e.message, BARE));
    c = makeContext({ priv, flags, flagRules, account: userInfo().username, host: hostname(), vaultNames: vaultNames(config), owner, siteHost: new URL(siteOrigin(a.dir)).hostname });
  }
  const cv = loadCv(a.dir);
  if (cv.error) setupErr('cv-json', cv.error);
  const approvedList = loadApproved(a.dir);
  for (const e of approvedList.errors) setupErr('approved-documents', e);
  const approved = approvedList.list;
  notes.push('Vault folder names shorter than 5 characters and generic names (CV, build, posts) are not looked for: they are too common as words.');

  const posts = (process.env.POSTS_DIR || config.postsDir) && (process.env.ATTACH_DIR || config.attachDir)
    ? { postsDir: process.env.POSTS_DIR || config.postsDir, attachDir: process.env.ATTACH_DIR || config.attachDir }
    : null;
  let historyCommits = 0;
  let historyNote = '';

  if (a.mode === 'all') {
    if (!existsSync(a.dist)) {
      sections.push({ area: 'Built site', checked: 'no dist/', errors: [{ area: 'Built site', file: 'dist/', rule: 'no-dist', label: 'dist/ not found: run npm run build first' }], warnings: [] });
    } else {
      const d = await checkDist(a.dist, c, { cv, approved, origin: siteOrigin(a.dir) });
      sections.push({ area: 'Built site', checked: `${d.files} files, ${d.pages} pages`, errors: d.errors, warnings: d.warnings });
      const heaviest = Object.entries(d.weights).sort((x, y) => y[1].total - x[1].total)[0];
      if (heaviest) notes.push(`Heaviest page: ${heaviest[0]} ${(heaviest[1].total / 1024).toFixed(1)}KB of HTML + CSS + JS (limit 200KB); most JavaScript: ${(Math.max(...Object.values(d.weights).map((w) => w.js)) / 1024).toFixed(1)}KB (limit 10KB).`);
    }
  }
  if (a.mode === 'all' || (a.mode === 'repo' && !a.revs)) {
    const r = checkRepo(a.dir, c, { approved, cv });
    sections.push({ area: 'Repository', checked: `${r.files} files, ${r.staged} staged change(s)`, errors: r.errors, warnings: r.warnings });
    if (r.pragma.length) {
      const byFile = new Map();
      for (const u of r.pragma) {
        const i = u.lastIndexOf(':');
        byFile.set(u.slice(0, i), [...(byFile.get(u.slice(0, i)) ?? []), u.slice(i + 1)]);
      }
      notes.push(`The allow pragma (test and fixture files only) allowed ${r.pragma.length} generic pattern match(es):`);
      for (const [f, lines] of byFile) notes.push(`  ${f}: line(s) ${lines.join(', ')}`);
    }
    const h = await checkHygiene(a.dir, c, { posts, config: existsSync(a.config) ? a.config : undefined });
    sections.push({ area: 'Hygiene', checked: `${h.checks.length} checks`, errors: h.errors, warnings: h.warnings });
  }
  let refs = null;
  if (a.mode === 'all' && !a.headOnly) {
    try {
      refs = refsOf(a.dir);
    } catch {
      refs = [];
    }
    const hook = (() => {
      try {
        return prePushHookState(a.dir).state;
      } catch {
        return 'none';
      }
    })();
    // a publishing checkout (the tool's marker) is the repository that is pushed: its hook must be there
    const marker = (() => {
      try {
        const common = spawnSync('git', ['-C', a.dir, 'rev-parse', '--git-common-dir'], { encoding: 'utf8', env: GIT_ENV }).stdout.trim();
        return existsSync(join(common.startsWith('/') ? common : join(a.dir, common), 'drsp-publish-checkout.json'));
      } catch {
        return false;
      }
    })();
    if (marker && hook !== 'gate') setup.warnings.push({ area: 'Setup', file: '(pre-push hook)', rule: 'pre-push-hook', label: 'a publishing checkout without the gate\'s pre-push hook: a push from it would not be checked (npm run publish sets it again)' });
    notes.push({
      gate: 'Pre-push hook: installed, runs this check on every push (the pushed range and tags).',
      refuse: 'Pre-push hook: installed, refuses every push from this repository.',
      other: 'Pre-push hook: one is installed, but it is not the gate\'s (scripts/install-hooks.sh): pushes are not checked by it.',
      none: marker
        ? 'Pre-push hook: none in this publishing checkout: a push from it is not checked (npm run publish installs the gate\'s hook again).'
        : 'Pre-push hook: none in this repository: a push is not refused (npm run publish:init, or any npm run publish -- --yes, installs the hook that refuses every push from the private source).',
    }[hook]);
  }
  const headOk = spawnSync('git', ['-C', a.dir, 'rev-parse', '--verify', '-q', 'HEAD'], { env: GIT_ENV }).status === 0;
  const historyRevs = a.revs ? [a.revs.spec] : refs ? ['--all', ...(headOk ? ['HEAD'] : [])] : null;
  if (historyRevs) {
    let h;
    try {
      h = checkHistory(a.dir, c, { revs: historyRevs, approved, cv });
    } catch (e) {
      h = { errors: [{ area: 'History', file: '(git)', rule: 'history', label: `the history could not be read: ${sanitize(String(e.message).split('\n')[0], c)}` }], commits: 0, blobs: 0 };
    }
    historyCommits = h.commits;
    sections.push({ area: 'History', checked: `${h.commits} commits, ${h.blobs} file versions${refs ? `, ${refs.length} refs` : ''}`, errors: h.errors, warnings: [] });
    if (h.errors.length) historyNote = 'HISTORY CONTAINS PRIVATE VALUES: earlier commits hold what the working tree no longer does. Publish only from one clean root commit (a new history with a neutral author identity), never this history.';
  } else if (a.mode !== 'a11y') {
    historyNote = 'HISTORY NOT CHECKED: this is not a publishing check (run npm run check without --head-only).';
  }
  if (a.mode === 'all' || a.mode === 'a11y') {
    if (!existsSync(a.dist)) {
      sections.push({ area: 'Accessibility', checked: 'no dist/', errors: [{ area: 'Accessibility', file: 'dist/', rule: 'no-dist', label: 'dist/ not found: run npm run build first' }], warnings: [] });
    } else {
      const { checkA11y } = await import('./check-a11y.mjs');
      const x = await checkA11y(a.dist);
      const isKeys = (e) => e.area === 'Keyboard';
      sections.push({ area: 'Accessibility', checked: `${x.runs} axe runs, ${x.printRuns ?? 0} print, ${x.layoutRuns ?? 0} layout, ${x.pixelChecked ?? 0} from pixels`, errors: x.errors.filter((e) => !isKeys(e)), warnings: x.warnings.filter((e) => !isKeys(e)) });
      notes.push(x.themes?.length === 1 && x.themes[0] === 'site' ? 'Themes: one palette (no theme selectors in the built CSS), so one run per page and width.' : `Themes: ${(x.themes ?? []).join(' and ')} (theme selectors in the built CSS).`);
      sections.push({ area: 'Keyboard', checked: `${x.keyboardRuns} runs, ${x.focusables ?? 0} focusable elements`, errors: x.errors.filter(isKeys), warnings: x.warnings.filter(isKeys) });
      const fonts = Object.entries(x.fonts).sort((p, q) => q[1] - p[1])[0];
      if (fonts) notes.push(`Most font data fetched by one page: ${fonts[0]} ${(fonts[1] / 1024).toFixed(1)}KB (limit 220KB).`);
      if (x.chromiumNote) notes.push(x.chromiumNote);
      notes.push(x.exceptions.length ? `axe exceptions applied: ${x.exceptions.length} (see EXCEPTIONS in scripts/check-a11y.mjs).` : 'axe exceptions: none (no rule turned off).');
    }
  }
  if (setup.errors.length || setup.warnings.length) sections.unshift({ ...setup, checked: 'private values, privacy flags, lists' });
  const report = { mode: a.mode, headOnly: a.headOnly, revs: a.revs, historyCommits, historyNote, privateOk: Boolean(priv && terms), noPrivate: a.noPrivate, privateReason, sections, notes };
  write(formatReport(report, c) + '\n');
  if (sections.some((s) => s.errors.length)) return 1;
  return a.noPrivate ? 2 : 0;
}

export { RULES };

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runCheck(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((e) => {
      // the message may quote a file or a path holding a private value, and the full masking
      // context may not exist yet: fixed words and the error's kind only
      const kind = /^[A-Za-z]{1,40}$/.test(String(e?.name)) ? e.name : 'Error';
      const usage = e instanceof UsageError;
      console.error(usage ? `check: ${e.message}` : `check: the check stopped on an unexpected error (${kind}); its message is not shown, as it may quote a file.`);
      console.log('RESULT: FAILED, the check did not complete. Do not publish.');
      process.exitCode = 1;
    });
}
