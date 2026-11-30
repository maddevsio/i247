import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { setNativePriority } from '../fixtures/native-fixture.js';
import { add, edit, expectDropReason, queueState, run, runWithTimers, staleCi, withQueueRoot } from '../fixtures/delivery-queue-fixture.js';
import { expect, it, vi } from 'vitest';
import * as ci from '../../src/ci/ci.js';
import * as githubObservation from '../../src/pr/pr-observation.js';
import { runCli } from '../../src/cli/cli.js';
import * as configFile from '../../src/config/config-file.js';
import { deliverQueue, renderDeliveryQueue } from '../../src/delivery/deliver-queue.js';
import { deliverySteps } from '../../src/delivery/delivery-step-log.js';
import { actors } from '../fixtures/fixture.js';
import { canonicalText } from '../fixtures/github-fixture.js';


it('delivers by priority and approval age with conflicting labels unprioritized; reruns are empty', async () => {
  queueState.config.priorities = [{ name: 'urgent', option: 'Urgent' }, 'high', 'medium', 'low'];
  add(1, [], '2026-11-01T00:00:00Z'); add(2, ['priority:high']); add(3, ['unrelated', 'priority:urgent', 'priority:low']); add(4, [], '2026-11-01T00:00:00Z');
  setNativePriority(queueState.native.issues.get(2)!, 'High');
  const result = await run();
  expect(ci.ciSnapshot).toHaveBeenCalledTimes(4);
  expect(queueState.merged).toEqual([2, 1, 4, 3]); expect(result.delivered).toBe(4);
  expect(queueState.branches.size).toBe(0);
  expect(renderDeliveryQueue(result).split('\n')).toHaveLength(6);
  expect((await run()).entries).toEqual([]);
});

it('bounds candidate attempts and reads configured priority names', async () => {
  queueState.config.priorities = [{ name: 'first', option: 'High' }];
  add(1); add(2); setNativePriority(queueState.native.issues.get(2)!, 'High');
  expect(await run(1)).toMatchObject({ delivered: 1, remaining: 1 }); expect(queueState.merged).toEqual([2]);
  expect((await run()).delivered).toBe(1);
});

it('reports pending publications with exact owner retry JSON and continues', async () => {
  add(1); add(2); add(3);
  edit(1, state => { state.requests[0].publication!.status = 'pending'; });
  edit(2, state => { state.requests[1].publication!.status = 'pending'; state.requests[1].tool = 'github.decision'; });
  expect(await run()).toMatchObject({ delivered: 1, entries: [
    { next: asymmetric.stringContaining('task-update --role implementer --session builder') },
    { next: asymmetric.stringMatching(/task-decision --role reviewer --session reviewer.*"requestId":"reviewer","action":"retry"/) },
    { status: 'delivered' },
  ] });
});

it('ignores unmanaged, inactive, unapproved and resultless issues and PR list entries', async () => {
  add(1); add(2); add(3); add(4); add(5);
  queueState.issues.get(1)!.body = canonicalText;
  edit(2, state => { state.assignment!.active = false; });
  edit(3, state => { state.progress = null; });
  edit(4, state => { state.decisions[0].verdict = 'failed'; });
  Object.assign(queueState.issues.get(5)!, { pull_request: {} });
  expect((await run()).entries).toEqual([]);
});

it('requires configured decision purposes rather than selecting unreviewed scopes', async () => {
  add(1); queueState.config.githubReadiness!.taskDefaults!.outcomes = queueState.config.githubReadiness!.taskDefaults!.outcomes.filter(row => row.source === 'result');
  expect((await run()).entries).toEqual([]);
});

it('enforces explicit delivery authority, project contract and positive bounds', async () => {
  expect(() => deliverQueue(queueState.config, 'example', actors.implementer)).toThrow('Forbidden: delivery.execute');
  expect(() => deliverQueue(queueState.config, 'missing', actors.coordinator)).toThrow('readiness');
  expect(() => run(0)).toThrow();
  delete queueState.config.githubReadiness;
  expect(() => run()).toThrow('readiness');
});


it('uses numeric rank before approval age, blocks ordinary delivery and lifts the gate after peers close', async () => {
  queueState.config.priorities = [{ name: 'critical', rank: 100, blocksOtherDeliveries: true }, { name: 'custom', option: 'Custom', rank: 90 }, { name: 'high', rank: 80 }];
  add(1, ['priority:high']); add(2, ['priority:critical']); add(3, ['priority:critical']); add(4, ['priority:custom']);
  setNativePriority(queueState.native.issues.get(1)!, 'High');
  for (const number of [2, 3]) setNativePriority(queueState.native.issues.get(number)!, 'Urgent');
  setNativePriority(queueState.native.issues.get(4)!, 'Custom');
  expect((await run()).delivered).toBe(4);
  expect(queueState.merged).toEqual([2, 3, 4, 1]);
});


it('reports a live blocking issue before merge preparation or CI', async () => {  queueState.config.priorities = [{ name: 'critical', blocksOtherDeliveries: true }, 'high'];
  add(1, ['priority:high']); add(2, ['priority:critical']); edit(2, state => { state.progress = null; });
  setNativePriority(queueState.native.issues.get(1)!, 'High'); setNativePriority(queueState.native.issues.get(2)!, 'Urgent');
  const result = await run();
  expect(result.entries).toContainEqual(expect.objectContaining({ issue: 1, status: 'skipped', next: 'Delivery blocked by priority: #2' }));
  expect(queueState.merged).toEqual([]); expect(queueState.dispatches).toEqual([]);
  const loader = vi.spyOn(configFile, 'loadConfig').mockReturnValue(queueState.config);
  const output: string[] = [];
  try {
    await runCli(['deliver-queue', '--config', 'fixture.yaml', '--role', 'coordinator', '--session', 'bound', '--format', 'json'], text => output.push(text));
    expect(process.exitCode).toBe(2);
    expect(JSON.parse(output[0]) as unknown).toHaveProperty(['entries', '0', 'next'], 'Delivery blocked by priority: #2');
  } finally { process.exitCode = 0; loader.mockRestore(); }
});

it('appends ordered step evidence for a dispatched single delivery', async () => {
  add(1);
  staleCi(1, 'no-run');
  await withQueueRoot(async () => {
    expect(await run()).toMatchObject({ delivered: 1 });
    expect(loggedSteps()).toEqual(['start', 'candidate-dispatched', 'candidate-green', 'merged']);
  });
});

it('records a dropped step without claiming a merge', async () => {
  add(1); queueState.pulls.get(1)!.draft = true;
  await withQueueRoot(async () => {
    expect(await run()).toMatchObject({ entries: [{ status: 'skipped', next: asymmetric.any(String) }] });
    expect(loggedSteps()).toEqual(['start', 'dropped']);
  });
});

it('re-reads an unavailable exact-SHA CI observation and records each retry', async () => {
  add(1);
  staleCi(2, 'unavailable');
  await withQueueRoot(async () => {
    expect(await runWithTimers(() => run())).toMatchObject({ delivered: 1, skipped: 0 });
    expect(loggedSteps()).toEqual(['start', 'retry', 'retry', 'candidate-green', 'merged']);
  });
});

it('reports an uncertain single observation as dropped without claiming delivery', async () => {
  add(1);
  vi.mocked(ci.ciSnapshot).mockImplementation(() => { throw new Error('boom'); });
  await withQueueRoot(async () => {
    expect(await run()).toMatchObject({ delivered: 0, skipped: 1, entries: [{ next: asymmetric.stringContaining('uncertain') }] });
    expect(deliverySteps(queueState.config).map(step => step.step)).toEqual(['start', 'dropped']);
  });
});

function loggedSteps() {
  return deliverySteps(queueState.config).map(step => step.step);
}

it('records a red candidate step for an exact failure without retrying', async () => {
  add(1);
  const observe = vi.mocked(ci.ciSnapshot).getMockImplementation()!;
  vi.mocked(ci.ciSnapshot).mockImplementation((config, request) => ({ ...observe(config, request), status: 'failure' }));
  await withQueueRoot(async () => {
    expect(await run()).toMatchObject({ delivered: 0, skipped: 1 });
    expect(loggedSteps()).toEqual(['start', 'candidate-red', 'dropped']);
    expect(queueState.dispatches).toEqual([]);
  });
});

it('keeps a persistent unavailable observation unresolved without a red or green step', async () => {
  add(1);
  staleCi(3, 'unavailable');
  await withQueueRoot(async () => {
    const result = await runWithTimers(() => run());
    expect(result).toMatchObject({ delivered: 0, skipped: 1 });
    expect(queueState.dispatches).toEqual([]);
    expect(loggedSteps()).toEqual(['start', 'retry', 'retry', 'dropped']);
    expectDropReason('Observe again with');
  });
});

it('re-reads the original observed run after an unavailable payload', async () => {
  add(1);
  staleCi(1, 'unavailable', true);
  await withQueueRoot(async () => {
    const result = await runWithTimers(() => run());
    expect(result).toMatchObject({ delivered: 1, skipped: 0 });
    expect(loggedSteps()).toEqual(['start', 'retry', 'candidate-green', 'merged']);
  });
});


it('refuses legacy queue delivery in T3 mode before reading GitHub candidates', () => {
  add(1);
  queueState.config.t3 = { environmentId: 'fixture', management: { ref: 'i247-management', params: { project: 'fixture' } } };
  const readCandidates = vi.spyOn(githubObservation, 'githubPages');
  expect(() => deliverQueue(queueState.config, 'example', actors.coordinator)).toThrow('Use i247 deliver with the confirmed assignment and exact candidate');
  expect(readCandidates).not.toHaveBeenCalled();
  readCandidates.mockRestore();
  expect(queueState.merged).toEqual([]);
});
