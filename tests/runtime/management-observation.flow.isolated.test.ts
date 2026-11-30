import { writeFileSync } from 'node:fs';
import { stringify } from 'yaml';
import { afterEach, expect, it, vi } from 'vitest';
import { observeCoordinatorFlow } from '../../src/runtime/management-observation.js';
import { managementKey, recordManagementRun, recordWorkflowAssignment, stopManagement } from '../../src/runtime/management-state.js';
import * as flow from '../../src/sensors/flow.js';
import { withStartupFixture } from '../fixtures/onboarding/startup.js';

afterEach(() => vi.restoreAllMocks());

it('records each observed readiness period once and keeps quiet without capacity or reliable state', async () => {
  await withStartupFixture(async ({ config, path }) => {
    const run = 'management-run', key = managementKey(path);
    const read = (recorded: number[] = [], issue?: number) => observeCoordinatorFlow(path, run, recorded, issue);
    expect(read()).toBeNull();
    await recordManagementRun(config, key, () => ({ runId: run, workflow: 'i247-management', status: 'running' }));
    const facts = { eligibleIssues: [901], readyIssues: [901] } as ReturnType<typeof flow.observeFlow>;
    const observe = vi.spyOn(flow, 'observeFlow').mockReturnValue(facts);
    expect(read([], 900)?.wouldWake).toEqual([]);
    expect(read([], 901)).toEqual({ stopped: false, wouldWake: [901], recorded: [901] });
    observe.mockReturnValueOnce({ ...facts, eligibleIssues: [901, 902], readyIssues: [901, 902] });
    expect(read([901], 901)).toEqual({ stopped: false, wouldWake: [], recorded: [901] });
    observe.mockReturnValue({ ...facts, readyIssues: [] });
    expect(read([901])?.recorded).toEqual([901]);
    expect(read()?.wouldWake).toEqual([]);
    observe.mockImplementationOnce(() => { throw new Error('GitHub unavailable'); });
    expect(read([901])).toBeNull();
    observe.mockReturnValueOnce({ ...facts, readyIssues: [], eligibleIssues: [] });
    expect(read([901])?.recorded).toEqual([]);
    observe.mockReturnValue(facts);
    expect(read()?.wouldWake).toEqual([901]);
    expect(observeCoordinatorFlow(path, 'wrong-run', [])).toBeNull();
    config.sensors = { flow: { enabled: false, audience: [], thresholds: [], waitingMinutes: 20 } };
    writeFileSync(path, stringify(config));
    expect(read()).toBeNull();
    await stopManagement(config, key);
    observe.mockClear();
    expect(read([901])).toEqual({ stopped: true, wouldWake: [], recorded: [901] });
    expect(observe).not.toHaveBeenCalled();
  });
});

it('reads current assignments and discards an observation if workflow state changes during sensing', async () => {
  await withStartupFixture(async ({ config, path }) => {
    const run = 'management-run', key = managementKey(path);
    await recordManagementRun(config, key, () => ({ runId: run, workflow: 'i247-management', status: 'running' }));
    await recordWorkflowAssignment(config, key, 901, () => 'requirements');
    const facts = { eligibleIssues: [], readyIssues: [] } as unknown as ReturnType<typeof flow.observeFlow>;
    const observe = vi.spyOn(flow, 'observeFlow').mockReturnValue(facts);
    expect(observeCoordinatorFlow(path, run, [])?.wouldWake).toEqual([]);
    expect(observe.mock.calls[0][2]).toEqual(new Set([901]));
    const sqlite = process.getBuiltinModule('node:sqlite');
    const database = new sqlite.DatabaseSync(`${config.state.directory}/workflow.sqlite`);
    try {
      observe.mockImplementationOnce(() => {
        database.prepare('UPDATE workflow_assignment SET issue = 902').run();
        return facts;
      });
      expect(observeCoordinatorFlow(path, run, [])).toBeNull();
      observe.mockImplementationOnce(() => {
        database.exec('INSERT INTO management_stop (id, stopped) VALUES (1, 1)');
        return facts;
      });
      expect(observeCoordinatorFlow(path, run, [])?.stopped).toBe(true);
    } finally {
      database.close();
    }
  });
});
