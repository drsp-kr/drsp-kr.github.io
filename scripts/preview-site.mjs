#!/usr/bin/env node
/*
  npm run preview:site: build the site and serve it on this computer for
  review, on a free port (4321 is left alone: another preview may use it).
  Nothing is published. Stop it with Ctrl+C.
*/
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SITE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ASTRO = join(SITE, 'node_modules', 'astro', 'bin', 'astro.mjs');

/** Resolve to true when nothing listens on 127.0.0.1:port. */
export function portFree(port, host = '127.0.0.1') {
  return new Promise((done) => {
    const s = createServer();
    s.once('error', () => done(false));
    s.listen(port, host, () => s.close(() => done(true)));
  });
}

/** The first free port from `from`, skipping `skip`. */
export async function freePort(from = 4400, { skip = [4321], tries = 200, isFree = portFree } = {}) {
  for (let p = from; p < from + tries; p += 1) if (!skip.includes(p) && (await isFree(p))) return p;
  throw new Error('빈 포트를 찾지 못했습니다');
}

async function main() {
  console.log('사이트를 만드는 중입니다 (astro build)...');
  const b = spawnSync(process.execPath, [ASTRO, 'build'], { cwd: SITE, stdio: ['ignore', 'ignore', 'inherit'] });
  if (b.status !== 0) {
    console.error('사이트를 만들지 못했습니다 (위 메시지). 미리보기를 띄우지 않았습니다.');
    return 1;
  }
  const port = await freePort();
  const url = `http://127.0.0.1:${port}/`;
  const child = spawn(process.execPath, [ASTRO, 'preview', '--port', String(port), '--host', '127.0.0.1'], { cwd: SITE, stdio: ['ignore', 'pipe', 'inherit'] });
  let said = false;
  child.stdout.on('data', (d) => {
    if (!said && /localhost|127\.0\.0\.1/.test(String(d))) {
      said = true;
      console.log(`미리보기: ${url}`);
      console.log('브라우저에서 위 주소를 여세요. 이 컴퓨터에서만 보이며, 공개된 것은 없습니다. 끝내려면 Ctrl+C.');
    }
  });
  const stop = () => child.kill('SIGTERM');
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  return new Promise((done) => child.on('close', (code) => done(code ?? 0)));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().then((code) => {
    process.exitCode = code;
  });
}
