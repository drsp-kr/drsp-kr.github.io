/*
  The home hero's portrait (DESIGN.md, Portrait): shown only when
  public/portrait.jpg exists at build time (made by `npm run portrait`, which
  removes every metadata block). Its pixel size goes on the <img>, so the
  hero never shifts while it loads. Tested in portrait.test.ts.
*/
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface Portrait {
  src: string;
  width: number;
  height: number;
}

/** Width and height from a JPEG's frame header (SOF0 to SOF15, not DHT, JPG or DAC). */
export function jpegSize(buf: Buffer): { width: number; height: number } {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) throw new Error('not a JPEG');
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) throw new Error('not a well-formed JPEG');
    const m = buf[i + 1];
    const len = buf.readUInt16BE(i + 2);
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    }
    if (m === 0xda) break;
    i += 2 + len;
  }
  throw new Error('no frame header in the JPEG');
}

/** The portrait in a public/ folder, or null when there is none. */
export function portraitFrom(publicDir: string): Portrait | null {
  const file = join(publicDir, 'portrait.jpg');
  if (!existsSync(file)) return null;
  return { src: '/portrait.jpg', ...jpegSize(readFileSync(file)) };
}
