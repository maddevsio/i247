#!/usr/bin/env node
import { existsSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { run, currentBuild, savedStamp, lockHash } from '../scripts/build/launcher-state.mjs';
import { build } from '../scripts/build/build.mjs';

export function prepare(root, config = existsSync(join(root, 'i247.yaml')) ? join(root, 'i247.yaml') : '<target-config>') {
  if (existsSync(join(root, '.verified-runtime.json'))) {
    if (!existsSync(join(root, 'dist/main.js')) || !existsSync(join(root, 'node_modules/.package-lock.json'))) {
      throw new Error(`Incomplete verified runtime at ${root}; repair from a clean factory checkout: bin/i247 install-from-source --config ${config} --runtime ${dirname(root)} --ref origin/main`);
    }
    return;
  }
  if (!existsSync(join(root, '.git'))) {
    if (!existsSync(join(root, 'dist/main.js'))) throw new Error('Package is missing compiled dist/main.js');
    return;
  }
  const dependencies = join(root, '.state/dependencies-installed.json');
  const hash = lockHash(root);
  const saved = savedStamp(dependencies);
  if (saved !== hash || !existsSync(join(root, 'node_modules/.package-lock.json'))) {
    run(root, process.execPath, ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', 'src/runtime/install-dependencies-main.ts', 'setup'], { stdio: ['ignore', 2, 2] });
  }
  if (!currentBuild(root)) build(root);
}

if (realpathSync(resolve(process.argv[1])) === fileURLToPath(import.meta.url)) {
  const root = dirname(dirname(fileURLToPath(import.meta.url)));
  if (process.argv.includes('--version')) {
    const sha = existsSync(join(root, '.git'))
      ? run(root, 'git', ['rev-parse', 'HEAD']).trim()
      : savedStamp(join(root, 'dist/release.json'))?.sha;
    if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error('Package requires a full source SHA in dist/release.json');
    process.stdout.write(`${sha}\n`);
    process.exit(0);
  }
  const [, , command, ...args] = process.argv;
  if (command === 'version' && !args.some(arg => ['--help', '--schema', '--input'].some(flag => arg === flag || arg.startsWith(flag + '=')))) {
    const { values } = parseArgs({ args, options: { format: { type: 'string' }, config: { type: 'string' }, quiet: { type: 'boolean' } } });
    if (values.format !== undefined && !['text', 'json', 'brief', 'markdown'].includes(values.format)) {
      throw new Error('Output format must be text or json (brief/markdown alias text)');
    }
    const { renderVersion } = existsSync(join(root, '.git'))
      ? await import('../src/runtime/version-info.mjs')
      : await import('../dist/runtime/version-info.mjs');
    process.stdout.write(renderVersion(root, values.format));
    process.exit(0);
  }
  process.env.I247_INVOKED_LAUNCHER = resolve(process.argv[1]);
  if (process.argv.includes('--quiet')) process.env.I247_QUIET_PROGRESS = '1';
  process.setSourceMapsEnabled(true);
  const configIndex = process.argv.indexOf('--config');
  prepare(root, configIndex === -1 ? undefined : process.argv[configIndex + 1]);
  process.argv = [process.execPath, join(root, 'dist/main.js'), '--default-config', join(root, 'i247.yaml'), ...process.argv.slice(2)];
  await import(pathToFileURL(join(root, 'dist/main.js')).href);
}
