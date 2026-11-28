/*
  The Python side of the pre-publish check: the interpreter, and the
  read-only bridge scripts/privacy_source.py (flag patterns from
  scripts/cv_privacy.py, private values from the CV source, PDF text).

  The CV interpreter (a Python with pymupdf and python-docx) is $CV_PYTHON,
  else "cvPython" in the git-ignored site.local.json; there is no default
  path. The flag patterns need only the standard library, so they fall back
  to python3 when it is not set.
*/
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const SITE = resolve(HERE, '..');
const BRIDGE = join(HERE, 'privacy_source.py');
const ENV = { ...process.env, PYTHONDONTWRITEBYTECODE: '1' };
/** How long one bridge call may take before it is killed (a private module that hangs must not hang the gate or the pre-push hook). */
export const BRIDGE_TIMEOUT = 120 * 1000;

/** The git-ignored local settings ($SITE_LOCAL_CONFIG, else site.local.json here), or {}. */
export function localSettings(env = process.env) {
  const file = env.SITE_LOCAL_CONFIG || join(SITE, 'site.local.json');
  try {
    return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  } catch {
    return {};
  }
}

/** {ok, path, reason}: the CV tools' Python interpreter ($CV_PYTHON, else cvPython in site.local.json). */
export function cvPython(env = process.env, config = localSettings(env)) {
  const set = env.CV_PYTHON || (typeof config?.cvPython === 'string' ? config.cvPython.trim() : '');
  const how = 'a Python with pymupdf and python-docx, for example a venv: python3 -m venv <folder> && <folder>/bin/pip install pymupdf python-docx';
  if (!set) return { ok: false, path: null, reason: `the CV Python interpreter is not set: put "cvPython" (its path) in site.local.json or set CV_PYTHON (${how})` };
  const path = set.replace(/^~(?=$|\/)/, homedir());
  if (existsSync(path)) return { ok: true, path };
  return { ok: false, path, reason: `the CV Python interpreter set in ${env.CV_PYTHON ? '$CV_PYTHON' : 'site.local.json (cvPython)'} was not found (${how})` };
}

function anyPython() {
  const cv = cvPython();
  return cv.ok ? cv.path : 'python3';
}

/**
  Run one subcommand of the bridge. The reason of a failure is the last line
  of its stderr only when that line matches `shown` (a whitelist of the
  bridge's own fixed messages); otherwise a fixed text. The private and terms
  subcommands read private data, so nothing else they print is ever shown.
*/
function bridge(python, args, shown = /^privacy_source: [a-z]+ failed: [A-Za-z]+$/, timeoutMs = BRIDGE_TIMEOUT) {
  const r = spawnSync(python, ['-B', BRIDGE, ...args], { encoding: 'utf8', env: ENV, maxBuffer: 64 * 1024 * 1024, timeout: timeoutMs, killSignal: 'SIGKILL' });
  if (r.error?.code === 'ETIMEDOUT' || (r.signal === 'SIGKILL' && r.status === null)) return { ok: false, status: -2, reason: `timed out after ${Math.round(timeoutMs / 1000)}s and was stopped` };
  if (r.error) return { ok: false, status: -1, reason: `${python} could not run (${r.error.code ?? 'error'})` };
  if (r.status !== 0) {
    const last = String(r.stderr ?? '').trim().split('\n').pop().trim();
    return { ok: false, status: r.status, reason: shown && shown.test(last) ? last : `exit ${r.status}, output not shown` };
  }
  try {
    return { ok: true, value: JSON.parse(r.stdout) };
  } catch {
    return { ok: false, status: 1, reason: 'the bridge printed something that is not JSON (output not shown: it may hold private values)' };
  }
}

/** The flag-gated rules of scripts/cv_privacy.py: [{flag, label, pattern}]. Throws when Python cannot run. */
export function flagPatterns() {
  const r = bridge(anyPython(), ['patterns']);
  if (!r.ok) throw new Error(`could not read the flag rules from scripts/cv_privacy.py: ${r.reason}`);
  return r.value.flagRules;
}

/**
  The private values from the CV source named by cvSource in the local
  config (or cvsrc): {ok, value: {contactLine, location, town, phone,
  nationality}} or {ok: false, reason}. The CV source folder is only read.
*/
export function privateSource({ config, cvsrc, timeoutMs = BRIDGE_TIMEOUT } = {}) {
  const args = ['private'];
  if (config) args.push('--config', config);
  if (cvsrc) args.push('--cvsrc', cvsrc);
  const r = bridge(anyPython(), args, null, timeoutMs);
  const v = r.ok ? r.value : null;
  const shaped = v && ['contactLine', 'location', 'town', 'phone'].every((k) => typeof v[k] === 'string' && v[k].trim()) && (v.nationality === null || typeof v.nationality === 'string');
  if (r.ok && shaped) return r;
  if (r.ok) return { ok: false, reason: 'the CV source could not be read (the bridge did not return the expected values; its output is never shown)' };
  if (r.status === 2) return { ok: false, reason: 'no CV source: cvSource in site.local.json is missing, or the folder has no cv_data.py' };
  if (r.status === -2) return { ok: false, reason: `the CV source could not be read (the private module ${r.reason}; its output is never shown)` };
  return { ok: false, reason: `the CV source could not be read (the private module failed, exit ${r.status}; its output is never shown)` };
}

/** The bridge's own messages about the terms list: numbers and fixed words only. */
const TERMS_MESSAGES = /^privacy_source: (?:site\.private-terms\.json: (?:no categories|no entries in any category|category \d+ is not a list|entry \d+ of category \d+ has an unknown shape)|terms failed: (?:JSONDecodeError|UnicodeDecodeError|OSError|PermissionError|IsADirectoryError|ValueError))$/;

/**
  The git-ignored local list of private terms ({categories}), through
  privacy_source.py: {ok, value} or {ok: false, reason}.
*/
export function privateTerms({ file } = {}) {
  const r = bridge(anyPython(), file ? ['terms', '--file', file] : ['terms'], TERMS_MESSAGES);
  if (r.ok) return r;
  if (r.status === 2) return { ok: false, reason: 'no local private-terms list: site.private-terms.json is missing (copy site.private-terms.example.json and fill it in)' };
  return { ok: false, reason: `the local private-terms list could not be read (${r.reason})` };
}

/** {ok, value: {text, metadata, xmp}} or {ok: false, reason}: a PDF's text, read with pymupdf. */
export function pdfText(file) {
  const py = cvPython();
  if (!py.ok) return { ok: false, reason: py.reason };
  return bridge(py.path, ['pdf', file]);
}

const CANDIDATES = [
  ['chrome-mac-arm64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'],
  ['chrome-mac-x64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'],
  ['chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'],
  ['chrome-linux64', 'chrome'],
  ['chrome-linux', 'chrome'],
  ['chrome-win64', 'chrome.exe'],
  ['chrome-win', 'chrome.exe'],
];

/** The Chromium revision the installed playwright-core expects, or null. */
export function pinnedRevision() {
  try {
    const file = join(SITE, 'node_modules', 'playwright-core', 'browsers.json');
    return JSON.parse(readFileSync(file, 'utf8')).browsers.find((b) => b.name === 'chromium')?.revision ?? null;
  } catch {
    return null;
  }
}

/**
  {path, note}: a Chromium from the Playwright cache. The revision the pinned
  playwright-core expects comes first; otherwise the newest cached one, with
  a note saying so. path is null when there is none.
*/
export function findChromiumInfo(env = process.env, pinned = pinnedRevision()) {
  if (env.CHROMIUM_PATH) return { path: existsSync(env.CHROMIUM_PATH) ? env.CHROMIUM_PATH : null, note: '' };
  const roots = [env.PLAYWRIGHT_BROWSERS_PATH, join(homedir(), 'Library', 'Caches', 'ms-playwright'), join(homedir(), '.cache', 'ms-playwright')].filter(Boolean);
  const found = [];
  for (const root of roots) {
    if (!existsSync(root)) continue;
    for (const n of readdirSync(root)) {
      const m = n.match(/^chromium-(\d+)$/);
      if (!m) continue;
      for (const parts of CANDIDATES) {
        const p = join(root, n, ...parts);
        if (existsSync(p)) {
          found.push({ rev: m[1], path: p });
          break;
        }
      }
    }
  }
  if (!found.length) return { path: null, note: '' };
  const exact = found.find((f) => f.rev === String(pinned));
  if (exact) return { path: exact.path, note: '' };
  const newest = found.sort((a, b) => Number(b.rev) - Number(a.rev))[0];
  return {
    path: newest.path,
    note: `Chromium: revision ${pinned ?? '(unknown)'} expected by playwright-core is not cached; using revision ${newest.rev} (install the expected one with: npx playwright-core install chromium).`,
  };
}

/** Absolute path of a Chromium from the Playwright cache, or null (see findChromiumInfo). */
export function findChromium(env = process.env, pinned) {
  return findChromiumInfo(env, pinned ?? pinnedRevision()).path;
}
