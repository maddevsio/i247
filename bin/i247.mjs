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

const versionOptions = {
  format: { type: 'string' }, config: { type: 'string' }, quiet: { type: 'boolean' },
  'default-config': { type: 'string' },
};

function offlineVersion(args) {
  if (!args.includes('version')) return;
  const { tokens } = parseArgs({ args, options: versionOptions, strict: false, tokens: true, allowPositionals: true });
  const command = tokens.find(token => token.kind === 'positional');
  if (command?.value !== 'version') return;
  // Keep request encodings and command metadata on the registered CLI path.
  if (tokens.some(token => token.kind === 'option' && (
    ['help', 'schema', 'input', 'input-format'].includes(token.name)
    || token.index < command.index && !Object.hasOwn(versionOptions, token.name)
  ))) return;
  return parseArgs({ args: args.toSpliced(command.index, 1), options: versionOptions }).values;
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
  const values = offlineVersion(process.argv.slice(2));
  if (values) {
    if (values.format !== undefined && !['text', 'json', 'brief', 'markdown'].includes(values.format)) {
      throw new Error('Output format must be text or json (brief/markdown alias text)');
    }
    const { renderVersion } = existsSync(join(root, '.git'))
      ? await import('../src/runtime/version-info.mjs')
      : await import(pathToFileURL(join(root, 'dist/runtime/version-info.mjs')).href);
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
