import { expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, symlinkSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { stringify } from 'yaml';
import { activateRuntime } from '../../src/runtime/verified-runtime.js';
import { schedulerLockState } from '../../src/schedules/schedule-ownership.js';
import { scheduleStatus } from '../../src/schedules/schedule-observations.js';
import { scheduleInstallation } from '../fixtures/schedule-fixture.js';

function publish(root: string, sha: string) {
  return activateRuntime(root, release => {
    for (const directory of ['bin', 'dist', 'scripts/build']) {
      cpSync(directory, join(release, directory), { recursive: true, filter: path => path !== 'bin/i247' });
    }
    writeFileSync(join(release, 'package.json'), '{"name":"i247","version":"0.1.0","type":"module"}');
    writeFileSync(join(release, 'dist/release.json'), JSON.stringify({ sha }));
    symlinkSync('i247.mjs', join(release, 'bin/i247'));
    return 'Controlled verified release';
  }, () => {});
}

function start(root: string, config: string) {
  const launcher = join(root, 'bin/i247');
  const child = spawn(launcher, ['schedule', 'loop', '--config', config, '--format', 'json', '--tick-seconds', '1'], {
    stdio: ['ignore', 'pipe', 'pipe'], timeout: 10_000, env: { ...process.env, NODE_OPTIONS: '' },
  });
  const exit: Promise<unknown[]> = once(child, 'exit');
  const diagnostics: string[] = [];
  child.stderr.setEncoding('utf8').on('data', (data: string) => diagnostics.push(data));
  const pass = Promise.race([
    once(child.stdout, 'data').then((result: unknown[]) => String(result[0])),
    exit.then(() => { throw new Error(diagnostics.join('') || 'Scheduler exited before its first pass'); }),
  ]);
  return { child, exit, pass, diagnostics };
}

it('exits non-zero after installed activation and runs the replacement on the new SHA via the stable launcher', async () => {
  const s = scheduleInstallation(), root = join(s.temp.path, 'runtime');
  const oldSha = 'a'.repeat(40), newSha = 'b'.repeat(40);
  s.config.scheduling = { command: ['unused'], alias: 'fixture', schedules: {}, threads: {} };
  writeFileSync(s.file, stringify(s.config));
  symlinkSync(resolve('node_modules'), join(s.temp.path, 'node_modules'), 'dir');
  expect(publish(root, oldSha)).toBe(false);
  const old = start(root, s.file);
  try {
    expect(await old.pass).toMatch(/"kind":\s*"schedule"/);
    expect(scheduleStatus(s.config).loop.observation?.sha).toBe(oldSha);
    expect(publish(root, newSha)).toBe(true);
    const [code] = await old.exit;
    expect(code).toBe(1);
    expect(old.diagnostics.join('')).toContain(`active runtime is ${newSha}`);
    expect(schedulerLockState(s.config)).toBe('free');
  } finally { old.child.kill(); await old.exit; }

  const replacement = start(root, s.file);
  try {
    expect(await replacement.pass).toMatch(/"kind":\s*"schedule"/);
    expect(scheduleStatus(s.config).loop.observation?.sha).toBe(newSha);
    expect(scheduleStatus(s.config).loop.observation?.firstSuccess).toBeDefined();
  } finally { replacement.child.kill('SIGTERM'); await replacement.exit; }
  expect(schedulerLockState(s.config)).toBe('free');
}, 25_000);
