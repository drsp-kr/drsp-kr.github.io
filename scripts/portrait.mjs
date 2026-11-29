#!/usr/bin/env node
/*
  The home page portrait (DESIGN.md, Portrait):

    npm run portrait -- <image> [--crop x,y,w,h] [--out <file>]

  Reads a JPEG, PNG, HEIC, WebP, TIFF or GIF and writes public/portrait.jpg
  (or --out): the EXIF orientation applied to the pixels, the optional crop
  box (in pixels of the upright image: left, top, width, height), at most
  1200px on the long edge (never enlarged), converted to sRGB, JPEG quality
  85, and then EVERY metadata segment removed (EXIF, GPS, XMP, IPTC, ICC,
  comments): the file holds only the JFIF header and the image data. The
  result is checked again before it is written. A file that is not an image
  is refused and nothing is written.

  Re-encoding uses macOS's built-in sips; the metadata is removed by this
  script itself (image-meta.mjs), since sips copies it across. Nothing is
  installed. The pre-publish gate fails a portrait that carries metadata.
  Tested in portrait.test.mjs.
*/
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { exifOrientation, imageKind, imageMetadata, stripJpeg } from './image-meta.mjs';

const SITE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const MAX_EDGE = 1200;
export const QUALITY = 85;
/* macOS's own sRGB profile, part of the system */
const SRGB = '/System/Library/ColorSync/Profiles/sRGB Profile.icc';

/** "x,y,w,h" in whole pixels; w and h above zero. */
export function parseCrop(s) {
  const m = /^\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*$/.exec(s ?? '');
  if (!m) throw new Error(`--crop wants x,y,w,h in pixels (for example 270,190,640,800), not "${s}"`);
  const [x, y, w, h] = m.slice(1).map(Number);
  if (w === 0 || h === 0) throw new Error('--crop: width and height must be above zero');
  return { x, y, w, h };
}

/* sips steps that make an image with this EXIF orientation upright (sips rotates clockwise) */
const UPRIGHT = {
  2: [['-f', 'horizontal']],
  3: [['-r', '180']],
  4: [['-f', 'vertical']],
  5: [['-r', '90'], ['-f', 'horizontal']],
  6: [['-r', '90']],
  7: [['-r', '270'], ['-f', 'horizontal']],
  8: [['-r', '270']],
};

function sips(args) {
  const r = spawnSync('sips', args, { encoding: 'utf8' });
  if (r.error) throw new Error('sips (macOS) is needed to re-encode the image and was not found');
  if (r.status !== 0) throw new Error(`sips could not process the image: ${(r.stderr || r.stdout).trim().split('\n').pop()}`);
  return r.stdout;
}

function size(file) {
  const out = sips(['-g', 'pixelWidth', '-g', 'pixelHeight', file]);
  const w = Number(out.match(/pixelWidth: (\d+)/)?.[1]);
  const h = Number(out.match(/pixelHeight: (\d+)/)?.[1]);
  if (!w || !h) throw new Error('not an image (no pixel size)');
  return { w, h };
}

export function buildPortrait(input, { crop, out = join(SITE, 'public', 'portrait.jpg') } = {}) {
  const buf = readFileSync(input);
  if (!imageKind(buf)) throw new Error('not an image: give a JPEG, PNG, HEIC, WebP, TIFF or GIF file');
  const work = mkdtempSync(join(tmpdir(), 'portrait-'));
  try {
    // every step works on a private copy in a temporary folder: the source is never touched
    const png = join(work, 'step.png');
    sips(['-s', 'format', 'png', input, '--out', png]);
    for (const step of UPRIGHT[exifOrientation(buf)] ?? []) sips([...step, png]);
    if (crop) {
      const { w, h } = size(png);
      if (crop.x + crop.w > w || crop.y + crop.h > h) throw new Error(`--crop ${crop.x},${crop.y},${crop.w},${crop.h} reaches outside the image (${w}x${h})`);
      sips(['-c', String(crop.h), String(crop.w), '--cropOffset', String(crop.y), String(crop.x), png]);
    }
    const { w, h } = size(png);
    if (Math.max(w, h) > MAX_EDGE) sips(['-Z', String(MAX_EDGE), png]);
    if (existsSync(SRGB)) sips(['-m', SRGB, png]);
    const jpg = join(work, 'step.jpg');
    sips(['-s', 'format', 'jpeg', '-s', 'formatOptions', String(QUALITY), png, '--out', jpg]);
    const clean = stripJpeg(readFileSync(jpg));
    const left = imageMetadata(clean);
    if (left.length) throw new Error(`metadata survived the rewrite (${left.join(', ')}); nothing written`);
    const tmpOut = join(work, 'portrait.jpg');
    writeFileSync(tmpOut, clean);
    try {
      renameSync(tmpOut, out);
    } catch {
      copyFileSync(tmpOut, out);
    }
    return { out, ...size(out), bytes: clean.length };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

function main(argv) {
  const args = [...argv];
  let crop;
  let out;
  const files = [];
  while (args.length) {
    const a = args.shift();
    if (a === '--crop') crop = parseCrop(args.shift());
    else if (a.startsWith('--crop=')) crop = parseCrop(a.slice(7));
    else if (a === '--out') out = resolve(args.shift() ?? '');
    else if (a.startsWith('--')) throw new Error(`unknown option ${a}`);
    else files.push(a);
  }
  if (files.length !== 1) throw new Error('usage: npm run portrait -- <image> [--crop x,y,w,h] [--out <file>]');
  const r = buildPortrait(resolve(files[0]), { crop, out });
  console.log(`portrait: wrote ${r.out === join(SITE, 'public', 'portrait.jpg') ? 'public/portrait.jpg' : 'the output file'} (${r.w}x${r.h}, ${(r.bytes / 1024).toFixed(0)}KB, no metadata)`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(`portrait: ${e.message}`);
    process.exitCode = 1;
  }
}
