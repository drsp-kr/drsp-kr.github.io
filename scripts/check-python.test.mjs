// Run with `npm test`. The Node side of the bridge to the private source (scripts/check-python.mjs):
// whatever a failing private module prints, the reason the checker shows is a fixed text.
// Fake values only, written to a temporary CV folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cvPython, privateSource, privateTerms } from './check-python.mjs';
import { FAKE, FAKE_CV_DATA } from './check-fixtures.mjs';

function cvFolder(extra) {
  const dir = mkdtempSync(join(tmpdir(), 'check-py-'));
  writeFileSync(join(dir, 'cv_data.py'), `${FAKE_CV_DATA}${extra}\n`);
  return dir;
}

test('a private module that writes values to stderr and exits shows a fixed reason only', () => {
  for (const body of [
    `import sys\nsys.stderr.write(${JSON.stringify(`${FAKE.town} ${FAKE.phone}\n`)})\nsys.exit(${JSON.stringify(FAKE.town)})`,
    `import os\nos.write(2, ${JSON.stringify(`${FAKE.town}\n`)}.encode())\nos._exit(1)`,
    `import os\nos.write(2, ${JSON.stringify(`${FAKE.town}\n`)}.encode())\nos._exit(2)`,
    `raise KeyboardInterrupt(${JSON.stringify(FAKE.town)})`,
    `class ${FAKE.town}(Exception): pass\nraise ${FAKE.town}()`,
    `import os\nos.write(1, b'{"town": "x"}')\nos._exit(0)`,
  ]) {
    const r = privateSource({ cvsrc: cvFolder(body) });
    assert.equal(r.ok, false, body);
    assert.ok(!r.reason.includes(FAKE.town) && !r.reason.includes('0142'), r.reason);
    assert.match(r.reason, /^(?:the CV source could not be read \(|no CV source)/, r.reason);
  }
});

test('a terms list that fails shows only a whitelisted message with numbers', () => {
  const dir = mkdtempSync(join(tmpdir(), 'check-terms-'));
  const file = join(dir, 't.json');
  writeFileSync(file, JSON.stringify({ categories: { secretname: [{ pattern: 'Zorblex', scope: 'nowhere' }] } }));
  const r = privateTerms({ file });
  assert.equal(r.ok, false);
  assert.match(r.reason, /entry 1 of category 1 has an unknown shape/);
  assert.ok(!r.reason.includes('secretname'));
  writeFileSync(file, '{"categories": {"a": [{"pattern": "Zorblex"');
  const bad = privateTerms({ file });
  assert.equal(bad.ok, false);
  assert.ok(!bad.reason.includes('Zorblex'), bad.reason);
});

test('a private module that hangs is stopped with a fixed "timed out" reason', () => {
  const started = Date.now();
  const r = privateSource({ cvsrc: cvFolder(`import time\ntime.sleep(60)  # ${FAKE.town}`), timeoutMs: 1500 });
  assert.equal(r.ok, false);
  assert.match(r.reason, /timed out/);
  assert.ok(!r.reason.includes(FAKE.town));
  assert.ok(Date.now() - started < 15000, 'it did not wait for the module');
});

test('the CV Python comes from CV_PYTHON, else cvPython in site.local.json; there is no default path', () => {
  const dir = mkdtempSync(join(tmpdir(), 'check-cvpy-'));
  const py = join(dir, 'python');
  writeFileSync(py, '');
  assert.deepEqual(cvPython({ CV_PYTHON: py }, {}), { ok: true, path: py });
  assert.deepEqual(cvPython({}, { cvPython: py }), { ok: true, path: py });
  assert.equal(cvPython({ CV_PYTHON: py }, { cvPython: join(dir, 'other') }).path, py, 'the environment wins');
  const none = cvPython({}, {});
  assert.equal(none.ok, false);
  assert.equal(none.path, null);
  assert.match(none.reason, /cvPython/);
  assert.match(none.reason, /CV_PYTHON/);
  const missing = cvPython({}, { cvPython: join(dir, 'missing') });
  assert.equal(missing.ok, false);
  assert.match(missing.reason, /not found/);
});
