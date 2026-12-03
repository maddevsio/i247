import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { lockHash } from '../scripts/build/launcher-state.mjs';
import { acquireLock } from '../src/platform/node-lock.js';
import { sourceLauncherScenario } from './fixtures/launcher/source-checkout.js';

it.each([
  { name: 'matching legacy launcher stamp', receipt: null, changed: false, fail: false, legacy: true },
  { name: 'missing receipt', receipt: null, changed: false, fail: false, legacy: false },
  { name: 'mismatched receipt', receipt: 'old hash', changed: false, fail: false, legacy: false },
  { name: 'lock changes while waiting', receipt: 'old hash', changed: true, fail: false, legacy: false },
  { name: 'failed installation', receipt: 'old hash', changed: false, fail: true, legacy: false },
])('real prepare under a held lock: $name', async scenario => {
  const { temp, binary, env } = sourceLauncherScenario();
  mkdirSync(join(temp.path, '.state'));
  const receipt = join(temp.path, '.state/dependencies-installed.json');
  if (scenario.legacy) writeFileSync(join(temp.path, '.state/launcher-dependencies.json'), JSON.stringify(lockHash(temp.path)));
  if (scenario.receipt !== null) writeFileSync(receipt, JSON.stringify(scenario.receipt));
  const release = acquireLock(join(temp.path, '.state/dependencies.lock.d'))!;
  const child = spawn(binary, ['--help'], { cwd: temp.path, env: { ...env, FAIL_INSTALL: scenario.fail ? '1' : '0' }, timeout: 15000 });
  child.stdin.end();
  let stderr = '';
  let stdout = '';
  let waited = false;
  child.stdout.on('data', data => { stdout += String(data); });
  child.stderr.on('data', data => {
    stderr += String(data);
    if (!(!waited && stderr.includes('waiting on local lock'))) {
      return;
    }

    waited = true;
    if (scenario.changed) writeFileSync(join(temp.path, 'package-lock.json'), '{"changedWhileWaiting":true}');
    release();
  });
  try {
    const event: unknown[] = await once(child, 'close');
    expect(waited, stderr).toBe(true);
    expect(event[0], stderr).toBe(scenario.fail ? 1 : 0);
    expect(readFileSync(join(temp.path, 'installs'), 'utf8')).toBe('install\n');
    expect(stdout).toBe(scenario.fail ? '' : 'started\n');
    if (scenario.fail) {
      expect(existsSync(receipt)).toBe(false);
      expect(existsSync(join(temp.path, 'node_modules/.package-lock.json'))).toBe(false);
    } else {
      expect(JSON.parse(readFileSync(receipt, 'utf8'))).toBe(lockHash(temp.path));
    }
  } finally {
    release();
    child.kill();
    temp.remove();
  }
}, 30000);
