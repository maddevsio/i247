import { readFileSync, writeFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { parseDocument, stringify } from 'yaml';
import { loadConfig } from '../../src/config/file.js';
import { claimPeriodicRole, finishPeriodicReport, managementPeriodicRoles, periodicManagementRunning, savePeriodicReport } from '../../src/runtime/management-periodic-roles.js';
import { managementKey, readManagement, recordManagementRun, stopManagement, updateManagement } from '../../src/runtime/management-state.js';
import { withStartupFixture } from '../fixtures/onboarding/startup.js';

it('resolves configured passes and checks the current run and STOP', async () => {
  await withStartupFixture(async ({ config, path }) => {
    expect(managementPeriodicRoles(path)).toEqual([]);
    const role = config.topology.entrypoint;
    config.roles['signal-reader'] = { ...config.roles[role], permissions: ['supervision.read'] };
    config.topology = { ...config.topology, actors: { ...config.topology.actors, 'signal-reader': { placement: 'standalone' } } };
    config.t3 = { environmentId: 'fixture', management: {
      ref: 'i247-management', params: { project: 'fixture' },
      periodicRoles: { 'signal-reader': { interval: '24h', reportTo: role, prompt: 'Read signals.' }, [role]: { interval: '5m' } },
    } };
    writeFileSync(path, stringify(config));
    const profile = config.profiles[config.roles['signal-reader'].profile];
    expect(managementPeriodicRoles(path)).toEqual([
      { role: 'signal-reader', waitMs: 86_400_000, reportTo: role, prompt: 'Read signals.', permissions: ['supervision.read'], model: { instanceId: profile.provider, model: profile.model } },
      { role, waitMs: 300_000, reportTo: null, prompt: '', permissions: config.roles[role].permissions, model: { instanceId: profile.provider, model: profile.model } },
    ]);
    const key = managementKey(path);
    expect(periodicManagementRunning(path, 'run')).toBe(false);
    await recordManagementRun(config, key, () => ({ runId: 'run', workflow: 'i247-management', status: 'running' }));
    expect(periodicManagementRunning(path, 'run')).toBe(true);
    expect(periodicManagementRunning(path, 'other')).toBe(false);
    await verifyDurablePasses(config, path, key, role);
    await stopManagement(config, key);
    expect(periodicManagementRunning(path, 'recovered')).toBe(false);
    await expect(claimPeriodicRole(path, 'recovered', 'signal-reader', 'step-after-stop')).resolves.toMatchObject({ kind: 'stopped' });
  });
});

async function verifyDurablePasses(config: Parameters<typeof recordManagementRun>[0], path: string, key: string, recipient: string) {
  const role = 'signal-reader';
  const interval = 86_400_000;
  const clock = vi.spyOn(Date, 'now').mockReturnValue(10_000);
  const claim = (run: string, step: string) => claimPeriodicRole(path, run, role, step);
  const reportState = () => readManagement(config, path, database =>
    database.prepare('SELECT delivery, report FROM workflow_periodic_role WHERE role = ?').get(role));
  try {
    expect(await claimPeriodicRole(path, 'run', 'unknown', 'ignored')).toMatchObject({ kind: 'stopped' });
    await expect(claim('run', 'initial')).resolves.toMatchObject({ kind: 'wait', waitMs: interval });
    clock.mockReturnValue(10_000 + interval);
    await expect(claim('run', 'first')).resolves.toMatchObject({ kind: 'start' });
    await expect(claim('run', 'first')).resolves.toMatchObject({ kind: 'start' });
    await savePeriodicReport(path, role, 'run/first', 'Local report', null);
    expect(reportState()).toEqual({ delivery: null, report: 'Local report' });
    await expect(claim('run', 'after-local-report')).resolves.toMatchObject({ kind: 'wait' });
    clock.mockReturnValue(10_000 + 2 * interval);
    await expect(claim('run', 'second')).resolves.toMatchObject({ kind: 'start' });
    await savePeriodicReport(path, role, 'run/second', 'Saved report', recipient);
    await expect(claim('run', 'send')).resolves.toMatchObject({ kind: 'report', reportId: 'run/second' });
    await expect(claim('run', 'send')).resolves.toMatchObject({ kind: 'report', reportId: 'run/second' });
    await expect(claim('run', 'competing-send')).resolves.toMatchObject({ kind: 'wait' });
    await finishPeriodicReport(path, role, 'run/send', false);
    expect(reportState()).toEqual({ delivery: 'retry', report: 'Saved report' });
    await updateManagement(config, key, database => {
      database.prepare('UPDATE management_run SET run = ? WHERE key = ?').run('replacement', key);
    });
    await expect(claim('run', 'stale')).resolves.toMatchObject({ kind: 'stopped' });
    await expect(claim('replacement', 'initial')).resolves.toMatchObject({ kind: 'wait', waitMs: interval });
    clock.mockReturnValue(10_000 + 3 * interval);
    await expect(claim('replacement', 'retry')).resolves.toMatchObject({ kind: 'report', reportId: 'run/second', report: 'Saved report' });
    await updateManagement(config, key, database => {
      database.prepare('UPDATE management_run SET run = ? WHERE key = ?').run('recovered', key);
    });
    await finishPeriodicReport(path, role, 'replacement/retry', true);
    expect(reportState()).toEqual({ delivery: 'sending', report: 'Saved report' });
    await expect(claim('recovered', 'too-early')).resolves.toMatchObject({ kind: 'wait', waitMs: interval });
    clock.mockReturnValue(10_000 + 4 * interval);
    await expect(claim('recovered', 'redeliver')).resolves.toMatchObject({ kind: 'report', reportId: 'run/second' });
    await finishPeriodicReport(path, role, 'replacement/retry', false);
    expect(reportState()).toEqual({ delivery: 'sending', report: 'Saved report' });
    await finishPeriodicReport(path, role, 'recovered/redeliver', true);
    expect(reportState()).toEqual({ delivery: 'delivered', report: 'Saved report' });
    await expect(claim('recovered', 'next')).resolves.toMatchObject({ kind: 'wait', waitMs: interval });
  } finally { clock.mockRestore(); }
}

it('claims a declarative schedule by ID and retains its report across a management replacement', async () => {
  await withStartupFixture(async ({ config: standalone, path }) => {
    const template = readFileSync(new URL('../../i247.bootstrap.yaml', import.meta.url), 'utf8');
    const yaml = parseDocument(template);
    yaml.set('context', {});
    yaml.set('id', standalone.id);
    yaml.set('state', standalone.state);
    yaml.setIn(['t3', 'environmentId'], 'fixture');
    yaml.setIn(['t3', 'management', 'params', 'project'], 'fixture');
    yaml.setIn(['workflow', 'management', 'schedules', 'audit'], {
      every: '1m', run: yaml.getIn(['workflow', 'entry', 'roles', 0]), session: 'separate',
      reportTo: yaml.getIn(['workflow', 'management', 'entrypoint']),
    });
    yaml.setIn(['workflow', 'management', 'schedules', 'audit-second'], {
      every: '1m', run: yaml.getIn(['workflow', 'entry', 'roles', 0]), session: 'separate',
      reportTo: yaml.getIn(['workflow', 'management', 'entrypoint']),
    });
    writeFileSync(path, String(yaml));
    const config = loadConfig(path);
    const key = managementKey(path);
    const role = config.workflow!.entry!.roles[0];
    const recipient = config.topology.entrypoint;
    expect(managementPeriodicRoles(path)).toContainEqual(expect.objectContaining({
      key: 'schedule-audit', role, session: 'separate', waitMs: 60_000, reportTo: recipient,
    }));
    await recordManagementRun(config, key, () => ({ runId: 'run', workflow: 'i247-management', status: 'running' }));
    const clock = vi.spyOn(Date, 'now').mockReturnValue(100);
    try {
      const schedule = 'schedule-audit';
      const second = 'schedule-audit-second';
      await expect(claimPeriodicRole(path, 'run', schedule, 'initial')).resolves.toMatchObject({ kind: 'wait', waitMs: 60_000 });
      await expect(claimPeriodicRole(path, 'run', second, 'initial')).resolves.toMatchObject({ kind: 'wait' });
      clock.mockReturnValue(60_100);
      await expect(claimPeriodicRole(path, 'run', schedule, 'audit')).resolves.toMatchObject({ kind: 'start' });
      await expect(claimPeriodicRole(path, 'run', second, 'competing-audit')).resolves.toMatchObject({ kind: 'wait' });
      await savePeriodicReport(path, schedule, 'run/audit', 'Read-only report', recipient);
      await expect(claimPeriodicRole(path, 'run', second, 'second-audit')).resolves.toMatchObject({ kind: 'start' });
      await savePeriodicReport(path, second, 'run/second-audit', '', null);
      await updateManagement(config, key, database => {
        database.prepare('UPDATE management_run SET run = ? WHERE key = ?').run('replacement', key);
      });
      await expect(claimPeriodicRole(path, 'replacement', schedule, 'receive')).resolves.toMatchObject({
        kind: 'report', reportId: 'run/audit', report: 'Read-only report',
      });
      await finishPeriodicReport(path, schedule, 'replacement/receive', true);
      await expect(claimPeriodicRole(path, 'replacement', schedule, 'next')).resolves.toMatchObject({ kind: 'wait' });
    } finally { clock.mockRestore(); }
  });
});
