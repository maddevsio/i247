import { spawnSync } from 'node:child_process';
import { mkdirSync, symlinkSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { packageLauncherScenario, sourceLauncherScenario } from '../fixtures/launcher/source-checkout.js';

it('launches packaged dist from another cwd and npm-style symlinks, preserving literal arguments', () => {
  const temp = packageLauncherScenario();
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
  const { temp, binary, env } = sourceLauncherScenario();
  try {
    const run = (fail = false) => spawnSync(binary, ['--help'], {
      encoding: 'utf8', env: { ...env, FAIL_INSTALL: fail ? '1' : '0' },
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
    expect(() => readFileSync(join(temp.path, '.state/dependencies-installed.json'))).toThrow(/ENOENT/);
    expect(run().stdout).toBe('edited\n');
  } finally { temp.remove(); }
}, 30000);
