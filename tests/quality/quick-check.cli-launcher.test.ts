import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, symlinkSync, writeFileSync, readFileSync, rmSync, utimesSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

it('launches current source from another cwd and npm-style symlinks, preserving literal arguments', () => {
  const temp = launcherScenario();
  try {
    writeFileSync(join(temp.path, 'scripts/install-dependencies.sh'), 'test "$PWD" = "' + temp.path + '"\n');
    symlinkSync(resolve('node_modules'), join(temp.path, 'node_modules'));
    writeFileSync(join(temp.path, 'src/main.ts'), 'process.stdout.write(JSON.stringify({ cwd: process.cwd(), args: process.argv.slice(2), launcher: process.env.I247_INVOKED_LAUNCHER }));');
    const link = join(temp.path, 'installed');
    symlinkSync(join(temp.path, 'bin/i247'), link);
    const result = spawnSync(link, ['task-result', '--summary', '$HOME `literal` $(value X)'], { encoding: 'utf8', cwd: '/tmp' });
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({ cwd: '/tmp', launcher: link, args: ['--default-config', join(temp.path, 'config/i247.yaml'), 'task-result', '--summary', '$HOME `literal` $(value X)'] });
    writeFileSync(join(temp.path, 'scripts/install-dependencies.sh'), 'exit 7\n');
    expect(spawnSync(link, [], { encoding: 'utf8' }).status).toBe(7);
  } finally { temp.remove(); }
}, 30000);

it('installs missing and stale dependencies before CLI startup and refuses startup after failed installation', () => {
  const temp = launcherScenario();
  try {
    for (const name of ['cli/command-progress-context', 'cli/command-progress-wait', 'cli/command-progress', 'runtime/progress-process', 'runtime/progress-process-main', 'runtime/install-dependencies', 'runtime/install-dependencies-main', 'runtime/node-lock']) copyFileSync(`src/${name}.ts`, join(temp.path, `src/${name}.ts`));
    copyFileSync('scripts/install-dependencies.sh', join(temp.path, 'scripts/install-dependencies.sh'));
    for (const name of ['package.json', 'package-lock.json']) writeFileSync(join(temp.path, name), '{"type":"module"}');
    writeFileSync(join(temp.path, 'src/main.ts'), "process.stdout.write('started\\n');");
    writeFileSync(join(temp.path, 'bin/npm'), `#!/bin/sh
printf 'install\\n' >> installs
if [ "$FAIL_INSTALL" = 1 ]; then exit 7; fi
mkdir -p node_modules
rm -f node_modules/tsx
ln -s '${resolve('node_modules/tsx')}' node_modules/tsx
`, { mode: 0o755 });
    const run = (fail = false) => spawnSync(join(temp.path, 'bin/i247'), ['--help'], {
      encoding: 'utf8', env: { ...process.env, PATH: `${temp.path}/bin:${process.env.PATH}`, FAIL_INSTALL: fail ? '1' : '0' },
    });
    expect(run().stdout).toBe('started\n');
    expect(run().stderr).toContain('setup: total');
    expect(readFileSync(join(temp.path, 'installs'), 'utf8')).toBe('install\n');
    utimesSync(join(temp.path, 'node_modules/.package-lock.json'), 1, 1);
    expect(run().stdout).toBe('started\n');
    expect(readFileSync(join(temp.path, 'installs'), 'utf8')).toBe('install\ninstall\n');
    rmSync(join(temp.path, 'node_modules'), { recursive: true });
    const failed = run(true);
    expect(failed.status).toBe(1);
    expect(failed.stdout).toBe('');
    expect(run().stdout).toBe('started\n');
  } finally { temp.remove(); }
}, 30000);

function launcherScenario() {
  const temp = temporaryDirectory('cli-launcher-');
  for (const dir of ['bin', 'scripts', 'src']) mkdirSync(join(temp.path, dir));
  for (const directory of ['cli', 'runtime', 'github', 'ci', 'quality']) mkdirSync(join(temp.path, 'src', directory), { recursive: true });
  copyFileSync('bin/i247', join(temp.path, 'bin/i247'));
  return temp;
}
