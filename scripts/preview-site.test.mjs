// Run with `npm test`. The free-port choice of scripts/preview-site.mjs (4321 is never taken).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freePort } from './preview-site.mjs';

test('freePort skips 4321 and busy ports', async () => {
  const busy = new Set([4320, 4322]);
  assert.equal(await freePort(4320, { isFree: async (p) => !busy.has(p) }), 4323);
  await assert.rejects(freePort(5000, { tries: 3, isFree: async () => false }), /빈 포트/);
});
