/*
  Image metadata: what kind of image a file is, which metadata blocks it
  carries, and a JPEG rewriter that drops every metadata segment. Used by the
  portrait command (scripts/portrait.mjs) and by the pre-publish gate
  (check-dist.mjs, check-repo.mjs), which fails a portrait that carries any.
  Tested in image-meta.test.mjs.

  imageKind(buf) -> 'jpeg' | 'png' | 'webp' | 'gif' | 'heic' | 'tiff' | null
  imageMetadata(buf) -> ['EXIF', 'GPS', 'XMP', 'IPTC', 'ICC', 'comment', 'text'] (those found)
  stripJpeg(buf) -> the JPEG with only its image segments (and the JFIF APP0)
  exifOrientation(buf) -> 1..8 (1 when absent)
  isPortraitPath(rel) -> a portrait file: public/portrait.* or dist/portrait.*
*/

const XMP_MARKS = ['http://ns.adobe.com/xap/1.0/', '<x:xmpmeta', '<?xpacket'];

/** The image format, from its magic bytes; null when it is not an image this site accepts. */
export function imageKind(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  if (/^GIF8[79]a/.test(buf.toString('latin1', 0, 6))) return 'gif';
  if (buf.toString('latin1', 4, 8) === 'ftyp' && /^(heic|heix|hevc|heim|heis|mif1|msf1|avif)$/.test(buf.toString('latin1', 8, 12))) return 'heic';
  const tiff = buf.toString('latin1', 0, 4);
  if (tiff === 'II*\0' || tiff === 'MM\0*') return 'tiff';
  return null;
}

/** JPEG segments before the image data: [{marker, start, end, data}] (data without the length bytes). */
export function jpegSegments(buf) {
  const out = [];
  let i = 2;
  while (i + 4 <= buf.length) {
    if (buf[i] !== 0xff) throw new Error('not a well-formed JPEG (a segment does not start with a marker)');
    let m = buf[i + 1];
    // fill bytes before a marker
    while (m === 0xff && i + 2 < buf.length) {
      i += 1;
      m = buf[i + 1];
    }
    if (m === 0xd9) break;
    if (m >= 0xd0 && m <= 0xd7) throw new Error('not a well-formed JPEG (a restart marker before the scan)');
    const len = buf.readUInt16BE(i + 2);
    if (len < 2 || i + 2 + len > buf.length) throw new Error('not a well-formed JPEG (a segment runs past the end)');
    out.push({ marker: m, start: i, end: i + 2 + len, data: buf.subarray(i + 4, i + 2 + len) });
    if (m === 0xda) break; // start of scan: the rest is image data
    i += 2 + len;
  }
  return out;
}

function exifHasGps(tiff) {
  if (tiff.length < 8) return false;
  const le = tiff.toString('latin1', 0, 2) === 'II';
  const u16 = (o) => (le ? tiff.readUInt16LE(o) : tiff.readUInt16BE(o));
  const u32 = (o) => (le ? tiff.readUInt32LE(o) : tiff.readUInt32BE(o));
  try {
    const ifd = u32(4);
    const n = u16(ifd);
    for (let k = 0; k < n; k += 1) if (u16(ifd + 2 + k * 12) === 0x8825) return true;
  } catch {
    return true; // unreadable EXIF: assume the worst
  }
  return false;
}

/** The orientation tag (0x0112) of a JPEG's EXIF block; 1 (upright) when there is none. */
export function exifOrientation(buf) {
  if (imageKind(buf) !== 'jpeg') return 1;
  for (const s of jpegSegments(buf)) {
    if (s.marker !== 0xe1 || s.data.toString('latin1', 0, 6) !== 'Exif\0\0') continue;
    const tiff = s.data.subarray(6);
    const le = tiff.toString('latin1', 0, 2) === 'II';
    const u16 = (o) => (le ? tiff.readUInt16LE(o) : tiff.readUInt16BE(o));
    const u32 = (o) => (le ? tiff.readUInt32LE(o) : tiff.readUInt32BE(o));
    try {
      const ifd = u32(4);
      const n = u16(ifd);
      for (let k = 0; k < n; k += 1) {
        const e = ifd + 2 + k * 12;
        if (u16(e) === 0x0112) {
          const v = u16(e + 8);
          return v >= 1 && v <= 8 ? v : 1;
        }
      }
    } catch {
      return 1;
    }
  }
  return 1;
}

function addFound(found, ...kinds) {
  for (const k of kinds) if (!found.includes(k)) found.push(k);
}

/** Metadata blocks the image carries (empty for a clean image). Unknown formats are searched for EXIF and XMP signatures. */
export function imageMetadata(buf) {
  const found = [];
  const kind = imageKind(buf);
  if (kind === 'jpeg') {
    let segs;
    try {
      segs = jpegSegments(buf);
    } catch {
      return ['unreadable'];
    }
    for (const s of segs) {
      const head = s.data.toString('latin1', 0, 40);
      if (s.marker === 0xe1 && head.startsWith('Exif\0')) addFound(found, 'EXIF', ...(exifHasGps(s.data.subarray(6)) ? ['GPS'] : []));
      else if (s.marker === 0xe1 && XMP_MARKS.some((m) => head.startsWith(m) || s.data.includes(m))) addFound(found, 'XMP');
      else if (s.marker === 0xed) addFound(found, 'IPTC');
      else if (s.marker === 0xe2 && head.startsWith('ICC_PROFILE')) addFound(found, 'ICC');
      else if (s.marker === 0xfe) addFound(found, 'comment');
      else if (s.marker >= 0xe1 && s.marker <= 0xef) addFound(found, `APP${s.marker - 0xe0}`);
    }
    return found;
  }
  if (kind === 'png') {
    let i = 8;
    while (i + 8 <= buf.length) {
      const len = buf.readUInt32BE(i);
      const type = buf.toString('latin1', i + 4, i + 8);
      const data = buf.subarray(i + 8, Math.min(buf.length, i + 8 + len));
      if (type === 'eXIf') addFound(found, 'EXIF', ...(exifHasGps(data) ? ['GPS'] : []));
      else if (type === 'iTXt' && data.toString('latin1', 0, 17) === 'XML:com.adobe.xmp') addFound(found, 'XMP');
      else if (type === 'tEXt' || type === 'zTXt' || type === 'iTXt') addFound(found, 'text');
      else if (type === 'iCCP') addFound(found, 'ICC');
      if (type === 'IEND') break;
      i += 12 + len;
    }
    return found;
  }
  // WebP, GIF, HEIC, TIFF and anything else: signatures anywhere in the file
  if (buf.includes('Exif\0\0') || (kind === 'webp' && buf.includes('EXIF'))) addFound(found, 'EXIF');
  if (kind === 'tiff') addFound(found, 'EXIF', ...(exifHasGps(buf) ? ['GPS'] : []));
  if (XMP_MARKS.some((m) => buf.includes(m))) addFound(found, 'XMP');
  if (buf.includes('Photoshop 3.0')) addFound(found, 'IPTC');
  return found;
}

/** A JPEG without metadata: every APP1 to APP15 segment (EXIF, GPS, XMP, ICC, IPTC, Adobe) and every comment dropped; the JFIF APP0 kept. */
export function stripJpeg(buf) {
  if (imageKind(buf) !== 'jpeg') throw new Error('not a JPEG');
  const segs = jpegSegments(buf);
  const sos = segs.find((s) => s.marker === 0xda);
  if (!sos) throw new Error('not a well-formed JPEG (no image data)');
  const parts = [buf.subarray(0, 2)];
  for (const s of segs) {
    if (s.marker === 0xda) break;
    if (s.marker === 0xfe || (s.marker >= 0xe1 && s.marker <= 0xef)) continue;
    if (s.marker === 0xe0 && s.data.toString('latin1', 0, 5) !== 'JFIF\0') continue; // JFXX thumbnails and other APP0s
    parts.push(buf.subarray(s.start, s.end));
  }
  parts.push(buf.subarray(sos.start));
  return Buffer.concat(parts);
}

/** A portrait file in the site: public/portrait.<ext> in the repository, portrait.<ext> at the root of dist/. */
export function isPortraitPath(rel) {
  return /^(?:public\/)?portrait\.[A-Za-z0-9]+$/.test(rel);
}

/** Gate findings for a portrait: one error per metadata block found. */
export function portraitErrors(area, rel, buf, where = '') {
  const found = imageMetadata(buf);
  if (!imageKind(buf)) return [{ area, file: rel, where, rule: 'portrait-metadata', label: 'the portrait is not a recognised image' }];
  return found.length
    ? [{ area, file: rel, where, rule: 'portrait-metadata', label: `the portrait carries metadata (${found.join(', ')}): rebuild it with npm run portrait` }]
    : [];
}
