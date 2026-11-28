// Run with `npm test`. npm run approved:hash in a temporary folder. Fake files only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { approvedStatus, formatStatus } from './approved-hash.mjs';
import { sha256 } from './check-dist.mjs';

test('approved:hash says when a registered document changed, with its new hash and what to edit', () => {
  const dir = mkdtempSync(join(tmpdir(), 'approved-'));
  mkdirSync(join(dir, 'public', 'd'), { recursive: true });
  writeFileSync(join(dir, 'public', 'd', 'x.pdf'), 'old');
  const doc = { path: 'public/d/x.pdf', sha256: sha256(Buffer.from('old')), reason: 'A document' };
  writeFileSync(join(dir, 'site.approved-documents.json'), JSON.stringify({ documents: [doc] }));
  let s = approvedStatus(dir);
  assert.equal(s.docs[0].same, true);
  assert.match(formatStatus(s).join('\n'), /Nothing to do/);
  writeFileSync(join(dir, 'public', 'd', 'x.pdf'), 'new');
  s = approvedStatus(dir);
  assert.equal(s.docs[0].same, false);
  const text = formatStatus(s).join('\n');
  assert.ok(text.includes(sha256(Buffer.from('new'))));
  assert.match(text, /git checkout -- "public\/d\/x\.pdf"/);
  assert.match(text, /documents\[0\]\.sha256/);
});
