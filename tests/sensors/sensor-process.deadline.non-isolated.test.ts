import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { expect, it } from 'vitest';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';
import { schedulingSchema } from '../../src/config/schedule-config.js';
import { registerBinding } from '../../src/config/state/bindings.js';
import { processInstance } from '../../src/platform/process-instance.js';
import { initializedInstallation } from '../fixtures/configuration/state-installation.js';

it('stops the configured metadata child when a bounded thread observation expires', async () => {
  const fixture = initializedInstallation();
  const { config, file, temp } = fixture;
  const stub = temp.path + '/metadata.cjs', started = temp.path + '/started', finished = temp.path + '/finished';
  writeFileSync(stub, `const fs = require('node:fs');
fs.writeFileSync(${JSON.stringify(started)}, String(process.pid));
setTimeout(() => fs.writeFileSync(${JSON.stringify(finished)}, 'completed'), 3000);`);
  config.scheduling = schedulingSchema.parse({ command: [process.execPath, stub], schedules: {} });
  config.sensors = { 'thread-observation': sensorConfigSchema.parse({ audience: ['coordinator'], timeoutMs: 1800 }) };
  registerBinding(config, 'coordinator', 'actual-thread', 'Fixture host readback');
  writeFileSync(file, JSON.stringify(config));
  const report: unknown = JSON.parse(execFileSync(process.execPath,
    ['dist/main.js', 'sense', '--sensor', 'thread-observation', '--role', 'coordinator', '--config', file, '--format', 'json', '--quiet'],
    { encoding: 'utf8', timeout: 10000 }));
  expect(report).toMatchObject({ sensors: [{ status: 'observed', actNow: null,
    data: { observation: { queue: { queuedCount: null, runtime: null } } } }] });
  const pid = Number(readFileSync(started, 'utf8'));
  try {
    // The normal completion marker is later than the worker budget, even if startup is slow.
    await delay(3000);
    expect(existsSync(finished)).toBe(false);
    expect(processInstance(pid).state).not.toBe('running');
  } finally {
    if (processInstance(pid).state === 'running') process.kill(pid, 'SIGKILL');
  }
}, 15000);
