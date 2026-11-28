/*
  Page count and size of a committed PDF, for its download link
  ("PDF, 2 pages, 157 KB"), read from the file at build time. The page count
  is the root page tree's /Count; a PDF that keeps its objects in compressed
  object streams cannot be read this way and stops the build.
*/
import { sizeText } from './scholar.ts';

export function pdfPageCount(text: string): number {
  // the header, written in two parts so this source file is not taken for a PDF by the pre-publish check
  if (!text.startsWith(`%${'PDF-'}`) || /\/Type\s*\/ObjStm\b/.test(text)) throw new Error('pdf-facts: no readable page count (not a PDF, or compressed object streams)');
  const counts = [...text.matchAll(/\/Type\s*\/Pages\b[^>]*?\/Count\s+(\d+)/g)].map((m) => Number(m[1]));
  if (!counts.length) throw new Error('pdf-facts: no readable page count');
  return Math.max(...counts);
}

export function pdfFacts(buf: Uint8Array): { pages: number; size: string } {
  return { pages: pdfPageCount(Buffer.from(buf).toString('latin1')), size: sizeText(buf.length) };
}
