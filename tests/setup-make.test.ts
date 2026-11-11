import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { temporaryDirectory } from './temp-directory.js';

it('installs once for missing or stale dependencies, keeps stdout clean and retries failed installs', () => {
  const temp = temporaryDirectory('setup-make-');
  try {
    copyFileSync('Makefile', join(temp.path, 'Makefile'));
    mkdirSync(join(temp.path, 'scripts'));
    copyFileSync('scripts/install-dependencies.sh', join(temp.path, 'scripts/install-dependencies.sh'));
    for (const file of ['package.json', 'package-lock.json']) writeFileSync(join(temp.path, file), '{}');
    const bin = join(temp.path, 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'npm'), '#!/bin/sh\necho "$*" >> installs\necho npm-output\nif [ "$INSTALL_FAIL" = 1 ]; then exit 1; fi\nmkdir -p node_modules\n', { mode: 0o755 });
    writeFileSync(join(bin, 'node'), '#!/bin/sh\necho harness-output\n', { mode: 0o755 });
    const run = (args: string[], fail = false) => spawnSync('make', ['-s', '--no-print-directory', ...args], {
      cwd: temp.path, encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, INSTALL_FAIL: fail ? '1' : '0' },
    });
    const args = ['briefing', 'ROLE=implementer', 'PROJECT=sample'];
    const cold = run(args);
    expect(cold.status).toBe(0);
    expect(cold.stdout).toBe('harness-output\n');
    expect(cold.stderr).toBe('Installing locked dependencies (missing or stale node_modules).\nnpm-output\n');
    expect(run(['help', 'capacity']).stderr).toBe('');
    expect(readFileSync(join(temp.path, 'installs'), 'utf8')).toBe('ci\n');
    const marker = join(temp.path, 'node_modules/.package-lock.json');
    for (const file of ['package-lock.json', 'package.json']) {
      for (const input of ['package.json', 'package-lock.json']) utimesSync(join(temp.path, input), 1, 1);
      utimesSync(marker, 2, 2);
      utimesSync(join(temp.path, file), 3, 3);
      const stale = run(args);
      expect(stale.status).toBe(0);
      expect(stale.stderr).toContain('Installing locked dependencies');
      // Both manifest inputs must be actual prerequisites.
      expect(run(['node_modules/.package-lock.json']).status).toBe(0);
    }
    rmSync(join(temp.path, 'node_modules'), { recursive: true });
    expect(run(args, true).status).not.toBe(0);
    expect(existsSync(marker)).toBe(false);
    expect(run(args).status).toBe(0);
    expect(run(['setup']).stderr).toBe('npm-output\n');
    expect(readFileSync(join(temp.path, 'installs'), 'utf8')).toBe('ci\n'.repeat(6));
    rmSync(join(temp.path, 'node_modules'), { recursive: true });
    expect(run(['ci-check', 'PHASE=identity']).stderr).toBe('');
    expect(existsSync(marker)).toBe(false);
  } finally { temp.remove(); }
});

it('waits for a checkout install, recovers abandoned holders and keeps checkout locks independent', async () => {
  const { spawn } = await import('node:child_process');
  const temp = temporaryDirectory('install-lock-');
  try {
    mkdirSync(join(temp.path, '.state'));
    mkdirSync(join(temp.path, 'bin'));
    writeFileSync(join(temp.path, 'package.json'), '{}');
    writeFileSync(join(temp.path, 'package-lock.json'), '{}');
    writeFileSync(join(temp.path, '.state/dependencies.holder'), '12345');
    writeFileSync(join(temp.path, 'bin/npm'), '#!/bin/sh\necho install >> installs\nsleep 0.2\nmkdir -p node_modules\n', { mode: 0o755 });
    const script = join(process.cwd(), 'scripts/install-dependencies.sh');
    const run = (mode: string, cwd = temp.path) => new Promise<string>((resolve, reject) => {
      const child = spawn('sh', [script, mode], { cwd, env: { ...process.env, PATH: `${temp.path}/bin:${process.env.PATH}` } });
      let stderr = '';
      child.stderr.on('data', (data: Buffer) => { stderr += data.toString(); });
      child.on('error', reject);
      child.on('exit', (code) => { if (code === 0) resolve(stderr); else reject(new Error(stderr)); });
    });
    const other = join(temp.path, 'other-checkout');
    mkdirSync(other);
    for (const file of ['package.json', 'package-lock.json']) copyFileSync(join(temp.path, file), join(other, file));
    const results = await Promise.all([run('setup'), run('auto'), run('auto', other)]);
    expect(readFileSync(join(other, 'installs'), 'utf8')).toBe('install\n');
    expect(results.join('')).toContain('holder 12345 stopped; recovering stale install');
    expect(readFileSync(join(temp.path, 'installs'), 'utf8')).toBe('install\n');
    expect(existsSync(join(temp.path, '.state/dependencies.holder'))).toBe(false);
    expect(await run('auto')).toBe('');
  } finally { temp.remove(); }
});
