import { spawnSync } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { transientRetryCommand } from '../../src/runtime/retry-command.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

afterEach(() => vi.unstubAllEnvs());

it('replays the invoked absolute launcher from another cwd with literal arguments', () => {
  const temp = temporaryDirectory('retry-launcher-');
  const installation = `${temp.path}/trusted install's`;
  mkdirSync(installation);
  const launcher = `${installation}/i247`;
  writeFileSync(launcher, '#!/usr/bin/env node\nprocess.stdout.write(JSON.stringify(process.argv.slice(2)));', { mode: 0o755 });
  const args = ['task-result', '--session', "owner's", '--summary', '$HOME `literal` $(false)'];
  const argv = process.argv;
  process.argv = ['node', '/trusted/src/main.ts', '--config', '/trusted/config.yaml', ...args];
  vi.stubEnv('I247_INVOKED_LAUNCHER', launcher);
  try {
    const { command, stdout } = replayFrom(temp.path);
    expect(JSON.parse(stdout)).toEqual(args);
    expect(command).toContain("trusted install");
  } finally { process.argv = argv; temp.remove(); }
});

it('replays a direct Node entry with an absolute entry and loader from another cwd', () => {
  const temp = temporaryDirectory('retry-node-');
  const argv = process.argv;
  process.argv = ['node', '/unused/main.ts', '--help'];
  vi.stubEnv('I247_INVOKED_LAUNCHER', '');
  try {
    expect(replayFrom(temp.path).stdout).toContain('i247 <verb>');
  } finally { process.argv = argv; temp.remove(); }
});

function replayFrom(cwd: string) {
  const command = transientRetryCommand(new URL('../../src/main.ts', import.meta.url).href);
  const result = spawnSync('/bin/sh', ['-c', command], { encoding: 'utf8', cwd });
  expect(result.status, result.stderr).toBe(0);
  return { command, stdout: result.stdout };
}
