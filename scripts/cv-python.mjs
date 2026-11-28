#!/usr/bin/env node
/*
  Run the CV tools' Python ($CV_PYTHON, else "cvPython" in the git-ignored
  site.local.json) with the given arguments, from this repository's folder:

    node scripts/cv-python.mjs scripts/check_public_cv.py --shots DIR   (npm run cv:check)
    node scripts/cv-python.mjs -B -m unittest discover -s scripts ...    (npm run test:py)

  Stops with a clear message when the interpreter is not set or not found.
*/
import { spawnSync } from 'node:child_process';
import { cvPython, SITE } from './check-python.mjs';

const py = cvPython();
if (!py.ok) {
  console.error(`cv-python: ${py.reason}`);
  process.exitCode = 1;
} else {
  const r = spawnSync(py.path, process.argv.slice(2), { stdio: 'inherit', cwd: SITE, env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } });
  process.exitCode = r.status ?? 1;
}
