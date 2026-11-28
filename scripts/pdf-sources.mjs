#!/usr/bin/env node
/*
  Are the committed PDFs older than their sources? The CV PDF and the
  dissertation PDF are built by hand (the CV PDF needs Microsoft Word), so
  `npm run refresh` only reports when one is stale; it never rebuilds them.

  site.pdf-sources.json (tracked) records, for each PDF, the SHA-256 of the
  PDF and of every source it was built from at build time. Only hashes are
  stored: no paths, no content.

    node scripts/pdf-sources.mjs build cv [--cvsrc PATH]        npm run cv:pdf
    node scripts/pdf-sources.mjs build dissertation [--src PATH]  npm run dissertation:pdf
        run the builder (scripts/build_public_cv.py or build_dissertation_pdf.py);
        when it succeeds, record its sources and output
    node scripts/pdf-sources.mjs record cv|dissertation [--cvsrc PATH | --src PATH]
        record the current sources as the ones the committed PDF was built
        from (only when you know it is up to date)
    node scripts/pdf-sources.mjs status
        print whether each PDF is current

  Tested in pdf-sources.test.mjs.
*/
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { cvPython } from './check-python.mjs';

const SITE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const MANIFEST = 'site.pdf-sources.json';

/**
  What each PDF is built from: [name, where] with where 'site' (this
  repository), 'cv' (the CV source folder) or 'src' (the dissertation source
  PDF). Content inputs only: a change to the builder scripts themselves is a
  developer's change, and whoever makes it rebuilds the PDF.
*/
export const KINDS = {
  cv: {
    label: 'CV PDF',
    output: 'public/cv/Sinmyung-Park-CV.pdf',
    rebuild: 'npm run cv:pdf (Microsoft Word가 필요합니다)',
    builder: 'scripts/build_public_cv.py',
    sources: [
      ['cv_data.py', 'cv'],
      ['build_cv.py', 'cv'],
      ['topdf.applescript', 'cv'],
      ['site.privacy.json', 'site'],
    ],
  },
  dissertation: {
    label: '학위논문 PDF',
    output: 'public/research/dissertation/park-2026-justice-that-does-not-travel.pdf',
    rebuild: 'npm run dissertation:pdf',
    builder: 'scripts/build_dissertation_pdf.py',
    sources: [
      ['source PDF', 'src'],
    ],
  },
};

export const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const hashFile = (p) => (p && existsSync(p) ? sha256(readFileSync(p)) : null);

export function loadManifest(siteDir = SITE) {
  const f = join(siteDir, MANIFEST);
  if (!existsSync(f)) return {};
  return JSON.parse(readFileSync(f, 'utf8'));
}

function localConfig(siteDir) {
  const f = join(siteDir, 'site.local.json');
  try {
    return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : {};
  } catch {
    return {};
  }
}

/**
  The current hashes of a PDF's sources: {sources: {name: sha|null}, output: sha|null, unconfigured: [what]}.
  A source is null when its folder is not configured or the file is missing.
*/
export function currentHashes(kind, { siteDir = SITE, config = localConfig(siteDir), cvsrc, src } = {}) {
  const k = KINDS[kind];
  const cvDir = cvsrc ?? config.cvSource;
  const srcPdf = src ?? config.dissertationPdf;
  const unconfigured = [];
  if (k.sources.some(([, w]) => w === 'cv') && !cvDir) unconfigured.push('cvSource');
  if (k.sources.some(([, w]) => w === 'src') && !srcPdf) unconfigured.push('dissertationPdf');
  const sources = {};
  for (const [name, where] of k.sources) {
    const path = where === 'site' ? join(siteDir, name) : where === 'cv' ? (cvDir ? join(cvDir, name) : null) : srcPdf;
    sources[name] = hashFile(path);
  }
  return { sources, output: hashFile(join(siteDir, k.output)), unconfigured };
}

/**
  Pure: compare what was recorded with what is there now.
  {state, changed, unknown} where state is
    'current'   every source and the PDF as recorded
    'stale'     a source changed since the PDF was built (changed names it)
    'unrecorded' nothing recorded yet
    'unknown'   a source cannot be read now (not configured or missing), and nothing else changed
    'pdf-changed' the PDF differs from the recorded one (rebuilt without recording, or edited)
*/
export function pdfState(recorded, now) {
  if (!recorded || !recorded.sources) return { state: 'unrecorded', changed: [], unknown: [] };
  const changed = [];
  const unknown = [];
  for (const [name, was] of Object.entries(recorded.sources)) {
    const is = now.sources[name];
    if (is == null || was == null) unknown.push(name);
    else if (is !== was) changed.push(name);
  }
  for (const name of Object.keys(now.sources)) if (!(name in recorded.sources)) unknown.push(name);
  if (now.output && recorded.output && now.output !== recorded.output) return { state: 'pdf-changed', changed, unknown };
  if (changed.length) return { state: 'stale', changed, unknown };
  if (unknown.length) return { state: 'unknown', changed, unknown };
  return { state: 'current', changed, unknown };
}

/** One Korean line for a PDF's state. */
export function stateLine(kind, st, now = { unconfigured: [] }) {
  const k = KINDS[kind];
  switch (st.state) {
    case 'current':
      return `${k.label}: 원본과 맞습니다.`;
    case 'stale':
      return `${k.label}: 원본이 바뀌어 PDF가 오래되었습니다 (바뀐 원본: ${st.changed.join(', ')}). 다시 만들려면: ${k.rebuild}`;
    case 'pdf-changed':
      return `${k.label}: PDF 파일이 기록과 다릅니다 (기록 없이 다시 만들었거나 손댔습니다). ${k.rebuild} 로 다시 만들면 기록됩니다.`;
    case 'unrecorded':
      return `${k.label}: 어떤 원본으로 만들었는지 기록이 없습니다. ${k.rebuild} 로 다시 만들면 기록됩니다.`;
    default:
      return now.unconfigured.length
        ? `${k.label}: 원본 위치(${now.unconfigured.join(', ')})가 site.local.json에 없어 확인하지 못했습니다.`
        : `${k.label}: 원본 일부(${st.unknown.join(', ')})를 읽지 못해 확인하지 못했습니다.`;
  }
}

/** {kind: {state, line}} for every PDF. */
export function pdfStatus({ siteDir = SITE, config } = {}) {
  const m = loadManifest(siteDir);
  const out = {};
  for (const kind of Object.keys(KINDS)) {
    const now = currentHashes(kind, { siteDir, config: config ?? localConfig(siteDir) });
    let st = pdfState(m[kind], now);
    if (now.unconfigured.length && st.state !== 'pdf-changed' && st.state !== 'stale') st = { state: 'unknown', changed: [], unknown: now.unconfigured };
    out[kind] = { ...st, line: stateLine(kind, st, now) };
  }
  return out;
}

/** Record the current sources and output of one PDF in the manifest. */
export function record(kind, { siteDir = SITE, cvsrc, src, date = new Date().toISOString().slice(0, 10) } = {}) {
  const now = currentHashes(kind, { siteDir, cvsrc, src });
  if (!now.output) throw new Error(`${KINDS[kind].output} 가 없습니다`);
  const missing = Object.entries(now.sources).filter(([, v]) => v == null).map(([n]) => n);
  if (missing.length) throw new Error(`원본을 읽지 못해 기록하지 않았습니다: ${missing.join(', ')}`);
  const m = loadManifest(siteDir);
  m.about = 'SHA-256 of each committed PDF and of the sources it was built from, recorded by scripts/pdf-sources.mjs when the PDF is built. Hashes only. Read by npm run refresh to say when a PDF is older than its sources.';
  m[kind] = { output: now.output, recorded: date, sources: now.sources };
  const ordered = { about: m.about, ...Object.fromEntries(Object.keys(KINDS).filter((k) => m[k]).map((k) => [k, m[k]])) };
  writeFileSync(join(siteDir, MANIFEST), JSON.stringify(ordered, null, 2) + '\n');
  return ordered[kind];
}

function parse(argv) {
  const [cmd, kind, ...rest] = argv;
  const opts = {};
  for (let i = 0; i < rest.length; i += 1) {
    if (rest[i] === '--cvsrc') opts.cvsrc = rest[++i];
    else if (rest[i] === '--src') opts.src = rest[++i];
    else opts.extra = [...(opts.extra ?? []), rest[i]];
  }
  return { cmd, kind, opts, rest };
}

function main(argv) {
  const { cmd, kind, opts, rest } = parse(argv);
  if (cmd === 'status') {
    for (const s of Object.values(pdfStatus())) console.log(s.line);
    return 0;
  }
  if (!KINDS[kind] || !['build', 'record'].includes(cmd)) {
    console.error('사용법: node scripts/pdf-sources.mjs build|record cv|dissertation [--cvsrc PATH | --src PATH], 또는 status');
    return 1;
  }
  if (cmd === 'build') {
    const py = cvPython();
    if (!py.ok) {
      console.error(`PDF를 만들 수 없습니다: ${py.reason}`);
      return 1;
    }
    const r = spawnSync(py.path, ['-B', join(SITE, KINDS[kind].builder), ...rest], { stdio: 'inherit', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } });
    if (r.status !== 0) {
      console.error(`${KINDS[kind].label}를 만들지 못했습니다 (위 메시지 참고). 기록은 바꾸지 않았습니다.`);
      return r.status || 1;
    }
  }
  try {
    record(kind, opts);
  } catch (e) {
    console.error(`${KINDS[kind].label}: ${e.message}`);
    return 1;
  }
  console.log(`${KINDS[kind].label}: 원본 기록을 ${MANIFEST}에 남겼습니다.`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = main(process.argv.slice(2));
}
