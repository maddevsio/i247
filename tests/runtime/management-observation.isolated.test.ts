import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FactoryConfig } from '../../src/config/config.js';
import { stringify } from 'yaml';
import { afterEach, expect, it, vi } from 'vitest';
import * as commands from '../../src/runtime/cli-command.js';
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
  const program = [
    'const [path, receipt, fail, ...args] = process.argv.slice(1);',
    'if (args[1] === "show") console.log(receipt);',
    'else if (fail === "yes") process.exitCode = 2;',
    'else require("node:fs").writeFileSync(path, JSON.stringify(args));',
  ].join('\n');
  return vi.spyOn(commands, 'cliCommand').mockReturnValue([process.execPath, '-e', program,
    path, JSON.stringify({ run: { ...observation, parentRunId: null }, steps: [] }), fail ? 'yes' : 'no']);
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
    await expect(read('observer')).resolves.toEqual({ stopped: false, fact: delivered });
    await expect(read('dispatcher')).resolves.toMatchObject({ fact: { id: coordinatorFact.id, observation: { load5: 37 } } });
    await expect(readManagementRolePass(path, 'foreign', fact.audience)).rejects.toThrow('confirmed run');
    t3Process(commandLog, run, true);
    await expect(wakeManagementRole(saved)).rejects.toThrow('Command failed');
    await expect(read('observer')).resolves.toEqual({ stopped: false, fact: delivered });
    t3.mockRestore();
    t3Process(commandLog);
    await expect(wakeManagementRole(saved)).resolves.toBe(true);
    expect(JSON.parse(readFileSync(commandLog, 'utf8'))).toEqual([
      'workflow', 'signal', '--workflow', run.workflow, '--channel', 'i247-active-run-observer',
      '--id', 'i247-active-run-observer-fact-1', '"fact-1"',
    ]);
    await expect(acknowledgeManagementRolePass(path, run.runId, fact.audience, fact.id)).resolves.toBe(true);
    await expect(read('observer')).resolves.toEqual({ stopped: false, fact: null });
    await stopManagement(config, managementKey(path));
    await expect(read('dispatcher')).resolves.toEqual({ stopped: true, fact: null });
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
