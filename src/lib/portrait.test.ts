// Run with `npm test` (node:test; Node strips the types).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { jpegSize, portraitFrom } from './portrait.ts';

/** SOI, an APP0, a baseline SOF0 of w x h, SOS, EOI. */
function jpeg(w: number, h: number, sof = 0xc0): Buffer {
  const seg = (m: number, data: Buffer) => {
    const head = Buffer.from([0xff, m, 0, 0]);
    head.writeUInt16BE(data.length + 2, 2);
    return Buffer.concat([head, data]);
  };
  const frame = Buffer.from([8, 0, 0, 0, 0, 3, 1, 0x11, 0, 2, 0x11, 1, 3, 0x11, 1]);
  frame.writeUInt16BE(h, 1);
  frame.writeUInt16BE(w, 3);
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    seg(0xe0, Buffer.from('JFIF\0\x01\x01\0\0\x01\0\x01\0\0', 'latin1')),
    seg(sof, frame),
    seg(0xda, Buffer.from([1, 1, 0, 0, 0x3f, 0])),
    Buffer.from([0x12, 0xff, 0xd9]),
  ]);
}

test('jpegSize reads the frame header of baseline and progressive JPEGs', () => {
  assert.deepEqual(jpegSize(jpeg(640, 800)), { width: 640, height: 800 });
  assert.deepEqual(jpegSize(jpeg(1200, 900, 0xc2)), { width: 1200, height: 900 });
  assert.throws(() => jpegSize(Buffer.from('not a jpeg at all')), /JPEG/);
});

test('portraitFrom: null without public/portrait.jpg, its path and size with it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'portrait-lib-'));
  try {
    assert.equal(portraitFrom(dir), null);
    writeFileSync(join(dir, 'portrait.jpg'), jpeg(640, 800));
    assert.deepEqual(portraitFrom(dir), { src: '/portrait.jpg', width: 640, height: 800 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
