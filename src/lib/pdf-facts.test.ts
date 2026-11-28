// Run with `npm test` (node:test; Node strips the types).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pdfPageCount, pdfFacts } from './pdf-facts.ts';

test('pdfPageCount reads the page tree count, and refuses what it cannot read', () => {
  assert.equal(pdfPageCount(`%${'PDF'}-1.4\n2 0 obj << /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>`), 2);
  assert.throws(() => pdfPageCount(`%${'PDF'}-1.5 /Type /ObjStm`), /page count/);
  assert.throws(() => pdfPageCount('not a pdf'), /page count/);
});

test('the committed CV PDF: two pages and its size in words', () => {
  const f = pdfFacts(readFileSync(new URL('../../public/cv/Sinmyung-Park-CV.pdf', import.meta.url)));
  assert.equal(f.pages, 2);
  assert.match(f.size, /^\d+ KB$|^\d+\.\d MB$/);
});
