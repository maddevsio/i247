import { expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { stateInstallation } from '../../fixtures/configuration/state-installation.js';
import { registerBinding, sessionBindingKey } from '../../../src/config/state/bindings.js';
import { sensorConfigSchema } from '../../../src/config/sensor-config.js';
import { threadObservationForAudience, threadObservationSensor } from '../../../src/sensors/thread-observation/sensor.js';
import { activeWorkerCount } from '../../../src/notifications/worker-digest.js';

vi.mock('node:child_process', { spy: true });

const role = 'implementer';
type Board = NonNullable<Parameters<typeof threadObservationSensor>[2]>;
function row(issue: number, sessionId: string, active = true) {
  return { issue, assignment: { role, sessionId, active } } as Board['tasks'][number];
}

function rosterFixture() {
  const setup = stateInstallation();
  const { config, store } = setup;
  store.initialize();
  config.scheduling = { command: ['/controlled/t3'], threads: {}, schedules: {}, alias: 'test' };
  config.sensors = { 'thread-observation': sensorConfigSchema.parse({
    audience: ['coordinator'], timeoutMs: 100, threadObservation: { workerRoles: [role] },
    thresholds: [{ path: 'observation.queue.visibleQueuedCount', above: 2 }],
  }) };
  registerBinding(config, 'coordinator', 'parent', 'host receipt');
  for (const [thread, task] of [['current', '793'], ['historical', '778']]) {
    registerBinding(config, sessionBindingKey(role, thread, task), thread, 'delegate receipt',
      { kind: 'delegate', role, task, parentRole: 'coordinator', parentThreadId: 'parent' });
  }
  vi.useFakeTimers().setSystemTime(1000);
  const timeouts: unknown[] = [];
  const timing = { readMs: 10 };
  const execute = vi.mocked(execFileSync).mockImplementation((_command, args, options) => {
    const threadId = args![2];
    timeouts.push((options as { timeout: number }).timeout);
    vi.setSystemTime(Date.now() + timing.readMs);
    return JSON.stringify({ thread: { threadId, activeRunId: 'active', status: 'running',
      pendingRequestCount: 0, blockedOnThreadWait: false, pendingBackgroundTasks: [] } });
  });
  return { config, store, timeouts, timing, execute };
}

it('observes only verified current assignments from the supplied board, with one deadline', async () => {
  const { config, store, timeouts, timing, execute } = rosterFixture();
  try {
    const board = { tasks: [row(793, 'current'), row(793, 'current'), row(778, 'historical', false)] };
    const facts = await threadObservationSensor(config, config.id, board);
    expect(facts).toMatchObject({ rosterComplete: true, queueThreshold: 2 });
    expect(facts.subjects.map(subject => subject.binding.threadId)).toEqual(['parent', 'current']);
    expect(threadObservationForAudience(facts, 'coordinator')).toMatchObject({ subjects: [
      { subjectRole: 'coordinator' }, { subjectRole: 'implementer', issue: 793, actionable: false },
    ] });
    expect(timeouts).toEqual([100, 90]);
    expect(activeWorkerCount(config, facts, Date.now())).toBe(1);
    expect(activeWorkerCount(config, await threadObservationSensor(config, config.id, { tasks: [] }), Date.now())).toBe(0);
    for (const snapshot of [null, { tasks: [row(795, 'missing')] }]) {
      const missing = await threadObservationSensor(config, config.id, snapshot);
      expect(missing).toMatchObject({ rosterComplete: false });
      expect(activeWorkerCount(config, missing, Date.now())).toBeNull();
    }

    // The coordinator metadata can consume the whole budget before a current worker is read.
    timing.readMs = 100;
    execute.mockClear();
    const exhausted = await threadObservationSensor(config, config.id, board);
    expect(execute).toHaveBeenCalledOnce();
    expect(exhausted.subjects[1]).toMatchObject({ status: 'unknown', reason: 'Thread observation deadline elapsed' });
    expect(activeWorkerCount(config, exhausted, Date.now())).toBeNull();

    const key = sessionBindingKey(role, 'current', '793');
    store.update((state, save) => { state!.bindings[key].status = 'stale'; save(state!); });
    timing.readMs = 10;
    execute.mockClear();
    const stale = await threadObservationSensor(config, config.id, board);
    expect(execute).toHaveBeenCalledOnce();
    expect(stale).toMatchObject({ rosterComplete: false, subjects: [{ subjectRole: 'coordinator' }] });
    expect(activeWorkerCount(config, stale, Date.now())).toBeNull();

    // An older receipt can still pass placement validation by session, but a wrong key is not a current binding.
    store.update((state, save) => {
      state!.bindings[sessionBindingKey(role, 'obsolete-key', '793')] = { ...state!.bindings[key], status: 'registered' };
      delete state!.bindings[key];
      save(state!);
    });
    execute.mockClear();
    const misplaced = await threadObservationSensor(config, config.id, board);
    expect(misplaced).toMatchObject({ rosterComplete: false, subjects: [{ subjectRole: 'coordinator' }] });
    expect(execute).toHaveBeenCalledOnce();

    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 100).mockReturnValueOnce(now);
    try {
      const expired = await threadObservationSensor(config, config.id, board);
      expect(expired).toMatchObject({ rosterComplete: false, subjects: [{ subjectRole: 'coordinator', status: 'unknown' }] });
    } finally { clock.mockRestore(); }
  } finally {
    execute.mockRestore();
    vi.useRealTimers();
  }
});
