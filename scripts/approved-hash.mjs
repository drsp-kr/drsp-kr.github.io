#!/usr/bin/env node
/*
  npm run approved:hash: for each document in site.approved-documents.json
  (published in full by the author's decision), whether the file in the
  repository is still the one registered, and if not, its new SHA-256 and
  what to do. Changes nothing.

  A rebuilt dissertation PDF (npm run dissertation:pdf) gets a new hash, and
  the gate then refuses it (rule approved-hash) and checks its text with the
  generic patterns again. Either restore the registered file
  (git checkout -- <path>), or, only after the author confirms again for the
  new file (his decision was for the file with the registered hash), put the
  new hash in site.approved-documents.json and commit that by hand. Any
  PDF-library warning on the new file still blocks it. See PUBLISHING.md.
*/
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadApproved, sha256 } from './check-dist.mjs';

const SITE = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** [{path, registered, current|null, same}] for every approved document, plus the list's own errors. */
export function approvedStatus(siteDir = SITE) {
  const { list, errors } = loadApproved(siteDir);
  const docs = list.map((d) => {
    const f = join(siteDir, d.path);
    const current = existsSync(f) ? sha256(readFileSync(f)) : null;
    return { path: d.path, registered: d.sha256, current, same: current === d.sha256 };
  });
  return { docs, errors };
}

export function formatStatus({ docs, errors }) {
  const out = [...errors];
  if (!docs.length && !errors.length) out.push('site.approved-documents.json lists no document.');
  docs.forEach((d, i) => {
    if (d.same) out.push(`${d.path}: the registered file (SHA-256 ${d.registered}). Nothing to do.`);
    else if (!d.current) out.push(`${d.path}: missing. Restore it: git checkout -- "${d.path}"`);
    else {
      out.push(`${d.path}: CHANGED. Registered SHA-256 ${d.registered}, the file now ${d.current}.`);
      out.push(`  Either restore the registered file: git checkout -- "${d.path}"`);
      out.push(`  or, only after the author confirms again for this new file: in site.approved-documents.json set documents[${i}].sha256 to "${d.current}", then commit site.approved-documents.json by hand (with the new PDF and src/data/dissertation.json).`);
      out.push('  Any PDF-library warning on the new file still blocks it (npm run check -- --head-only shows it).');
    }
  });
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const s = approvedStatus();
  for (const l of formatStatus(s)) console.log(l);
  process.exitCode = s.errors.length || s.docs.some((d) => !d.same) ? 1 : 0;
}
