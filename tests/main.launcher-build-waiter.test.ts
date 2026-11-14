import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { lockHash } from '../bin/launcher-state.mjs';
import { sourceLauncherScenario } from './fixtures/launcher/source-checkout.js';

it('two concurrent launchers share one build and both execute fresh output', async () => {
  const { temp, binary, env } = sourceLauncherScenario();
  mkdirSync(join(temp.path, '.state'));
  writeFileSync(join(temp.path, '.state/dependencies-installed.json'), JSON.stringify(lockHash(temp.path)));
  writeFileSync(join(temp.path, 'node_modules/typescript/bin/tsc'), `
    const fs = require('node:fs');
    fs.appendFileSync('builds', 'build\\n');
    process.stderr.write('compiler ready\\n');
    while (!fs.existsSync('release')) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
    fs.mkdirSync('.i247-build-output');
    fs.copyFileSync('src/main.ts', '.i247-build-output/main.js');
  `);
  const first = spawn(binary, ['--help'], { cwd: temp.path, env, timeout: 15000 });
  const firstDone = once(first, 'close');
  let firstOutput = '';
  first.stdout.on('data', data => { firstOutput += String(data); });
  const [ready] = await once(first.stderr, 'data');
  expect(String(ready)).toContain('compiler ready');
  const second = spawn(binary, ['--help'], { cwd: temp.path, env, timeout: 15000 });
  let stderr = '';
  let secondOutput = '';
  second.stdout.on('data', data => { secondOutput += String(data); });
  second.stderr.on('data', data => {
    stderr += String(data);
    if (stderr.includes('build: waiting on')) writeFileSync(join(temp.path, 'release'), '');
  });
  try {
    const [firstResult, secondResult] = await Promise.all([firstDone, once(second, 'close')]);
    expect(firstResult[0]).toBe(0);
    expect(secondResult[0], stderr).toBe(0);
    expect(firstOutput).toBe('started\n');
    expect(secondOutput).toBe('started\n');
    expect(stderr.match(/build: waiting on/g)).toHaveLength(1);
    expect(stderr).not.toContain('EEXIST');
    expect(readFileSync(join(temp.path, 'builds'), 'utf8')).toBe('build\n');
  } finally {
    first.kill();
    second.kill();
    temp.remove();
  }
}, 30000);
