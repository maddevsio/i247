import { spawnSync } from 'node:child_process';
import { resolve, join } from 'node:path';
import { expect, it } from 'vitest';
import { temporaryDirectory } from './fixtures/temp-directory.js';
import { installCli } from '../src/runtime/install-cli.js';

it('runs the installed revision command from outside the checkout', () => {
  const temp = temporaryDirectory('installed-cli-');
  try {
    const root = process.cwd();
    const launcher = installCli(root, join(temp.path, 'bin'));
    const revision = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' });
    const result = spawnSync(launcher, ['--version'], { cwd: temp.path, encoding: 'utf8' });
    expect(result.status).toBe(0);
    expect(result.stdout).toBe(revision.stdout);
    expect(result.stderr).toBe('');
    expect(launcher).not.toBe(resolve('bin/i247'));
  } finally { temp.remove(); }
});
