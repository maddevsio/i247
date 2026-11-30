import { writeFileSync } from 'node:fs';
import { stringify } from 'yaml';
import { afterEach, expect, it, vi } from 'vitest';
import { observeCoordinatorFlow } from '../../src/runtime/management-observation.js';
import { managementKey, recordManagementRun, recordWorkflowAssignment, stopManagement } from '../../src/runtime/management-state.js';
import * as flow from '../../src/sensors/flow-ready.js';
import { withStartupFixture } from '../fixtures/onboarding/startup.js';

afterEach(() => vi.restoreAllMocks());

it('records each observed readiness period once and keeps quiet without capacity or reliable state', async () => {
  await withStartupFixture(async ({ config, path }) => {
    const run = 'management-run', key = managementKey(path);
    const read = (recorded: number[] = []) => observeCoordinatorFlow(path, run, recorded);
    expect(read()).toBeNull();
    await recordManagementRun(config, key, () => ({ runId: run, workflow: 'i247-management', status: 'running' }));
    const facts = { states: [[901, true]] as const, complete: true, cursor: null, external: [] };
    const observe = vi.spyOn(flow, 'observeReadyWork').mockReturnValue({ ...facts, states: [...facts.states] });
    expect(read()).toEqual({ stopped: false, wouldWake: [901], recorded: [901] });
    observe.mockReturnValueOnce({ states: [[901, true], [902, true]], complete: true, cursor: null, external: [] });
    expect(read([901])).toEqual({ stopped: false, wouldWake: [902], recorded: [901, 902] });
    observe.mockReturnValueOnce({ states: [[902, true]], complete: false, cursor: null, external: [] });
    expect(read([901])?.recorded).toEqual([901, 902]);
    observe.mockReturnValueOnce({ states: [[901, false], [902, null]], complete: true, cursor: null, external: [] });
    expect(read([901, 902])?.recorded).toEqual([902]);
    observe.mockImplementationOnce(() => { throw new Error('GitHub unavailable'); });
    expect(read([901])).toBeNull();
    observe.mockReturnValueOnce({ states: [], complete: true, cursor: null, external: [] });
    expect(read([901])?.recorded).toEqual([]);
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
    const facts = { states: [], complete: true, cursor: null, external: [] };
    const observe = vi.spyOn(flow, 'observeReadyWork').mockReturnValue(facts);
    expect(observeCoordinatorFlow(path, run, [])?.wouldWake).toEqual([]);
    expect(observe.mock.calls[0][1]).toEqual(new Set([901]));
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
