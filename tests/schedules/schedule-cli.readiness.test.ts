import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { runCli } from '../../src/cli/cli.js';
import { schedulingSchema } from '../../src/config/schedule-config.js';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';
import { schedulerOwnership } from '../../src/schedules/schedule-ownership.js';
import { renameRoles } from '../fixtures/role-capability-fixture.js';
import { scheduleInstallation, schedulePair } from '../fixtures/schedule-fixture.js';

it('shares launch and unknown-owner hints with schedule status, sense and the configured briefing audience', async () => {
  const s = scheduleInstallation();
  renameRoles(s.config, { implementer: 'observer' });
  s.config.context.entry = 'README.md';
  writeFileSync(s.config.root + '/README.md', '# Scheduler fixture\n');
  s.config.sensors = { 'schedule-health': sensorConfigSchema.parse({ audience: ['supervisor', 'coordinator', 'observer'] }) };
  s.config.scheduling = schedulingSchema.parse({ command: ['unused'], schedules: schedulePair('coordinator', ['observer'], 'threshold') });
  writeFileSync(s.file, JSON.stringify(s.config));
  const run = async (...args: string[]) => {
    let output = '';
    await runCli([...args, '--config', s.file, '--project', s.config.id, '--quiet'], text => { output += text; });
    return output;
  };
  const commands = [['schedule', 'status'], ['sense', '--sensor', 'schedule-health', '--role', 'observer'],
    ...['supervisor', 'coordinator', 'observer'].map(role => ['briefing', '--role', role])];
  const launch = `i247 schedule loop --project ${s.config.id} --config '${s.file}'`;
  for (const args of commands) expect(await run(...args)).toContain(`Scheduler is not running. Start it with ${launch}`);
  expect(await run('briefing', '--role', 'reviewer')).not.toContain(launch);
  expect(await run('briefing', '--role', 'observer', '--section', 'scheduleLoopHint')).toContain(launch);

  s.config.sensors['schedule-health'].timeoutMs = 10000;
  writeFileSync(s.file, JSON.stringify(s.config));
  const bounded = execFileSync(process.execPath,
    ['src/main.ts', ...commands[1], '--config', s.file, '--project', s.config.id, '--quiet'],
    { encoding: 'utf8', timeout: 15000, env: { ...process.env, NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --import tsx` } });
  expect(bounded).toContain(launch);
  delete s.config.sensors['schedule-health'].timeoutMs;
  writeFileSync(s.file, JSON.stringify(s.config));

  const lock = s.config.root + '/.state/schedule.lock';
  mkdirSync(lock, { recursive: true });
  for (const args of commands) {
    const output = await run(...args);
    expect(output).toContain(`Scheduler status is unknown. Inspect the lock owner at ${lock}.`);
    expect(output).not.toContain(launch);
  }
  expect(await run('briefing', '--role', 'reviewer')).not.toContain('Inspect the lock owner');

  rmdirSync(lock);
  writeFileSync(lock, 'unrecognized lock');
  expect(await run('schedule', 'status')).toContain('Inspect the lock owner');
  unlinkSync(lock);

  const lease = schedulerOwnership(s.config, true);
  if (lease.kind !== 'owned') throw new Error('Expected a foreground owner');
  try {
    for (const args of commands) expect(await run(...args)).not.toMatch(/Start it with|Inspect the lock owner/);
    const ownerFile = lock + '/owner.json';
    const owner = JSON.parse(readFileSync(ownerFile, 'utf8'));
    writeFileSync(ownerFile, JSON.stringify({ ...owner, instance: 'different-process-instance' }));
    expect(await run('schedule', 'status')).toContain('Inspect the lock owner');
  } finally { lease.release(); }

  s.config.sensors['schedule-health'].audience = [];
  writeFileSync(s.file, JSON.stringify(s.config));
  expect(await run('briefing', '--role', 'reviewer')).toContain(launch);
  s.config.scheduling.schedules.digest.enabled = false;
  writeFileSync(s.file, JSON.stringify(s.config));
  for (const args of commands) expect(await run(...args)).not.toContain(launch);
}, 20000);
