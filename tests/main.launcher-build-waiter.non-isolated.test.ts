import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { lockHash } from '../scripts/build/launcher-state.mjs';
import { sourceLauncherScenario } from './fixtures/launcher/source-checkout.js';

function launchCheckout(binary: string, cwd: string, env: NodeJS.ProcessEnv) {
  const child = spawn(binary, ['--help'], { cwd, env, timeout: 15000 });
  const result = { stdout: '', stderr: '', child, done: once(child, 'close') };
  child.stdout.on('data', data => { result.stdout += String(data); });
  child.stderr.on('data', data => { result.stderr += String(data); });
  return result;
}

it.each([false, true])('concurrent launchers share one completed build (interrupted owner: %s)', async interrupted => {
  const { temp, binary, env } = sourceLauncherScenario();
  const state = join(temp.path, '.state');
  const builds = join(temp.path, 'builds');
  const release = join(temp.path, 'release');
  mkdirSync(state);
  writeFileSync(join(state, 'dependencies-installed.json'), JSON.stringify(lockHash(temp.path)));
  // A stale diagnostic PID can name an unrelated process that is still alive.
  writeFileSync(join(state, 'build.lock'), `${process.pid}\n`);
  writeFileSync(join(temp.path, 'node_modules/typescript/bin/tsc'), `
    const fs = require('node:fs');
    const first = !fs.existsSync('builds');
    fs.appendFileSync('builds', 'build\\n');
    if (first) {
      process.stderr.write('compiler ready\\n');
      const deadline = Date.now() + 10000;
      while (!fs.existsSync('release')) {
        if (Date.now() >= deadline) throw new Error('fixture did not release compiler');
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
      }
    }
    fs.mkdirSync('.i247-build-output');
    fs.copyFileSync('src/main.ts', '.i247-build-output/main.js');
  `);
  const launch = () => launchCheckout(binary, temp.path, env);
  const first = launch();
  const retries: ReturnType<typeof launch>[] = [];
  try {
    const event: unknown[] = await once(first.child.stderr, 'data');
    expect(String(event[0])).toContain('compiler ready');
    if (interrupted) {
      const exit = once(first.child, 'exit');
      first.child.kill('SIGKILL');
      expect(await exit).toEqual([null, 'SIGKILL']);
    }
    retries.push(launch(), launch());
    const reports = await Promise.all(retries.map(retry => once(retry.child.stderr, 'data')));
    for (const [waiting] of reports) {
      expect(String(waiting)).toContain(`last recorded builder PID ${first.child.pid}`);
    }
    expect(readFileSync(builds, 'utf8')).toBe('build\n');
    writeFileSync(release, '');
    if (!interrupted) retries.push(first);
    for (const result of retries) {
      expect((await result.done)[0], result.stderr).toBe(0);
      expect(result.stdout).toBe('started\n');
    }
    expect(readFileSync(builds, 'utf8')).toBe('build\n'.repeat(interrupted ? 2 : 1));
  } finally {
    writeFileSync(release, '');
    first.child.kill();
    for (const retry of retries) retry.child.kill();
    await Promise.all([first.done, ...retries.map(retry => retry.done)]);
    temp.remove();
  }
}, 30000);
