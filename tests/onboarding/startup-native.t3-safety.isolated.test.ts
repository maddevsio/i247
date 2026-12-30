import { caller, configure, fixture, invoke, profile, prompt, role, updateStartupConfig } from '../fixtures/onboarding/startup-native.js';
import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { beforeEach, expect, it, vi } from 'vitest';
import { observeT3ScheduleDestination, writeT3Schedule } from '../../src/ade/t3/observe.js';
import { registerBinding } from '../../src/config/state/bindings.js';
import { coreStore } from '../../src/config/state/core-store.js';
import { setOwnerStop } from '../../src/state/resume.js';
import { projectedThread } from '../fixtures/runtime/t3-transport.js';

const threadId = 'portable-thread';
const timer = {
  id: 'retained-timer', title: 'i247:target:tick', enabled: true, prompt, projectId: 'project', threadId,
  threadMode: 'continue' as const, schedule: { type: 'interval' as const, everyMs: 300_000 },
};

type ObservedTask = Awaited<ReturnType<typeof observeT3ScheduleDestination>>['tasks'][number];

function snapshot(tasks: ObservedTask[], timeZone = 'UTC') {
  return { environmentId: 'local-t3', home: '/fixture', timeZone, kind: 't3-schedules' as const, tasks,
    thread: { ...projectedThread(threadId), projectId: timer.projectId, runtimeMode: 'auto' as const, interactionMode: 'default' as const,
      modelSelection: { instanceId: 'codex', model: profile.model, options: [
        { id: 'reasoningEffort', value: profile.effort }, { id: 'serviceTier', value: profile.options.serviceTier },
      ] } } };
}

function apply(format = 'json') {
  return invoke(['schedule', 'apply', '--id', 'tick', '--role', role, '--session', threadId], format);
}

async function refuseWithoutWrite(reason: string | RegExp) {
  await expect(apply()).rejects.toThrow(reason);
  expect(writeT3Schedule).not.toHaveBeenCalled();
}

beforeEach(() => {
  configure('ade');
  registerBinding(fixture.config, role, threadId, 'controlled T3 binding');
});

it.each([{ tasks: [] }, { tasks: [{ ...timer, id: 'lookalike' }] }])('refuses a missing retained timer before adopting or creating a replacement (%j)', async ({ tasks }) => {
  vi.mocked(observeT3ScheduleDestination).mockResolvedValueOnce(snapshot([timer])).mockResolvedValue(snapshot(tasks));
  await apply();
  await refuseWithoutWrite('Retained T3 timer retained-timer');
});

it.each([{ tasks: [] }, { tasks: [{ ...timer, enabled: false }] }])('admits no T3 write after STOP arrives during readback (%j)', async ({ tasks }) => {
  vi.mocked(observeT3ScheduleDestination).mockImplementationOnce(async () => {
    await Promise.resolve();
    setOwnerStop(fixture.config, 'owner-stop:target', 'controlled STOP during readback');
    return snapshot(tasks);
  });
  await refuseWithoutWrite('STOP');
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

it.each([
  ['cron', '0 9 * * 1-5', [1, 2, 3, 4, 5]],
  ['rrule', 'FREQ=WEEKLY;BYDAY=MO,WE;BYHOUR=9;BYMINUTE=0', [1, 3]],
  ['rrule', 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0', undefined],
])('creates and reads back the exact %s wall-clock schedule and retains its ID', async (kind, expression, weekdays) => {
  const timezone = 'Etc/UTC';
  configure('ade', true, { timing: { kind, expression, timezone } });
  caller('t3');
  expect(JSON.parse(await invoke(['config', 'check']))).toMatchObject({ valid: true });

  const read = vi.mocked(observeT3ScheduleDestination);
  read.mockResolvedValueOnce(snapshot([], timezone));
  const schedule = { type: 'fixed_time' as const, timeOfDay: '09:00', ...(weekdays && { weekdays }) };
  const observed = { ...timer, schedule, nextRunAt: '2026-12-23T09:00:00Z' };
  vi.mocked(writeT3Schedule).mockImplementationOnce(async (_environment, request, admit) => {
    admit!();
    expect(request.tag).toBe('scheduledTasks.upsert');
    expect(request.payload).toMatchObject({ schedule: { ...schedule, weekdays: weekdays ?? [0, 1, 2, 3, 4, 5, 6] } });
    observed.id = 'scheduled-task:' + (request.payload as { commandId: string }).commandId;
    read.mockResolvedValue(snapshot([observed], timezone));
  });

  expect(JSON.parse(await apply())).toMatchObject({ action: 'created', compatibility: asymmetric.stringContaining('subset'), candidates: [{ task: { id: observed.id } }] });
  expect(JSON.parse(await apply())).toMatchObject({ action: 'reused', candidates: [{ task: { id: observed.id } }] });
  expect(JSON.parse(await invoke(['startup', '--ade', 't3']))).toMatchObject({
    schedules: [{ id: 'tick', status: 'match', candidates: [{ task: { id: observed.id, schedule } }] }],
  });
  expect(await apply('text')).toContain('Native schedule:');
  expect(writeT3Schedule).toHaveBeenCalledTimes(1);
});

const refusedCron = {
  '*/15 * * * *': 'single minute and hour',
  '0 25 * * *': 'Invalid cron rule',
};
const refusedRrules = {
  'FREQ=DAILY;BYHOUR=9;BYMINUTE=0;COUNT=5': 'COUNT',
  'FREQ=WEEKLY;BYHOUR=9;BYMINUTE=0': 'explicit BYDAY',
  'FREQ=DAILY;BYMINUTE=0': 'one BYHOUR and BYMINUTE',
  'FREQ=DAILY;BYHOUR=9': 'one BYHOUR and BYMINUTE',
  'FREQ=DAILY;BYDAY=1MO;BYHOUR=9;BYMINUTE=0': 'unqualified weekdays',
  'FREQ=DAILY;BYHOUR=24;BYMINUTE=0': 'wall-clock range',
  'FREQ=MINUTELY;INTERVAL=15': 'INTERVAL',
  'FREQ=DAILY;BYHOUR=9;BYMINUTE=0;BYMINUTE=1': 'repeated RRULE field',
};

it.each([
  ...Object.entries(refusedCron).map(([expression, reason]) => ({ kind: 'cron', expression, hostZone: 'Etc/UTC', reason })),
  ...Object.entries(refusedRrules).map(([expression, reason]) => ({ kind: 'rrule', expression, hostZone: 'Etc/UTC', reason })),
  { kind: 'cron', expression: '0 9 * * 1-5', hostZone: 'Europe/Berlin', reason: 'differs from scheduler time zone' },
  { kind: 'cron', expression: '0 9 * * 1-5', hostZone: 'Invalid/Zone', reason: 'Unrecognized scheduler time zone' },
])('refuses incompatible $kind $expression before touching the existing timer', async ({ kind, expression, hostZone, reason }) => {
  configure('ade', true, { timing: { kind, expression, timezone: 'Etc/UTC' } });
  caller('t3');
  vi.mocked(observeT3ScheduleDestination).mockResolvedValue(snapshot([timer], hostZone));
  await expect(apply()).rejects.toThrow(reason);
  expect(JSON.parse(await invoke(['startup', '--ade', 't3']))).toMatchObject({
    schedules: [{ status: 'incompatible', next: asymmetric.stringContaining(reason) }],
  });
  expect(writeT3Schedule).not.toHaveBeenCalled();
});

it.each(['Invalid/Zone', '+03:00'])('refuses a non-IANA calendar zone %s in config check', async timezone => {
  configure('ade', true, { timing: { kind: 'cron', expression: '0 9 * * 1-5', timezone } });
  expect(JSON.parse(await invoke(['config', 'check']))).toMatchObject({ valid: false, problems: [
    { path: 'scheduling.schedules.tick.timing.timezone', problem: 'Expected an IANA time zone' },
  ] });
});

it('refuses to record a reused calendar timer when STOP arrives during T3 readback', async () => {
  configure('ade', true, { timing: { kind: 'cron', expression: '0 9 * * 1-5', timezone: 'Etc/UTC' } });
  vi.mocked(observeT3ScheduleDestination).mockImplementationOnce(async () => {
    setOwnerStop(fixture.config, 'owner-stop:target', 'controlled STOP during reuse readback');
    return snapshot([{ ...timer, schedule: { type: 'fixed_time', timeOfDay: '09:00', weekdays: [1, 2, 3, 4, 5] } }], 'Etc/UTC');
  });
  await expect(apply()).rejects.toThrow('STOP before recording');
  expect(coreStore(fixture.config).read()!.schedules).toBeUndefined();
  expect(writeT3Schedule).not.toHaveBeenCalled();
});

it('admits one timer write and records no receipt when its effective model changes on readback', async () => {
  const before = snapshot([{ ...timer, enabled: false }]);
  const after = snapshot([timer]);
  after.thread.modelSelection.model = 'changed-model';
  vi.mocked(observeT3ScheduleDestination).mockResolvedValueOnce(before).mockResolvedValueOnce(after);
  const result = apply();
  await expect(result).rejects.toThrow(/tick: mismatch.*T3 profile mismatch.*model: mismatch/s);
  await expect(result).rejects.not.toThrow('parameters: undefined');
  expect(writeT3Schedule).toHaveBeenCalledTimes(1);
  expect(observeT3ScheduleDestination).toHaveBeenCalledTimes(2);
  expect(coreStore(fixture.config).read()!.schedules).toBeUndefined();
});

function unrequestedTiers(tasks: ObservedTask[], tiers: string[]) {
  const observation = snapshot(tasks);
  const selection = observation.thread.modelSelection;
  selection.options = [selection.options[0], ...tiers.map(value => ({ id: 'serviceTier', value }))];
  return observation;
}

it('refuses contradictory unrequested settings before writing, regardless of row order', async () => {
  updateStartupConfig(config => { delete config.profiles.worker.options; });
  for (const tiers of [['priority', 'default'], ['default', 'priority']]) {
    vi.mocked(observeT3ScheduleDestination).mockResolvedValue(unrequestedTiers([], tiers));
    const diagnostic: unknown = JSON.parse(await invoke(['diagnostics', '--id', 'tick']));
    expect(diagnostic).toMatchObject({ status: 'unknown', profile: asymmetric.arrayContaining([
      asymmetric.objectContaining({ field: 'serviceTier', verdict: 'unknown', next: asymmetric.stringContaining('contradictory') }),
    ]) });
    await refuseWithoutWrite('serviceTier: unknown');
  }
});

it('permits identical unrequested options but records no receipt when those options conflict after enabling', async () => {
  updateStartupConfig(config => { delete config.profiles.worker.options; });
  const observe = vi.mocked(observeT3ScheduleDestination);
  observe.mockResolvedValueOnce(unrequestedTiers([{ ...timer, enabled: false }], ['default', 'default']))
    .mockResolvedValue(unrequestedTiers([timer], ['default', 'priority']));
  await expect(apply()).rejects.toThrow(/could not be verified.*serviceTier: unknown/s);
  await expect(apply()).rejects.toThrow('serviceTier: unknown');
  expect(writeT3Schedule).toHaveBeenCalledTimes(1);
  expect(coreStore(fixture.config).read()!.schedules).toBeUndefined();
});

it('classifies malformed option readback without attempting a timer write', async () => {
  const base = snapshot([]);
  vi.mocked(observeT3ScheduleDestination).mockResolvedValue({
    ...base, thread: { ...base.thread, modelSelection: { ...base.thread.modelSelection, options: [{ id: 123, value: true }] } },
  });
  const diagnostic: unknown = JSON.parse(await invoke(['diagnostics', '--id', 'tick']));
  expect(diagnostic).toHaveProperty('profile', asymmetric.arrayContaining([{
    field: 'reasoningEffort', verdict: 'unknown', source: 'T3 bound thread model selection',
    next: 'Inspect the effective profile for the same target before applying the affected action.',
  }]));
  await refuseWithoutWrite('reasoningEffort: unknown');
});

it('retains a valid effort mismatch beside malformed tier evidence in either row order', async () => {
  updateStartupConfig(config => { config.profiles.worker.effort = 'medium'; });
  const observed = snapshot([timer]);
  const options = [{ id: 'reasoningEffort', value: 'low' }, { id: 'serviceTier', value: 7 }];
  for (const rows of [options, options.toReversed()]) {
    vi.mocked(observeT3ScheduleDestination).mockResolvedValue({
      ...observed, thread: { ...observed.thread, modelSelection: { ...observed.thread.modelSelection, options: rows } },
    });
    const diagnostic: unknown = JSON.parse(await invoke(['diagnostics', '--id', 'tick']));
    expect(diagnostic).toMatchObject({ status: 'mismatch', profile: asymmetric.arrayContaining([
      asymmetric.objectContaining({ field: 'reasoningEffort', verdict: 'mismatch' }),
      asymmetric.objectContaining({ field: 'serviceTier', verdict: 'unknown' }),
    ]) });
    await refuseWithoutWrite(/tick: mismatch.*reasoningEffort: mismatch/s);
  }
});


it('reuses the retained Astra medium/default timer once the effective options are available', async () => {
  const astra = { provider: 'codex', model: 'gpt-6.3-astra', effort: 'medium', options: { serviceTier: 'default' } };
  updateStartupConfig(config => { config.profiles.worker = astra; });
  const observed = snapshot([timer]);
  const modelSelection = { instanceId: astra.provider, model: astra.model };
  const read = vi.mocked(observeT3ScheduleDestination);
  read.mockResolvedValue({ ...observed, thread: { ...observed.thread, modelSelection } });

  const diagnostic = await invoke(['diagnostics', '--id', 'tick'], 'text');
  expect(diagnostic).toContain('tick: unknown');
  expect(diagnostic).toContain('T3 profile could not be verified');
  expect(diagnostic).toContain('Continue inspecting other roles and schedules');
  expect(diagnostic).not.toMatch(/mismatch|parameters:/);
  await expect(apply()).rejects.toThrow('tick: unknown');
  expect(coreStore(fixture.config).read()!.schedules).toBeUndefined();

  const options = [{ id: 'reasoningEffort', value: astra.effort }, { id: 'serviceTier', value: astra.options.serviceTier }];
  read.mockResolvedValue({ ...observed, thread: { ...observed.thread, modelSelection: { ...modelSelection, options } } });
  await apply();
  expect(JSON.parse(await apply())).toMatchObject({ action: 'reused', candidates: [{ task: { id: timer.id } }] });
  expect(writeT3Schedule).not.toHaveBeenCalled();
});

it('uses observed effort despite an unrelated malformed option row', async () => {
  const observed = snapshot([timer]);
  const [effort, tier] = observed.thread.modelSelection.options;
  const options = [effort, tier, { id: '', value: true }];
  vi.mocked(observeT3ScheduleDestination).mockResolvedValue({
    ...observed, thread: { ...observed.thread, modelSelection: { ...observed.thread.modelSelection, options } },
  });
  expect(JSON.parse(await apply())).toMatchObject({ action: 'reused' });
  effort.value = 'medium';
  await refuseWithoutWrite(/tick: mismatch.*reasoningEffort: mismatch/s);
});
