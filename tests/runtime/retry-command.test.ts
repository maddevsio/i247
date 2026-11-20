import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { writeFileSync, mkdirSync, symlinkSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { transientRetryCommand } from '../../src/runtime/retry-command.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

afterEach(() => vi.unstubAllEnvs());

it('replays the invoked absolute launcher from another cwd with literal arguments', () => {
  const temp = temporaryDirectory('retry-launcher-');
  const installation = `${temp.path}/trusted install's`;
  mkdirSync(installation);
  const launcher = `${installation}/i247`;
  writeFileSync(launcher, '#!/usr/bin/env node\nprocess.stdout.write(JSON.stringify({ cwd: process.cwd(), args: process.argv.slice(2) }));', { mode: 0o755 });
  const args = ['task-impl', '--config', 'i247.yaml', '--session', "owner's", '--summary', '$HOME `literal` $(false)'];
  const argv = process.argv;
  process.argv = ['node', '/trusted/src/main.ts', '--config', '/trusted/config.yaml', ...args];
  vi.stubEnv('I247_INVOKED_LAUNCHER', launcher);
  try {
    const { command, stdout } = replayFrom(temp.path);
    expect(JSON.parse(stdout)).toEqual({ cwd: process.cwd(), args });
    expect(command).toContain("trusted install");
  } finally { process.argv = argv; temp.remove(); }
});

it('replays a direct Node entry with an absolute entry and loader from another cwd', () => {
  const temp = temporaryDirectory('retry-node-');
  const source = `${temp.path}/typed entry's`;
  mkdirSync(source);
  symlinkSync(fileURLToPath(new URL('../../node_modules', import.meta.url)), `${temp.path}/node_modules`, 'dir');
  const entry = `${source}/main.ts`;
  writeFileSync(entry, 'const args: string[] = process.argv.slice(2); process.stdout.write(JSON.stringify({ entry: import.meta.url, args }));');
  const args = ['--help', "owner's", '$HOME `literal` $(false)'];
  const argv = process.argv;
  process.argv = ['node', '/unused/main.ts', ...args];
  vi.stubEnv('I247_INVOKED_LAUNCHER', '');
  try {
    const { command, stdout } = replayFrom(temp.path, pathToFileURL(entry).href);
    expect(JSON.parse(stdout)).toEqual({ entry: pathToFileURL(entry).href, args });
    expect(command).toContain(`'${process.execPath}' '--import' '${temp.path}/node_modules/tsx/dist/loader.mjs'`);
  } finally { process.argv = argv; temp.remove(); }
});

function replayFrom(cwd: string, entry = new URL('../../src/main.ts', import.meta.url).href) {
  const command = transientRetryCommand(entry);
  const result = spawnSync('/bin/sh', ['-c', command], { encoding: 'utf8', cwd });
  expect(result.status, result.stderr).toBe(0);
  return { command, stdout: result.stdout };
}
