import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exifOrientation, imageKind, imageMetadata, isPortraitPath, portraitErrors, stripJpeg } from './image-meta.mjs';
import { fakeExif, fakePng, skeletonJpeg, withMetadata } from './image-fixtures.mjs';

/* ---------- tests ---------- */

test('imageKind tells images from other files by their bytes', () => {
  assert.equal(imageKind(skeletonJpeg()), 'jpeg');
  assert.equal(imageKind(fakePng(2, 2)), 'png');
  assert.equal(imageKind(Buffer.from('RIFF\0\0\0\0WEBPVP8 ', 'latin1')), 'webp');
  assert.equal(imageKind(Buffer.from(`%${'PDF'}-1.7 fake document`, 'latin1')), null);
  assert.equal(imageKind(Buffer.from('just some text, not an image', 'utf8')), null);
});

test('a clean JPEG and a clean PNG carry no metadata', () => {
  assert.deepEqual(imageMetadata(skeletonJpeg()), []);
  assert.deepEqual(imageMetadata(fakePng(2, 2)), []);
});

test('EXIF, GPS, XMP, IPTC, ICC and comments are found in a JPEG', () => {
  const found = imageMetadata(withMetadata(skeletonJpeg(), 6));
  for (const k of ['EXIF', 'GPS', 'XMP', 'IPTC', 'ICC', 'comment']) assert.ok(found.includes(k), k);
});

test('EXIF and XMP are found in a PNG', () => {
  const png = fakePng(2, 2, [['eXIf', fakeExif().subarray(6)], ['iTXt', Buffer.from('XML:com.adobe.xmp\0\0\0\0\0<x:xmpmeta/>', 'latin1')]]);
  const found = imageMetadata(png);
  assert.ok(found.includes('EXIF') && found.includes('GPS') && found.includes('XMP'));
});

test('stripJpeg drops every metadata segment and keeps the image data byte for byte', () => {
  const dirty = withMetadata(skeletonJpeg(), 6);
  const clean = stripJpeg(dirty);
  assert.deepEqual(imageMetadata(clean), []);
  assert.deepEqual(clean, skeletonJpeg());
  for (const s of ['Exif', 'FakeCam', 'xmpmeta', 'FakeTool', 'Photoshop', 'FakeTown', 'ICC_PROFILE', 'FakeComment']) assert.ok(!clean.includes(s), s);
});

test('exifOrientation reads the orientation tag, 1 without one', () => {
  assert.equal(exifOrientation(withMetadata(skeletonJpeg(), 6)), 6);
  assert.equal(exifOrientation(withMetadata(skeletonJpeg(), 8)), 8);
  assert.equal(exifOrientation(skeletonJpeg()), 1);
});

test('the gate rule: a portrait with metadata fails, a clean one passes', () => {
  assert.ok(isPortraitPath('public/portrait.jpg'));
  assert.ok(isPortraitPath('portrait.webp'));
  assert.ok(!isPortraitPath('public/posts/portrait.jpg'));
  assert.ok(!isPortraitPath('public/og-image.png'));
  const bad = portraitErrors('Built site', 'portrait.jpg', withMetadata(skeletonJpeg()));
  assert.equal(bad.length, 1);
  assert.equal(bad[0].rule, 'portrait-metadata');
  assert.match(bad[0].label, /EXIF/);
  assert.match(bad[0].label, /GPS/);
  assert.match(bad[0].label, /XMP/);
  assert.deepEqual(portraitErrors('Built site', 'portrait.jpg', skeletonJpeg()), []);
  assert.equal(portraitErrors('Built site', 'portrait.jpg', Buffer.from('not an image at all')).length, 1);
});
