import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { installCli } from '../../src/runtime/install-cli.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

it('switches an installed runtime with retained review evidence and pending exact CI', () => {
  const temp = temporaryDirectory('parallel-review-runtime-');
  try {
    const root = process.cwd(), bin = join(temp.path, 'bin');
    mkdirSync(bin);
    const launcher = installCli(root, join(temp.path, 'installed-bin'));
    expect(readlinkSync(launcher)).toBe(resolve(root, 'bin/i247.mjs'));
    copyFileSync('tests/fixtures/parallel-review/gh', join(bin, 'gh'));
    const result = spawnSync(process.execPath, ['tests/fixtures/parallel-review/switch.mjs'], {
      cwd: root, encoding: 'utf8', timeout: 30000,
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, XDG_CACHE_HOME: join(temp.path, 'cache'), I247_SWITCH_DIRECTORY: temp.path },
    });
    expect(result.status, JSON.stringify({ stderr: result.stderr, signal: result.signal, error: result.error?.message })).toBe(0);
    expect(result.stdout).toContain('PASS:');
  } finally { temp.remove(); }
}, 60000);
