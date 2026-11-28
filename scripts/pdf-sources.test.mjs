// Run with `npm test`. Stale-PDF detection (scripts/pdf-sources.mjs) in temporary folders. Fake values only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { KINDS, currentHashes, pdfState, pdfStatus, record, stateLine } from './pdf-sources.mjs';

function site() {
  const dir = mkdtempSync(join(tmpdir(), 'pdfsrc-'));
  const cv = join(dir, 'cvsrc');
  mkdirSync(join(dir, 'public', 'cv'), { recursive: true });
  mkdirSync(cv);
  writeFileSync(join(dir, KINDS.cv.output), 'fake pdf 1');
  writeFileSync(join(dir, 'site.privacy.json'), '{}');
  for (const f of ['cv_data.py', 'build_cv.py', 'topdf.applescript']) writeFileSync(join(cv, f), `# ${f}\n`);
  writeFileSync(join(dir, 'site.local.json'), JSON.stringify({ cvSource: cv }));
  return { dir, cv };
}

test('pdfState: current, stale, unrecorded, unknown and a changed PDF', () => {
  const rec = { output: 'o1', sources: { a: '1', b: '2' } };
  assert.equal(pdfState(rec, { output: 'o1', sources: { a: '1', b: '2' } }).state, 'current');
  assert.deepEqual(pdfState(rec, { output: 'o1', sources: { a: '1', b: '3' } }), { state: 'stale', changed: ['b'], unknown: [] });
  assert.equal(pdfState(undefined, { output: 'o1', sources: {} }).state, 'unrecorded');
  assert.equal(pdfState(rec, { output: 'o1', sources: { a: '1', b: null } }).state, 'unknown');
  assert.equal(pdfState(rec, { output: 'o2', sources: { a: '1', b: '2' } }).state, 'pdf-changed');
});

test('record then edit the CV source: the CV PDF is reported stale with the rebuild command', () => {
  const { dir, cv } = site();
  record('cv', { siteDir: dir, date: '2026-01-01' });
  assert.equal(pdfStatus({ siteDir: dir }).cv.state, 'current');
  writeFileSync(join(cv, 'cv_data.py'), '# changed\n');
  const s = pdfStatus({ siteDir: dir }).cv;
  assert.equal(s.state, 'stale');
  assert.deepEqual(s.changed, ['cv_data.py']);
  assert.match(s.line, /npm run cv:pdf/);
  assert.match(s.line, /Word/);
});

test('a PDF rebuilt without recording, and a missing source folder, are reported, not hidden', () => {
  const { dir } = site();
  record('cv', { siteDir: dir });
  writeFileSync(join(dir, KINDS.cv.output), 'fake pdf 2');
  assert.equal(pdfStatus({ siteDir: dir }).cv.state, 'pdf-changed');
  const none = pdfStatus({ siteDir: dir, config: {} });
  assert.equal(none.cv.state, 'pdf-changed');
  assert.equal(none.dissertation.state, 'unknown');
  assert.match(none.dissertation.line, /dissertationPdf/);
});

test('record refuses when a source cannot be read', () => {
  const { dir } = site();
  assert.throws(() => record('cv', { siteDir: dir, cvsrc: join(dir, 'nowhere') }), /원본을 읽지 못해/);
  assert.equal(currentHashes('cv', { siteDir: dir, config: {} }).unconfigured[0], 'cvSource');
  assert.match(stateLine('cv', { state: 'unrecorded', changed: [], unknown: [] }), /기록이 없습니다/);
});
