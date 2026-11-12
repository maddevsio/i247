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
    mkdirSync(join(temp.path, 'src'));
    for (const name of ['install-dependencies', 'install-dependencies-main', 'node-lock']) copyFileSync('src/' + name + '.ts', join(temp.path, 'src', name + '.ts'));
    copyFileSync('scripts/install-dependencies.sh', join(temp.path, 'scripts/install-dependencies.sh'));
    for (const file of ['package.json', 'package-lock.json']) writeFileSync(join(temp.path, file), '{"type":"module"}');
    const bin = join(temp.path, 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'npm'), '#!/bin/sh\necho "$*" >> installs\necho npm-output\nif [ "$INSTALL_FAIL" = 1 ]; then exit 1; fi\nmkdir -p node_modules\n', { mode: 0o755 });
    writeFileSync(join(bin, 'node'), `#!/bin/sh\nif [ "$1" = --experimental-strip-types ] && [ "$2" != src/ci-runner-main.ts ]; then exec '${process.execPath}' "$@"; fi\necho harness-output\n`, { mode: 0o755 });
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
}, 30000);

it('coordinates waiting setup, independent checkouts and killed-holder recovery through explicit barriers', async () => {
  const { spawn } = await import('node:child_process');
  const temp = temporaryDirectory('install-lock-');
  const children: ReturnType<typeof spawn>[] = [];
  try {
    const bin = join(temp.path, 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'npm'), `#!${process.execPath}
const fs = require('node:fs');
const complete = () => { watcher.close(); fs.mkdirSync('node_modules', { recursive: true }); process.exit(0); };
const watcher = fs.watch('.', (_event, file) => { if (file === 'release') complete(); });
fs.appendFileSync('npm-pids', String(process.pid) + '\\n');
fs.appendFileSync('installs', 'install\\n');
process.stderr.write('started\\n');
process.stdin.once('data', complete);
`, { mode: 0o755 });
    const checkout = (name: string) => {
      const cwd = join(temp.path, name);
      mkdirSync(cwd);
      for (const file of ['package.json', 'package-lock.json']) writeFileSync(join(cwd, file), '{}');
      return cwd;
    };
    const run = (cwd: string, mode: string) => {
      const child = spawn(process.execPath, ['--experimental-strip-types', '--disable-warning=ExperimentalWarning',
        '--import', 'data:text/javascript,' + encodeURIComponent("const wait = Atomics.wait; Atomics.wait = (...args) => { process.stderr.write('waiting\\n'); return wait(...args); };"),
        join(process.cwd(), 'src/install-dependencies-main.ts'), mode], {
        cwd, detached: true, env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
      });
      children.push(child);
      let stderr = '';
      child.stderr.on('data', (data: Buffer) => { stderr += data.toString(); });
      const done = new Promise<number | null>(resolve => { child.on('exit', resolve); });
      const signal = (value: string) => new Promise<void>(resolve => {
        const observe = () => {
          if (stderr.includes(value)) { child.stderr.off('data', observe); resolve(); }
        };
        child.stderr.on('data', observe);
        observe();
      });
      return { child, done, signal, stderr: () => stderr };
    };
    const first = checkout('first');
    const installing = run(first, 'auto');
    await installing.signal('started');
    const waiting = run(first, 'setup');
    await waiting.signal('waiting');
    const other = run(checkout('other'), 'auto');
    await other.signal('started');
    other.child.stdin.end('release\n');
    expect(await other.done).toBe(0);
    // First checkout remains inside npm while the second completes.
    expect(existsSync(join(first, 'node_modules'))).toBe(false);
    installing.child.stdin.end('release\n');
    expect(await installing.done).toBe(0);
    expect(await waiting.done).toBe(0);
    expect(readFileSync(join(first, 'installs'), 'utf8')).toBe('install\n');

    const killed = checkout('killed');
    const abandoned = run(killed, 'setup');
    await abandoned.signal('started');
    const holder = readFileSync(join(killed, '.state/dependencies.holder'), 'utf8').trim();
    process.kill(-abandoned.child.pid!, 'SIGKILL');
    expect(await abandoned.done).toBe(null);
    const recovered = run(killed, 'auto');
    await recovered.signal('started');
    expect(recovered.stderr()).toContain(`holder ${holder} stopped; recovering stale install`);
    recovered.child.stdin.end('release\n');
    expect(await recovered.done).toBe(0);
    expect(existsSync(join(killed, '.state/dependencies.holder'))).toBe(false);
    expect(readFileSync(join(killed, 'installs'), 'utf8')).toBe('install\ninstall\n');

    // Review reproduction: kill only the installer, keeping its npm child alive.
    const orphan = checkout('orphan');
    const owner = run(orphan, 'setup');
    await owner.signal('started');
    const npmPid = Number(readFileSync(join(orphan, 'npm-pids'), 'utf8').trim());
    process.kill(owner.child.pid!, 'SIGKILL');
    expect(await owner.done).toBe(null);
    expect(process.kill(npmPid, 0)).toBe(true);
    const contender = run(orphan, 'auto');
    const observed = await Promise.race([
      contender.signal('waiting').then(() => 'backoff'),
      contender.signal('started').then(() => 'overlapping npm'),
    ]);
    expect(observed).toBe('backoff');
    expect(process.kill(npmPid, 0)).toBe(true);
    expect(readFileSync(join(orphan, 'installs'), 'utf8')).toBe('install\n');
    expect(readFileSync(join(orphan, 'npm-pids'), 'utf8').trim()).toBe(String(npmPid));
    expect(existsSync(join(orphan, '.state/dependencies.lock.d'))).toBe(true);
    writeFileSync(join(orphan, 'release'), 'finish surviving npm');
    await contender.signal('started');
    expect(contender.stderr()).toContain('recovering stale install');
    contender.child.stdin.end('release\n');
    expect(await contender.done).toBe(0);
    expect(readFileSync(join(orphan, 'installs'), 'utf8')).toBe('install\ninstall\n');
    expect(existsSync(join(orphan, '.state/dependencies.lock.d'))).toBe(false);
  } finally {
    for (const child of children) {
      try { process.kill(-child.pid!, 'SIGKILL'); } catch { /* Already exited. */ }
    }
    temp.remove();
  }
}, 30000);
