import { spawnSync, type spawn, type SpawnSyncReturns } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

it('installs once for missing or stale dependencies, keeps stdout clean and retries failed installs', () => {
  const temp = temporaryDirectory('setup-make-');
  try {
    for (const directory of ['cli', 'runtime', 'github', 'ci', 'quality', 'platform', 'model']) mkdirSync(join(temp.path, 'src', directory), { recursive: true });
    copyFileSync('Makefile', join(temp.path, 'Makefile'));
    mkdirSync(join(temp.path, 'scripts'));
    mkdirSync(join(temp.path, 'src'), { recursive: true });
    for (const name of ['runtime/cli-command', 'platform/progress-wait', 'platform/command-progress-context', 'platform/command-progress-wait', 'platform/command-progress', 'runtime/progress-process', 'runtime/progress-process-main', 'runtime/install-dependencies', 'runtime/install-dependencies-main', 'github/auth-main', 'github/native', 'github/accounting', 'github/request', 'github/limits', 'github/limits-state', 'platform/storage-path', 'github/limits-policy', 'github/limit-response', 'github/limit-error', 'model/verb-refusal', 'model/time-units', 'model/byte-units', 'github/transport-limits', 'platform/node-lock']) copyFileSync('src/' + name + '.ts', join(temp.path, 'src', name + '.ts'));
    for (const script of ['install-dependencies', 'check-prerequisites']) copyFileSync(`scripts/${script}.sh`, join(temp.path, `scripts/${script}.sh`));
    for (const file of ['package.json', 'package-lock.json']) writeFileSync(join(temp.path, file), '{"type":"module"}');
    const bin = join(temp.path, 'bin');
    mkdirSync(bin);
    installNpmFixture(bin);
    writeFileSync(join(bin, 'node'), `#!/bin/sh\nif [ "$1" = --version ]; then echo v22.13.0; exit 0; fi\nif [ "$1" = --experimental-strip-types ] && [ "$2" != src/ci/ci-runner-main.ts ]; then exec '${join(bin, 'runtime-node')}' "$@"; fi\nif [ "$1" = --import ]; then printf '%s\\n' "$CONFIG" "$RUNTIME" "$REF" "$@"; exit 0; fi\necho harness-output\n`, { mode: 0o755 });
    for (const [tool, banner] of [['git', 'git version 2.36.0'], ['gh', 'gh version 2.45.0']]) {
      writeFileSync(join(bin, tool!), `#!/bin/sh\necho '${banner}'\n`, { mode: 0o755 });
    }
    const run = (args: string[], fail = false) => spawnSync('make', ['-s', '--no-print-directory', ...args], {
      cwd: temp.path, encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, INSTALL_FAIL: fail ? '1' : '0' },
    });
    const args = ['check'];
    const cold = run(args);
    expect(cold.status).toBe(0);
    expect(cold.stdout).toContain('npm-output\n');
    expect(cold.stderr).toContain('npm-output\n');
    expect(cold.stderr).toContain('waiting on npm ci');
    expect(run(['build', 'typecheck']).stderr).toContain('setup: total');
    expect(readFileSync(join(temp.path, 'installs'), 'utf8')).toBe('ci\n');
    expectSourceInstallWiring(run);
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
    expect(run(['setup']).stderr).toContain('npm-output\n');
    expect(readFileSync(join(temp.path, 'installs'), 'utf8')).toBe('ci\n'.repeat(6));
    writeFileSync(join(bin, 'gh'), '#!/bin/sh\necho gh version 2.44.0\n', { mode: 0o755 });
    const unsupported = run(['setup']);
    expect(unsupported.status).toBe(2);
    expect(unsupported.stderr).toContain('gh: found 2.44.0; required >= 2.45.0');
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
    const { checkout, run } = installerBarrierTools(temp, children, spawn);

    const first = checkout('first');

    const installing = run(first, 'auto');

    await installing.signal('npm-barrier-started');

    const waiting = run(first, 'setup');

    await waiting.signal('waiting');

    const other = run(checkout('other'), 'auto');

    await other.signal('npm-barrier-started');

    other.child.stdin.end('release\n');

    expect(await other.done).toBe(0);

    // First checkout remains inside npm while the second completes.
    expect(existsSync(join(first, 'node_modules'))).toBe(false);

    installing.child.stdin.end('release\n');

    expect(await installing.done).toBe(0);

    expect(await waiting.done).toBe(0);

    expect(readFileSync(join(first, 'installs'), 'utf8')).toBe('install\n');


    for (const keepNpmAlive of [false, true]) {
      const cwd = checkout(keepNpmAlive ? 'orphan' : 'killed');
      const owner = run(cwd, 'setup');
      await owner.signal('npm-barrier-started');
      const holder = readFileSync(join(cwd, '.state/dependencies.holder'), 'utf8').trim();
      const npmPid = Number(readFileSync(join(cwd, 'npm-pids'), 'utf8').trim());
      // Review reproduction leaves npm alive by killing only the installer.
      process.kill(keepNpmAlive ? owner.child.pid! : -owner.child.pid!, 'SIGKILL');
      expect(await owner.done).toBe(null);
      const contender = run(cwd, 'auto');
      if (keepNpmAlive) {
        const observed = await Promise.race([
          contender.signal('waiting').then(() => 'backoff'),
          contender.signal('npm-barrier-started').then(() => 'overlapping npm'),
        ]);
        expect(observed).toBe('backoff');
        expect(process.kill(npmPid, 0)).toBe(true);
        expect(readFileSync(join(cwd, 'installs'), 'utf8')).toBe('install\n');
        expect(readFileSync(join(cwd, 'npm-pids'), 'utf8').trim()).toBe(String(npmPid));
        expect(existsSync(join(cwd, '.state/dependencies.lock.d'))).toBe(true);
        writeFileSync(join(cwd, 'release'), 'finish surviving npm');
      }
      await contender.signal('npm-barrier-started');
      expect(contender.stderr()).toContain(`holder ${holder} stopped; recovering stale install`);
      contender.child.stdin.end('release\n');
      expect(await contender.done).toBe(0);
      expect(readFileSync(join(cwd, 'installs'), 'utf8')).toBe('install\ninstall\n');
      for (const path of ['.state/dependencies.holder', '.state/dependencies.lock.d']) expect(existsSync(join(cwd, path))).toBe(false);
    }
  } finally {
    for (const child of children) {
      try { process.kill(-child.pid!, 'SIGKILL'); } catch { /* Already exited. */ }
    }
    temp.remove();
  }
}, 30000);

type BarrierSpawn = typeof spawn;

function installerBarrierTools(temp: ReturnType<typeof temporaryDirectory>, children: ReturnType<BarrierSpawn>[], spawn: BarrierSpawn) {

  const bin = join(temp.path, 'bin');

  mkdirSync(bin);

  copyFileSync(process.execPath, join(bin, 'node'));
  writeFileSync(join(bin, 'npm'), `
const fs = require('node:fs');
const complete = () => { watcher.close(); fs.mkdirSync('node_modules', { recursive: true }); process.exit(0); };
const watcher = fs.watch('.', (_event, file) => { if (file === 'release') complete(); });
fs.appendFileSync('npm-pids', String(process.pid) + '\\n');
fs.appendFileSync('installs', 'install\\n');
process.stderr.write('npm-barrier-started\\n');
process.stdin.once('data', complete);
`, { mode: 0o755 });

  const checkout = (name: string) => {
    const cwd = join(temp.path, name);
    mkdirSync(cwd);
    for (const file of ['package.json', 'package-lock.json']) writeFileSync(join(cwd, file), '{}');
    return cwd;
  };

  const run = (cwd: string, mode: string) => {
    const child = spawn(join(bin, 'node'), ['--experimental-strip-types', '--disable-warning=ExperimentalWarning',
      '--import', 'data:text/javascript,' + encodeURIComponent("const wait = Atomics.wait; Atomics.wait = (...args) => { process.stderr.write('waiting\\n'); return wait(...args); };"),
      join(process.cwd(), 'src/runtime/install-dependencies-main.ts'), mode], {
      cwd, detached: true, env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
    });
    children.push(child);
    let stderr = '';
    child.stderr.on('data', (data: Buffer) => { stderr += data.toString(); });
    const done = new Promise<number | null>(resolve => { child.on('exit', resolve); });
    const signal = (value: string) => new Promise<void>(resolve => {
      const observe = () => {
        if (!stderr.includes(value)) {
          return;
        }

        child.stderr.off('data', observe); resolve();
      };
      child.stderr.on('data', observe);
      observe();
    });
    return { child, done, signal, stderr: () => stderr };
  };
  return { checkout, run };
}

it('lists repository entry points with make help', () => {
  const result = spawnSync('make', ['-s', 'help'], { encoding: 'utf8' });
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).toContain('make setup | check');
  expect(result.stdout).toContain('i247 --help');
});

function expectSourceInstallWiring(run: (args: string[]) => SpawnSyncReturns<string>) {
  const source = run(['install-from-source', 'CONFIG=previous config.yaml', 'RUNTIME=runtime copy', 'REF=pinned-sha']);
  const legacy = run(['update-from-source', 'CONFIG=previous config.yaml', 'RUNTIME=runtime copy', 'REF=pinned-sha']);
  expect(legacy.stdout).toBe(source.stdout);
  expect(source.status, source.stderr).toBe(0);
  expect(source.stdout).toContain('previous config.yaml\nruntime copy\npinned-sha\n--import\ntsx\n');
  expect(source.stdout).toContain('updateRuntime("install-from-source"');
  expect(run(['update-from-source', 'CONFIG=', 'RUNTIME=runtime copy', 'REF=pinned-sha']).status).toBe(2);
}

function installNpmFixture(bin: string) {
    copyFileSync(process.execPath, join(bin, 'runtime-node'));
    writeFileSync(join(bin, 'npm'), `#!${process.execPath}
import fs from 'node:fs';
console.log('npm-output');
if (process.argv[2] !== 'ci') process.exit(0);
fs.appendFileSync('installs', process.argv.slice(2).join(' ') + '\\n');
if (process.env.INSTALL_FAIL === '1') process.exit(1);
fs.mkdirSync('node_modules', { recursive: true });
`, { mode: 0o755 });
}
