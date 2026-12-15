import { mkdirSync, rmdirSync, writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { runCli } from '../../src/cli/cli.js';
import { schedulingSchema } from '../../src/config/schedule-config.js';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';
import { scheduleLoopReporter } from '../../src/schedules/schedule-loop-observation.js';
import { schedulerOwnership } from '../../src/schedules/schedule-ownership.js';
import { renameRoles } from '../fixtures/role-capability-fixture.js';
import { scheduleInstallation, schedulePair } from '../fixtures/schedule-fixture.js';

it('shares one loop diagnostic for status, sense and the configured briefing audience', async () => {
  const s = scheduleInstallation();
  renameRoles(s.config, { implementer: 'observer' });
  s.config.context.entry = 'README.md';
  writeFileSync(s.config.root + '/README.md', '# Scheduler fixture\n');
  s.config.sensors = { 'schedule-health': sensorConfigSchema.parse({ audience: ['observer'] }) };
  s.config.scheduling = schedulingSchema.parse({ command: ['unused'], schedules: { digest: schedulePair('coordinator', ['observer'], 'threshold').digest } });
  writeFileSync(s.file, JSON.stringify(s.config));
  const run = async (...args: string[]) => {
    let output = '';
    await runCli([...args, '--config', s.file, '--quiet'], text => { output += text; });
    return output;
  };
  const status = ['schedule', 'status'], sense = ['sense', '--sensor', 'schedule-health', '--role', 'observer'];
  const launch = `i247 schedule loop --config '${s.file}'`;
  for (const args of [status, sense, ['briefing', '--role', 'observer']]) {
    const output = await run(...args);
    expect(output.split(launch)).toHaveLength(2);
    expect(output).toContain(`i247 Scheduler stopped · start with ${launch}`);
  }
  expect(await run('briefing', '--role', 'reviewer')).not.toContain(launch);

  const lock = s.config.root + '/.state/schedule-loop.lock';
  mkdirSync(lock, { recursive: true });
  expect(await run(...status)).toBe('i247 Scheduler unavailable · inspect local lock and installation state\n');
  rmdirSync(lock);
  const release = schedulerOwnership(s.config, true, false);
  try {
    expect(await run(...status)).toBe('i247 Scheduler running · 1 schedule enabled\n');
    expect(await run(...sense)).toContain('i247 Scheduler running');
    const legacy = scheduleLoopReporter(s.config, undefined, false)!;
    expect(await run(...status)).toContain('running SHA unknown');
    legacy.close();
    const sha = 'a'.repeat(40);
    const observed = scheduleLoopReporter(s.config, { sha, root: s.temp.path }, true)!;
    observed.failed(new Error('temporary pass error'));
    observed.failed(new Error('latest pass error'));
    expect(await run(...status)).toMatch(/2 consecutive time.*latest pass error/);
    observed.succeeded();
    expect(await run(...status)).toContain(`running SHA ${sha}`);
    expect(await run(...status)).toContain('First successful pass at');
    observed.close();
  } finally { release(); }
  s.config.scheduling.schedules.digest.enabled = false;
  writeFileSync(s.file, JSON.stringify(s.config));
  expect(await run(...status)).toBe('i247 Scheduler idle · 0 schedules enabled\n');
});
