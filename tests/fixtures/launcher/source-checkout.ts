import { cpSync, copyFileSync, mkdirSync, writeFileSync, utimesSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { temporaryDirectory } from '../temp-directory.js';

export function packageLauncherScenario() {
  const temp = temporaryDirectory('cli-launcher-');
  cpSync(resolve('bin'), join(temp.path, 'bin'), { recursive: true, verbatimSymlinks: true });
  cpSync(resolve('scripts/build'), join(temp.path, 'scripts/build'), { recursive: true });
  mkdirSync(join(temp.path, 'dist'));
  writeFileSync(join(temp.path, 'package.json'), '{"type":"module"}');
  return temp;
}

export function sourceLauncherScenario() {
  const temp = packageLauncherScenario();
  for (const name of ['platform/command-progress-context', 'platform/command-progress-wait', 'platform/command-progress', 'runtime/cli-command', 'runtime/progress-process', 'runtime/progress-process-main', 'runtime/install-dependencies', 'runtime/install-dependencies-main', 'platform/node-lock', 'model/time-units']) {
    mkdirSync(join(temp.path, 'src', name.split('/')[0]), { recursive: true });
    copyFileSync(`src/${name}.ts`, join(temp.path, `src/${name}.ts`));
  }
  mkdirSync(join(temp.path, '.git'));
  writeFileSync(join(temp.path, 'package-lock.json'), '{}');
  writeFileSync(join(temp.path, 'src/main.ts'), "process.stdout.write('started\\n');");
  writeFileSync(join(temp.path, 'bin/git'), '#!/bin/sh\ncase "$1" in\nrev-parse) echo aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa;;\ndiff) cat src/main.ts;;\nesac\n', { mode: 0o755 });
  writeFileSync(join(temp.path, 'compiler.cjs'), "const fs = require('node:fs'); fs.mkdirSync('.i247-build-output', { recursive: true }); fs.copyFileSync('src/main.ts', '.i247-build-output/main.js');");
  copyFileSync(process.execPath, join(temp.path, 'bin/node'));
  writeFileSync(join(temp.path, 'bin/npm'), `import fs from 'node:fs';
fs.appendFileSync('installs', 'install\\n');
if (process.env.FAIL_INSTALL === '1') process.exit(7);
fs.mkdirSync('node_modules/typescript/bin', { recursive: true });
fs.copyFileSync('compiler.cjs', 'node_modules/typescript/bin/tsc');`, { mode: 0o755 });
  mkdirSync(join(temp.path, 'node_modules/typescript/bin'), { recursive: true });
  writeFileSync(join(temp.path, 'node_modules/typescript/bin/tsc'), 'throw new Error("stale dependency tree executed");');
  const marker = join(temp.path, 'node_modules/.package-lock.json');
  writeFileSync(marker, '{"stale":true}');
  const future = new Date(Date.now() + 60000);
  utimesSync(marker, future, future);
  return { temp, binary: join(temp.path, 'bin/i247'), env: { ...process.env, I247_QUIET_PROGRESS: '0', PATH: `${temp.path}/bin:${process.env.PATH}` } };
}
