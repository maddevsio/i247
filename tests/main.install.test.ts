import * as child from 'node:child_process';
import { resolve, join } from 'node:path';
import { expect, it } from 'vitest';
import { temporaryDirectory } from './fixtures/temp-directory.js';

it('runs the installed revision command from outside the checkout', () => {
  const temp = temporaryDirectory('installed-cli-');
  try {
    const root = process.cwd();
    const directory = join(temp.path, 'bin');
    const install = child.spawnSync('make', ['install', '-o', 'build', `BINDIR=${directory}`], { cwd: root, encoding: 'utf8', env: { ...process.env, GH_CONFIG_DIR: join(temp.path, 'no-gh-login'), GH_TOKEN: '', GITHUB_TOKEN: '' } });
    expect(install.status, install.stderr).toBe(0);
    const launcher = join(directory, 'i247');
    const revision = child.spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' });
    const result = child.spawnSync(launcher, ['--version'], { cwd: temp.path, encoding: 'utf8' });
    expect(result.status).toBe(0);
    expect(result.stdout).toBe(revision.stdout);
    expect(result.stderr).toBe('');
    expect(launcher).not.toBe(resolve('bin/i247'));
  } finally { temp.remove(); }
});
