#!/usr/bin/env node
import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { run, sourceStamp, savedStamp, lockHash } from './launcher-state.mjs';
import { build } from './build.mjs';

export function prepare(root) {
  if (!existsSync(join(root, '.git'))) {
    if (!existsSync(join(root, 'dist/main.js'))) throw new Error('Package is missing compiled dist/main.js');
    return;
  }
  const dependencies = join(root, '.state/launcher-dependencies.json');
  const hash = lockHash(root);
  const saved = savedStamp(dependencies);
  if (saved !== hash || !existsSync(join(root, 'node_modules/.package-lock.json'))) {
    const mode = saved === null ? 'auto' : 'setup';
    run(root, process.execPath, ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', 'src/runtime/install-dependencies-main.ts', mode], { stdio: ['ignore', 2, 2] });
    mkdirSync(join(root, '.state'), { recursive: true });
    writeFileSync(dependencies, JSON.stringify(hash));
  }
  const current = sourceStamp(root);
  if (JSON.stringify(savedStamp(join(root, 'dist/.build-stamp.json'))) !== JSON.stringify(current)
    || !existsSync(join(root, 'dist/main.js'))) build(root);
}

if (realpathSync(resolve(process.argv[1])) === fileURLToPath(import.meta.url)) {
  const root = dirname(dirname(fileURLToPath(import.meta.url)));
  process.env.I247_INVOKED_LAUNCHER = resolve(process.argv[1]);
  if (process.argv.includes('--quiet')) process.env.I247_QUIET_PROGRESS = '1';
  process.setSourceMapsEnabled(true);
  prepare(root);
  process.argv = [process.execPath, join(root, 'dist/main.js'), '--default-config', join(root, 'config/i247.yaml'), ...process.argv.slice(2)];
  await import(pathToFileURL(join(root, 'dist/main.js')).href);
}
