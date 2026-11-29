/*
  Generated image fixtures for image-meta.test.mjs and portrait.test.mjs: a
  plain PNG, a JPEG skeleton, and fake EXIF (camera make, orientation, GPS),
  XMP, IPTC, ICC and comment blocks. No real photo is involved.
*/
import { crc32, deflateSync } from 'node:zlib';

/** A plain RGB PNG of w x h pixels. */
export function fakePng(w, h, extraChunks = []) {
  const raw = Buffer.alloc((w * 3 + 1) * h, 0x80);
  for (let y = 0; y < h; y += 1) raw[y * (w * 3 + 1)] = 0;
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    ...extraChunks.map(([t, d]) => chunk(t, d)),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** An EXIF block (TIFF, big-endian): a fake camera make, an orientation and a GPS IFD with a latitude reference. */
export function fakeExif(orientation = 1) {
  const t = Buffer.alloc(120);
  t.write('MM\0*', 0, 'latin1');
  t.writeUInt32BE(8, 4);
  t.writeUInt16BE(3, 8);
  let e = 10;
  const entry = (tag, type, count, value) => {
    t.writeUInt16BE(tag, e);
    t.writeUInt16BE(type, e + 2);
    t.writeUInt32BE(count, e + 4);
    t.writeUInt32BE(value, e + 8);
    e += 12;
  };
  entry(0x010f, 2, 8, 80); // Make -> "FakeCam"
  entry(0x0112, 3, 1, orientation << 16); // Orientation (SHORT, left-justified)
  entry(0x8825, 4, 1, 50); // GPS IFD pointer
  t.writeUInt32BE(0, e);
  t.writeUInt16BE(1, 50); // GPS IFD: one entry
  t.writeUInt16BE(1, 52); // GPSLatitudeRef
  t.writeUInt16BE(2, 54);
  t.writeUInt32BE(2, 56);
  t.write('N\0', 60, 'latin1');
  t.writeUInt32BE(0, 64);
  t.write('FakeCam\0', 80, 'latin1');
  return Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), t]);
}

const segment = (marker, data) => {
  const h = Buffer.from([0xff, marker, 0, 0]);
  h.writeUInt16BE(data.length + 2, 2);
  return Buffer.concat([h, data]);
};

export const FAKE_XMP = Buffer.from('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF><rdf:Description exif:GPSLatitude="1,1N" xmp:CreatorTool="FakeTool"/></rdf:RDF></x:xmpmeta>', 'latin1');
export const FAKE_IPTC = Buffer.from('Photoshop 3.0\x008BIM\x04\x04\0\0\0\0\0\x0c\x1c\x02\x5a\0\x08FakeTown', 'latin1');

/** Insert EXIF (with GPS), XMP, IPTC, a comment and an ICC header after the SOI of a JPEG. */
export function withMetadata(jpeg, orientation = 1) {
  return Buffer.concat([
    jpeg.subarray(0, 2),
    segment(0xe1, fakeExif(orientation)),
    segment(0xe1, FAKE_XMP),
    segment(0xed, FAKE_IPTC),
    segment(0xe2, Buffer.from('ICC_PROFILE\0\x01\x01fakeprofile', 'latin1')),
    segment(0xfe, Buffer.from('FakeComment', 'latin1')),
    jpeg.subarray(2),
  ]);
}

/** A minimal JPEG skeleton (SOI, JFIF APP0, a quantisation table, SOS, two bytes of scan data, EOI): enough for the segment parser. */
export function skeletonJpeg() {
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    segment(0xe0, Buffer.from('JFIF\0\x01\x01\0\0\x01\0\x01\0\0', 'latin1')),
    segment(0xdb, Buffer.alloc(65, 1)),
    segment(0xda, Buffer.from([1, 1, 0, 0, 0x3f, 0])),
    Buffer.from([0x12, 0x34, 0xff, 0xd9]),
  ]);
}

