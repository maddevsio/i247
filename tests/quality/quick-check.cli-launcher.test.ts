import { spawnSync } from 'node:child_process';
import { cpSync, copyFileSync, mkdirSync, symlinkSync, writeFileSync, readFileSync, rmSync, utimesSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

it('launches packaged dist from another cwd and npm-style symlinks, preserving literal arguments', () => {
  const temp = launcherScenario();
  try {
    mkdirSync(join(temp.path, 'dist'));
    writeFileSync(join(temp.path, 'dist/main.js'), 'process.stdout.write(JSON.stringify({ cwd: process.cwd(), args: process.argv.slice(2), launcher: process.env.I247_INVOKED_LAUNCHER }));');
    const link = join(temp.path, 'installed');
    symlinkSync(join(temp.path, 'bin/i247'), link);
    const result = spawnSync(link, ['task-result', '--summary', '$HOME `literal` $(value X)'], { encoding: 'utf8', cwd: '/tmp' });
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({ cwd: '/tmp', launcher: link, args: ['--default-config', join(temp.path, 'config/i247.yaml'), 'task-result', '--summary', '$HOME `literal` $(value X)'] });
    rmSync(join(temp.path, 'dist/main.js'));
    expect(spawnSync(link, [], { encoding: 'utf8' }).status).toBe(1);
  } finally { temp.remove(); }
}, 30000);

it('forces initial admission despite a future stale marker, then checks lock changes and installation failures', () => {
  const temp = launcherScenario();
  try {
    for (const name of ['cli/command-progress-context', 'cli/command-progress-wait', 'cli/command-progress', 'runtime/progress-process', 'runtime/progress-process-main', 'runtime/install-dependencies', 'runtime/install-dependencies-main', 'runtime/node-lock']) {
      mkdirSync(join(temp.path, 'src', name.split('/')[0]), { recursive: true });
      copyFileSync(`src/${name}.ts`, join(temp.path, `src/${name}.ts`));
    }
    mkdirSync(join(temp.path, '.git'));
    writeFileSync(join(temp.path, 'package-lock.json'), '{}');
    writeFileSync(join(temp.path, 'src/main.ts'), "process.stdout.write('started\\n');");
    writeFileSync(join(temp.path, 'bin/git'), '#!/bin/sh\ncase "$1" in\nrev-parse) echo aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa;;\ndiff) cat src/main.ts;;\nesac\n', { mode: 0o755 });
    writeFileSync(join(temp.path, 'compiler.cjs'), "const fs = require('node:fs'); fs.mkdirSync('.i247-build-output', { recursive: true }); fs.copyFileSync('src/main.ts', '.i247-build-output/main.js');");
    writeFileSync(join(temp.path, 'bin/npm'), '#!/bin/sh\necho install >> installs\nif [ "$FAIL_INSTALL" = 1 ]; then exit 7; fi\nmkdir -p node_modules/typescript/bin\ncp compiler.cjs node_modules/typescript/bin/tsc\n', { mode: 0o755 });
    mkdirSync(join(temp.path, 'node_modules/typescript/bin'), { recursive: true });
    writeFileSync(join(temp.path, 'node_modules/typescript/bin/tsc'), 'throw new Error("stale dependency tree executed");');
    const marker = join(temp.path, 'node_modules/.package-lock.json');
    writeFileSync(marker, '{"stale":true}');
    const future = new Date(Date.now() + 60000);
    utimesSync(marker, future, future);
    const run = (fail = false) => spawnSync(join(temp.path, 'bin/i247'), ['--help'], {
      encoding: 'utf8', env: { ...process.env, PATH: `${temp.path}/bin:${process.env.PATH}`, FAIL_INSTALL: fail ? '1' : '0' },
    });
    const first = run();
    expect(first.stdout, first.stderr).toBe('started\n');
    expect(run().stderr).toBe('');
    expect(readFileSync(join(temp.path, 'installs'), 'utf8')).toBe('install\n');
    writeFileSync(join(temp.path, 'src/main.ts'), "process.stdout.write('edited\\n');");
    expect(run().stdout).toBe('edited\n');
    writeFileSync(join(temp.path, 'package-lock.json'), '{"changed":true}');
    expect(run().stdout).toBe('edited\n');
    expect(readFileSync(join(temp.path, 'installs'), 'utf8')).toBe('install\ninstall\n');
    rmSync(join(temp.path, 'node_modules'), { recursive: true });
    const failed = run(true);
    expect(failed.status).toBe(1);
    expect(failed.stdout).toBe('');
    expect(run().stdout).toBe('edited\n');
  } finally { temp.remove(); }
}, 30000);

function launcherScenario() {
  const temp = temporaryDirectory('cli-launcher-');
  cpSync(resolve('bin'), join(temp.path, 'bin'), { recursive: true, verbatimSymlinks: true });
  writeFileSync(join(temp.path, 'package.json'), '{"type":"module"}');
  return temp;
}
