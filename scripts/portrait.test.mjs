import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { imageKind, imageMetadata, stripJpeg } from './image-meta.mjs';
import { fakePng, withMetadata } from './image-fixtures.mjs';
import { parseCrop } from './portrait.mjs';

const SCRIPT = fileURLToPath(new URL('./portrait.mjs', import.meta.url));
/* the command re-encodes with macOS's sips; elsewhere these tests are skipped */
const hasSips = process.platform === 'darwin' && spawnSync('sips', ['--help']).status === 0;

function run(...args) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
}

function dims(file) {
  const r = spawnSync('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', file], { encoding: 'utf8' });
  return [Number(r.stdout.match(/pixelWidth: (\d+)/)[1]), Number(r.stdout.match(/pixelHeight: (\d+)/)[1])];
}

/** A real (sips-encoded) JPEG of w x h with fake EXIF (camera make, orientation, GPS), XMP, IPTC, ICC and a comment. */
function dirtyJpeg(dir, w, h, orientation = 1) {
  const png = join(dir, 'src.png');
  writeFileSync(png, fakePng(w, h));
  const jpg = join(dir, 'src.jpg');
  assert.equal(spawnSync('sips', ['-s', 'format', 'jpeg', png, '--out', jpg]).status, 0);
  const dirty = withMetadata(stripJpeg(readFileSync(jpg)), orientation);
  const out = join(dir, 'dirty.jpg');
  writeFileSync(out, dirty);
  return out;
}

test('parseCrop reads x,y,w,h and refuses anything else', () => {
  assert.deepEqual(parseCrop('270,190,640,800'), { x: 270, y: 190, w: 640, h: 800 });
  assert.throws(() => parseCrop('1,2,3'));
  assert.throws(() => parseCrop('a,b,c,d'));
  assert.throws(() => parseCrop('0,0,0,10'));
});

test('portrait: the output has no metadata, is a JPEG and fits in 1200px', { skip: !hasSips && 'needs macOS sips' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'portrait-test-'));
  try {
    const src = dirtyJpeg(dir, 1600, 1000);
    assert.ok(imageMetadata(readFileSync(src)).includes('GPS'));
    const out = join(dir, 'portrait.jpg');
    const r = run(src, '--out', out);
    assert.equal(r.status, 0, r.stderr);
    const buf = readFileSync(out);
    assert.equal(imageKind(buf), 'jpeg');
    assert.deepEqual(imageMetadata(buf), []);
    for (const s of ['Exif', 'FakeCam', 'xmpmeta', 'FakeTool', 'Photoshop', 'FakeTown', 'ICC_PROFILE', 'FakeComment']) assert.ok(!buf.includes(s), s);
    assert.deepEqual(dims(out), [1200, 750]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('portrait: an EXIF orientation is applied to the pixels before the tag is dropped', { skip: !hasSips && 'needs macOS sips' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'portrait-test-'));
  try {
    const src = dirtyJpeg(dir, 400, 200, 6);
    const out = join(dir, 'portrait.jpg');
    const r = run(src, '--out', out);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(dims(out), [200, 400]);
    assert.deepEqual(imageMetadata(readFileSync(out)), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('portrait: --crop cuts the box first, then a small image is not enlarged', { skip: !hasSips && 'needs macOS sips' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'portrait-test-'));
  try {
    const src = dirtyJpeg(dir, 1000, 1000);
    const out = join(dir, 'portrait.jpg');
    const r = run(src, '--crop', '100,50,400,500', '--out', out);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(dims(out), [400, 500]);
    assert.deepEqual(imageMetadata(readFileSync(out)), []);
    const outside = run(src, '--crop', '800,0,400,500', '--out', join(dir, 'x.jpg'));
    assert.notEqual(outside.status, 0);
    assert.match(outside.stderr, /outside the image/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('portrait: refuses a file that is not an image, and writes nothing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'portrait-test-'));
  try {
    const src = join(dir, 'notes.jpg');
    writeFileSync(src, 'plain text pretending to be a photo');
    const out = join(dir, 'portrait.jpg');
    const r = run(src, '--out', out);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /not an image/);
    assert.ok(!existsSync(out));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
