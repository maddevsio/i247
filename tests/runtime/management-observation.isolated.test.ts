import { workflowDatabasePath } from '../../src/config/state/workflow-migrations.js';
import { selectPriorWorkflowSchema } from '../config/state/fixtures/prior-workflow-schema.js';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { writeT3WorkflowJournal } from '../fixtures/workflow-implementation/journal.js';
import type { FactoryConfig } from '../../src/config/config.js';
import { stringify } from 'yaml';
import { afterEach, expect, it, vi } from 'vitest';
import * as commands from '../../src/runtime/cli-command.js';
import { runCli } from '../../src/cli/cli.js';
import { loadConfig } from '../../src/config/config-file.js';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';
import { activeManagementConfig } from '../../src/runtime/active-management-policy.js';
import * as managementObservations from '../../src/runtime/management-observation.js';
import * as workflowReceipts from '../../src/runtime/workflow-receipts.js';
import { hostLoadSensor } from '../../src/sensors/host-load.js';
import { managementKey, recordManagementRun, stopManagement } from '../../src/runtime/management-state.js';
import { acknowledgeManagementRolePass, observeManagementRole, readManagementHostObservation, readManagementRolePass, wakeManagementRole } from '../../src/runtime/management-observation.js';
import { withStartupFixture } from '../fixtures/onboarding/startup.js';

const run = { runId: 'active-run', workflow: 'i247-management', status: 'running' };
const fact = { audience: 'observer', id: 'fact-1' } as const;
const coordinatorFact = { audience: 'dispatcher', id: 'fact-2' } as const;
const host = { load5: 2, cpus: 8, cpuPercent: null, cpuIntervalMs: null };

afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

function t3Process(path: string, observation: Record<string, string> = run, fail = false) {
  const home = dirname(path);
  vi.stubEnv('T3CODE_HOME', home);
  writeT3WorkflowJournal(home, [{ run: {
    runId: observation.runId, workflow: observation.workflow, status: observation.status ?? 'unavailable', parentRunId: null,
  }, steps: [] }], run.runId);
  const program = [
    'const [path, fail, ...args] = process.argv.slice(1);',
    'if (args[1] === "show" || fail === "yes") process.exitCode = 2;',
    'else require("node:fs").writeFileSync(path, JSON.stringify(args));',
  ].join('\n');
  return vi.spyOn(commands, 'cliCommand').mockReturnValue([process.execPath, '-e', program, path, fail ? 'yes' : 'no']);
}

function configureCycle(config: FactoryConfig, path: string) {
  config.githubReadiness!.testFixture = true;
  config.t3 = { environmentId: 'fixture', management: {
    ref: run.workflow, params: { project: 'fixture' }, intervals: { supervisorWaitMs: 1000, coordinatorWaitMs: 2000 },
  } };
  config.roles.dispatcher.permissions.push('task.assign');
  config.roles.observer = { ...config.roles.dispatcher, permissions: ['supervision.read'] };
  config.topology = { ...config.topology,
    actors: { ...config.topology.actors, observer: config.topology.actors.dispatcher }, entrypoint: 'observer',
  };
  writeFileSync(path, stringify(config));
}

it('commits an immutable role fact before the native signal and preserves it after failure', async () => {
  await withStartupFixture(async ({ config, path, root }) => {
    configureCycle(config, path);
    vi.stubEnv('I247_WORKFLOW_CONFIG', path);
    const commandLog = join(root, 'sent.json');
    const t3 = t3Process(commandLog);
    const source = vi.spyOn(hostLoadSensor, 'read').mockReturnValue(host);
    await recordManagementRun(config, managementKey(path), () => run);
    await expect(wakeManagementRole({ ...fact, run: run.runId })).rejects.toThrow('Record the management observation');
    const saved = await observeManagementRole(fact);
    expect(saved).toMatchObject({ ...fact, run: run.runId, observation: { source: 'host-load', load5: 2 } });
    source.mockReturnValue({ ...host, load5: 37 });
    await expect(observeManagementRole(fact)).resolves.toEqual(saved);
    expect(source).toHaveBeenCalledOnce();
    await observeManagementRole(coordinatorFact);
    const delivered = { id: fact.id, observation: saved.observation };
    const read = (audience: string) => readManagementRolePass(path, run.runId, audience);
    await expect(read('observer')).resolves.toEqual({ stopped: false, fact: delivered, revision: 1 });
    await expect(read('dispatcher')).resolves.toMatchObject({ fact: { id: coordinatorFact.id, observation: { load5: 37 } } });
    await expect(readManagementRolePass(path, 'foreign', fact.audience)).rejects.toThrow('confirmed run');
    t3Process(commandLog, run, true);
    await expect(wakeManagementRole(saved)).rejects.toThrow('Command failed');
    await expect(read('observer')).resolves.toEqual({ stopped: false, fact: delivered, revision: 1 });
    t3.mockRestore();
    t3Process(commandLog);
    await expect(wakeManagementRole(saved)).resolves.toBe(true);
    expect(JSON.parse(readFileSync(commandLog, 'utf8'))).toEqual([
      'workflow', 'signal', '--workflow', run.workflow, '--channel', 'i247-active-run-observer',
      '--id', 'i247-active-run-observer-fact-1', '"fact-1"',
    ]);
    await expect(acknowledgeManagementRolePass(path, run.runId, fact.audience, fact.id)).resolves.toBe(true);
    await expect(read('observer')).resolves.toEqual({ stopped: false, fact: null, revision: 1 });
    await stopManagement(config, managementKey(path));
    await expect(read('dispatcher')).resolves.toEqual({ stopped: true, fact: null, revision: null });
    await expect(observeManagementRole(fact)).rejects.toThrow('STOP is active');
  });
});

it('refuses an unconfigured observer, invalid audience and inactive management run', async () => {
  await withStartupFixture(async ({ config, path, root }) => {
    vi.stubEnv('I247_WORKFLOW_CONFIG', undefined);
    await expect(observeManagementRole(fact)).rejects.toThrow('Configure I247_WORKFLOW_CONFIG');
    vi.stubEnv('I247_WORKFLOW_CONFIG', path);
    await expect(observeManagementRole({ ...fact, audience: '../override' })).rejects.toThrow();
    await expect(observeManagementRole(fact)).rejects.toThrow('configured continuous role cycle');
    configureCycle(config, path);
    await recordManagementRun(config, managementKey(path), () => run);
    await expect(observeManagementRole({ ...fact, audience: 'implementer' })).rejects.toThrow('not a configured continuous role');
    const unused = join(root, 'unused.json');
    for (const receipt of [
      { ...run, runId: 'unrelated' }, { ...run, workflow: 'another-workflow' },
      { ...run, status: 'stopped' }, { runId: run.runId, workflow: run.workflow },
    ]) {
      t3Process(unused, receipt);
      await expect(observeManagementRole(fact)).rejects.toThrow('selected active management workflow');
    }
  });
});

it('reports unavailable and failed host reads without inventing a measurement', () => {
  const sensor = vi.spyOn(hostLoadSensor, 'read').mockReturnValue({ ...host, load5: null });
  expect(readManagementHostObservation()).toMatchObject({ load5: null, reason: 'host load unavailable' });
  sensor.mockImplementation(() => { throw new Error('sensor unavailable'); });
  expect(readManagementHostObservation()).toMatchObject({ load5: null, reason: 'host load observation failed' });
});


async function recordHostPolicy(config: FactoryConfig, path: string) {
  configureCycle(config, path);
  config.sensors = { 'host-load': sensorConfigSchema.parse({ thresholds: [{ path: 'load5', above: 15 }] }) };
  writeFileSync(path, stringify(config));
  await recordManagementRun(loadConfig(path), managementKey(path), () => run);
}

it('commits a compatible policy and both role facts before waking, keeping frozen pass inputs', async () => {
  await withStartupFixture(async ({ config, path, root }) => {
    await recordHostPolicy(config, path);
    vi.spyOn(hostLoadSensor, 'read').mockReturnValue(host);
    const first = managementObservations.policyHostObservation(path, 1);
    expect(first).toMatchObject({ revision: 1, above: 15, crossed: false });
    config.sensors!['host-load'].thresholds[0].above = 1;
    writeFileSync(path, stringify(config));
    expect(activeManagementConfig(loadConfig(path), path)).toMatchObject({ revision: 1, above: 15 });

    const commandLog = join(root, 'reload-signal.json');
    t3Process(commandLog, run, true);
    const signal = managementObservations.wakeConfiguredManagementRole;
    const wake = vi.spyOn(managementObservations, 'wakeConfiguredManagementRole').mockImplementation(async (selected, fact) => {
      await expect(readManagementRolePass(selected, run.runId, fact.audience)).resolves.toMatchObject({
        stopped: false, revision: 2, fact: { id: 'configuration:2', observation: { source: 'configuration', revision: 2 } },
      });
      return signal(selected, fact);
    });
    const args = ['reload', '--config', path, '--format', 'json'];
    const output = vi.fn<(value: string) => void>();
    await expect(runCli(args, output)).rejects.toThrow('Policy revision 2 is active');
    expect(wake).toHaveBeenCalledTimes(2);
    t3Process(commandLog);
    await runCli(args, output);
    expect(JSON.parse(output.mock.lastCall![0])).toEqual({ revision: 2, above: 1 });
    expect(wake.mock.calls.map(([, fact]) => fact.audience).sort()).toEqual(['dispatcher', 'dispatcher', 'observer', 'observer']);
    expect(managementObservations.policyHostObservation(path, 1, first)).toMatchObject(first);
    expect(managementObservations.policyHostObservation(path, 2)).toMatchObject({ above: 1, revision: 2, crossed: true });
    expect(managementObservations.policyHostObservation(path, 2, { ...first, load5: 1 })).toMatchObject({ crossed: false });
    expect(managementObservations.policyHostObservation(path, 2, { ...first, load5: null })).toMatchObject({ crossed: false });
    expect(activeManagementConfig(loadConfig(path), path, '1')).toMatchObject({ revision: 1, above: 15 });
    expect(() => activeManagementConfig(loadConfig(path), path, '0')).toThrow('Invalid pinned T3 policy revision');
    expect(() => activeManagementConfig(loadConfig(path), path, '99')).toThrow('pinned T3 policy revision is unavailable');

    const briefing = vi.fn<(value: string) => void>();
    await runCli(['briefing', '--config', path, '--role', 'observer', '--format', 'json'], briefing);
    expect(JSON.parse(briefing.mock.lastCall![0])).toMatchObject({ policyRevision: 2, hostLoadAbove: 1 });
    for (const flags of [[], ['--section', 'all'], ['--section', 'hostLoadAbove']]) {
      await runCli(['briefing', '--config', path, '--role', 'observer', ...flags], briefing);
      expect(briefing.mock.lastCall![0]).toContain(flags[1] === 'hostLoadAbove' ? '1\n' : 'T3 policy revision 2. Host-load load5 above 1.');
    }

    config.t3!.management!.intervals!.coordinatorWaitMs = 3000;
    config.sensors!['host-load'].thresholds[0].above = 20;
    writeFileSync(path, stringify(config));
    await expect(runCli(args, output)).rejects.toThrow('only change the host-load load5 threshold');
    expect(activeManagementConfig(loadConfig(path), path)).toMatchObject({ revision: 2, above: 1 });
    expect(wake).toHaveBeenCalledTimes(4);
  });
});

it('briefs against the retained schema before preparing the active policy', async () => {
  await withStartupFixture(async ({ config, path }) => {
    configureCycle(config, path);
    await recordManagementRun(loadConfig(path), managementKey(path), () => run);
    const database = new (process.getBuiltinModule('node:sqlite').DatabaseSync)(workflowDatabasePath(config));
    try {
      selectPriorWorkflowSchema(database, 1);
      const briefing = vi.fn<(value: string) => void>();
      await runCli(['briefing', '--config', path, '--role', 'observer', '--format', 'json'], briefing);
      expect(JSON.parse(briefing.mock.lastCall![0])).not.toHaveProperty('policyRevision');
      expect(() => activeManagementConfig(loadConfig(path), path, '1', true)).toThrow('run i247 update');
      await expect(runCli(['sense', '--config', path, '--sensor', 'host-load'], briefing)).rejects.toThrow('run i247 update');
      expect(database.prepare("SELECT name FROM sqlite_schema WHERE name = 'management_policy'").get()).toBeUndefined();
    } finally { database.close(); }
  });
});

it('keeps the executable host-load inputs after refusing an incompatible reload', async () => {
  await withStartupFixture(async ({ config, path, root }) => {
    await recordHostPolicy(config, path);
    const sentinel = join(root, 'rejected-sensor-executed');
    const replacement = [process.execPath, '-e', `require('node:fs').writeFileSync(${JSON.stringify(sentinel)}, "called"); console.log('{"load5":999}');`];
    config.sensors!['host-load'].command = replacement;
    config.sensors!['host-load'].thresholds[0].above = 1;
    writeFileSync(path, stringify(config));
    const fakeT3 = t3Process(join(root, 'reload-signal.json'));
    const output = vi.fn<(value: string) => void>();
    await expect(runCli(['reload', '--config', path], output)).rejects.toThrow('only change the host-load load5 threshold');
    fakeT3.mockRestore();
    const sense = ['sense', '--config', path, '--sensor', 'host-load', '--format', 'json'];
    await runCli(sense, output);
    expect(JSON.parse(output.mock.lastCall![0])).toMatchObject({ policyRevision: 1 });
    expect(existsSync(sentinel)).toBe(false);
    delete config.t3!.management;
    writeFileSync(path, stringify(config));
    await runCli(sense, output);
    expect(JSON.parse(output.mock.lastCall![0])).toMatchObject({ policyRevision: 1 });
    expect(existsSync(sentinel)).toBe(false);
    const pinned = activeManagementConfig(loadConfig(path), path, '1');
    expect(pinned.above).toBe(15);
    expect(pinned.config.sensors?.['host-load']?.command).toBeUndefined();
    expect(() => activeManagementConfig({ ...loadConfig(path), root: join(root, 'other') }, path)).toThrow('different project root');
  });
});


it.each([false, true])('retains the initial policy without a load threshold (host sensor configured: %s)', async configured => {
  await withStartupFixture(async ({ config, path, root }) => {
    if (configured) config.sensors = { 'host-load': sensorConfigSchema.parse({}) };
    configureCycle(config, path);
    const key = managementKey(path);
    t3Process(join(root, 'unexpected-signal.json'));
    await recordManagementRun(loadConfig(path), key, () => run);
    await recordManagementRun(loadConfig(path), key, () => run);
    const output = vi.fn<(value: string) => void>();
    const args = ['reload', '--config', path];
    await runCli(args, output);
    expect(output.mock.lastCall?.[0]).toContain('host-load load5 above: unset');
    expect(activeManagementConfig(loadConfig(path), path)).toMatchObject({ revision: 1, above: null });
    expect(managementObservations.policyHostObservation(path, 1)).toMatchObject({ revision: 1, crossed: false });
    expect(existsSync(join(root, 'unexpected-signal.json'))).toBe(false);
    config.sensors = { 'host-load': sensorConfigSchema.parse({ thresholds: [{ path: 'load5', above: 1 }, { path: 'load5', above: 2 }] }) };
    writeFileSync(path, stringify(config));
    await expect(runCli(args, output)).rejects.toThrow('Configure only one host-load load5 threshold');
    expect(activeManagementConfig(loadConfig(path), path).config.sensors?.['host-load']?.thresholds).toEqual(configured ? [] : undefined);
  });
});

it('checks the admitted run and requires an established policy before reloading', async () => {
  await withStartupFixture(async ({ config, path, root }) => {
    const output = vi.fn<(value: string) => void>();
    const args = ['reload', '--config', path];
    await expect(runCli(['reload'], output)).rejects.toThrow('Select the running workflow installation');
    await expect(runCli(args, output)).rejects.toThrow('configured continuous T3 management workflow');
    configureCycle(config, path);
    const key = managementKey(path);
    const old = loadConfig(path);
    delete old.t3!.management!.intervals;
    await recordManagementRun(old, key, () => run);
    t3Process(join(root, 'no-signal.json'));
    await expect(readManagementRolePass(path, run.runId, fact.audience)).resolves.toMatchObject({ revision: null });
    await expect(runCli(args, output)).rejects.toThrow('Start management before reloading');
    const db = new (process.getBuiltinModule('node:sqlite').DatabaseSync)(workflowDatabasePath(config));
    try {
      vi.spyOn(workflowReceipts, 'verifyActiveManagementRun').mockImplementationOnce(async () => {
        db.prepare('UPDATE management_run SET run = ? WHERE key = ?').run('changed-run', key);
      });
      await expect(runCli(args, output)).rejects.toThrow('admitted management run changed');
    } finally { db.close(); }
  });
});


it('selects the continuous role context budget and read-only source at the management boundary', async () => {
  await withStartupFixture(async ({ config, path, root }) => {
    vi.stubEnv('T3CODE_HOME', root);
    const check = () => managementObservations.managementContextSettings(path);
    const defaults = check();
    expect(defaults).toEqual({ workTokens: 16_000, reserveTokens: 8_000, freshMs: 60_000, sourcePath: join(root, 'userdata', 'statev2.sqlite') });
    configureCycle(config, path);
    config.t3!.management!.contextBudget = { workTokens: 12, reserveTokens: 21, freshMs: 100 };
    config.sensors = { 'thread-observation': sensorConfigSchema.parse({ threadObservation: { contextSourcePath: 'context.sqlite' } }) };
    writeFileSync(path, stringify(config));
    expect(check()).toEqual({ workTokens: 12, reserveTokens: 21, freshMs: 100, sourcePath: join(config.root, 'context.sqlite') });
    expect(managementObservations.managementRoleContext(path, 'observer', 'thread-absent')).toMatchObject({
      freshness: 'unknown', workTokens: 12, reserveTokens: 21, pause: false,
    });
    expect(defaults.workTokens).toBe(16_000);
    vi.stubEnv('T3CODE_HOME', undefined);
    delete config.sensors;
    writeFileSync(path, stringify(config));
    expect(check().sourcePath).toMatch(/statev2\.sqlite$/);
  });
});
