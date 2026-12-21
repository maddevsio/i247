import { caller, configure, fixture, invoke, profile, prompt, role } from '../fixtures/onboarding/startup-native.js';
import { beforeEach, expect, it, vi } from 'vitest';
import { observeT3ScheduleDestination, writeT3Schedule } from '../../src/ade/t3/observe.js';
import { registerBinding } from '../../src/config/state/bindings.js';
import { setOwnerStop } from '../../src/state/resume.js';
import { projectedThread } from '../fixtures/runtime/t3-transport.js';

const threadId = 'portable-thread';
const timer = {
  id: 'retained-timer', title: 'i247:target:tick', enabled: true, prompt, projectId: 'project', threadId,
  threadMode: 'continue' as const, schedule: { type: 'interval' as const, everyMs: 300_000 },
};

function snapshot(tasks: typeof timer[]) {
  return { environmentId: 'local-t3', timeZone: 'UTC', kind: 't3-schedules' as const, tasks,
    thread: { ...projectedThread(threadId), projectId: timer.projectId, runtimeMode: 'auto' as const, interactionMode: 'default' as const,
      modelSelection: { instanceId: 'codex', model: profile.model, options: [
        { id: 'reasoningEffort', value: profile.effort }, { id: 'serviceTier', value: profile.options.serviceTier },
      ] } } };
}

function apply() {
  return invoke(['schedule', 'apply', '--id', 'tick', '--role', role, '--session', threadId]);
}

beforeEach(() => {
  configure('ade');
  registerBinding(fixture.config, role, threadId, 'controlled T3 binding');
});

it.each([{ tasks: [] }, { tasks: [{ ...timer, id: 'lookalike' }] }])('refuses a missing retained timer before adopting or creating a replacement (%j)', async ({ tasks }) => {
  vi.mocked(observeT3ScheduleDestination).mockResolvedValueOnce(snapshot([timer])).mockResolvedValue(snapshot(tasks));
  await apply();
  await expect(apply()).rejects.toThrow('Retained T3 timer retained-timer');
  expect(writeT3Schedule).not.toHaveBeenCalled();
});

it.each([{ tasks: [] }, { tasks: [{ ...timer, enabled: false }] }])('admits no T3 write after STOP arrives during readback (%j)', async ({ tasks }) => {
  vi.mocked(observeT3ScheduleDestination).mockImplementationOnce(async () => {
    await Promise.resolve();
    setOwnerStop(fixture.config, 'owner-stop:target', 'controlled STOP during readback');
    return snapshot(tasks);
  });
  await expect(apply()).rejects.toThrow('STOP');
  expect(writeT3Schedule).not.toHaveBeenCalled();
});

it.each([false, true])('uses the transport admission guard when enabling a portable timer (STOP before dispatch: %s)', async stopped => {
  const observe = vi.mocked(observeT3ScheduleDestination);
  observe.mockResolvedValueOnce(snapshot([{ ...timer, enabled: false }])).mockResolvedValue(snapshot([timer]));
  const sent = vi.fn();
  vi.mocked(writeT3Schedule).mockImplementationOnce(async (_environment, request, admit) => {
    if (stopped) setOwnerStop(fixture.config, 'owner-stop:target', 'controlled STOP before WebSocket dispatch');
    admit!();
    sent(request);
  });
  if (stopped) {
    await expect(apply()).rejects.toThrow('STOP');
    expect(sent).not.toHaveBeenCalled();
    expect(observe).toHaveBeenCalledTimes(1);
    return;
  }
  await apply();
  expect(sent).toHaveBeenCalledExactlyOnceWith({ tag: 'scheduledTasks.setEnabled', payload: { id: timer.id, enabled: true } });
});

it.each([
  ['5m', 300], ['1h', 3600], ['120m', 7200], ['1h30m', 5400], ['56h', 201600], ['3d', 259200],
])('reads and reuses a portable T3 timer for %s and equivalent seconds', async (interval, intervalSeconds) => {
  configure('ade', true, { timing: undefined, interval });
  caller('t3');
  expect(JSON.parse(await invoke(['config', 'check']))).toMatchObject({ valid: true });
  const everyMs = intervalSeconds * 1000;
  const nextRunAt = new Date(Date.parse('2026-12-21T23:59:00Z') + everyMs).toISOString();
  const observed = { ...timer, schedule: { ...timer.schedule, everyMs }, nextRunAt };
  vi.mocked(observeT3ScheduleDestination).mockResolvedValue(snapshot([observed]));
  await apply();
  configure('ade', true, { timing: { kind: 'interval', intervalSeconds } });
  expect(JSON.parse(await apply())).toMatchObject({ action: 'reused', candidates: [{ task: observed }] });
  expect(JSON.parse(await invoke(['startup', '--ade', 't3']))).toMatchObject({
    schedules: [{ id: 'tick', status: 'match', candidates: [{ task: observed }] }],
  });
  expect(writeT3Schedule).not.toHaveBeenCalled();
});
