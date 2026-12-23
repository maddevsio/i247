import { asymmetric } from '../../fixtures/assertions/asymmetric.js';
import { native, orcaScheduleFixture } from '../../fixtures/runtime/orca-schedule-fixture.js';
import { writeFileSync } from 'node:fs';
import { expect, it, onTestFinished, vi } from 'vitest';
import { parseConfig } from '../../../src/config/config.js';
import { registerBinding } from '../../../src/config/state/bindings.js';
import { runCli } from '../../../src/cli/cli.js';
import * as t3 from '../../../src/ade/t3/observe.js';
import { saveObservation } from '../../../src/schedules/schedule-observations.js';
import { requireRetiredOwners } from '../../../src/schedules/schedule-retirement.js';
import { scheduleStore } from '../../../src/schedules/schedule-store.js';
import { configuration } from '../../fixtures/config-fixture.js';

it('normalizes durations and refuses unsupported timer work before dispatch', () => {
  const input = (timing: unknown, contents: unknown = native.contents, backend = native.backend) => ({
    ...configuration(), context: {},
    scheduling: { command: ['t3'], schedules: { trial: { ...native, timing, contents, backend } } },
  });
  expect(parseConfig(input(native.timing)).scheduling?.schedules.trial)
    .toEqual(parseConfig(input({ kind: 'interval', intervalSeconds: 300 })).scheduling?.schedules.trial);
  for (const interval of ['7m', '500ms', '0m', 'bad', '366d']) {
    expect(() => parseConfig(input({ kind: 'interval', interval }))).toThrow(/trial.*(interval|timing)|trial.*Orca/);
  }
  expect(() => parseConfig(input({ ...native.timing, intervalSeconds: 300 }))).toThrow('Conflicting duration fields');
  const sensor = { kind: 'sensors', sensors: ['capacity'], condition: 'changed' };
  for (const backend of ['orca', 't3']) expect(() => parseConfig(input(native.timing, sensor, backend))).toThrow('trial');
  expect(() => parseConfig(input(native.timing, native.contents, 'i247'))).toThrow('trial');
});

it('recovers a disabled create after reply loss and checks the exact timer during admission and STOP', async () => {
  const { store, timer, creations, setRuns, apply, admit, status, output } = await orcaScheduleFixture();
  await apply();
  expect(timer.enabled).toBe(true);
  expect(store.read()!.schedules).toHaveProperty(['["orca","trial","timer-id"]', 'enabled'], true);
  await admit();
  const scheduledFor = Date.now() - 300_000;
  const active = { id: 'active', automationId: timer.id, status: 'running', trigger: 'scheduled', scheduledFor, chatSessionId: 'chat-id' };
  setRuns([active]);
  await expect(admit()).rejects.toThrow('earlier run');
  store.update((state, save) => { state!.stop = { active: true, source: 'OWNER STOP' }; save(state!); });
  await expect(admit()).rejects.toThrow('STOP');
  await expect(apply()).rejects.toThrow('previously admitted runs');
  expect(timer.enabled).toBe(false);
  setRuns([{ ...active, status: 'completed' }]);
  await apply();
  expect(store.read()!.schedules).toHaveProperty(['["orca","trial","timer-id"]', 'enabled'], false);
  await status();
  expect(output.mock.lastCall?.[0]).toContain('role turn: succeeded');
  expect(creations()).toBe(1);
});

it('leaves conflicting timers untouched and verifies current cadence, owner and chat after restart', async () => {
  const { config, timer, faults, apply, admit, status, output, setRuns } = await orcaScheduleFixture();
  await status();
  expect(output.mock.lastCall?.[0]).toContain('Orca missing');
  await expect(admit()).rejects.toThrow('timer or destination changed');
  for (const problem of ['paused', 'closed'] as const) {
    faults[problem] = true;
    await expect(apply()).rejects.toThrow('one open bot chat');
    faults[problem] = false;
  }
  faults.createLost = false;
  faults.ignoreEdit = true;
  await expect(apply()).rejects.toThrow('enabled state could not be verified');
  faults.ignoreEdit = false;
  await apply();
  timer.nextRunAt = Date.now() + 300_000;
  await apply();
  setRuns([{ id: 'run', automationId: timer.id, status: 'running', trigger: 'scheduled',
    scheduledFor: Math.floor(Date.now() / 60_000) * 60_000, chatSessionId: null }]);
  await admit();
  await status();
  expect(output.mock.lastCall?.[0]).toContain('role turn: unknown');
  faults.duplicate = true;
  await expect(apply()).rejects.toThrow('Multiple Orca timers');
  await status();
  expect(output.mock.lastCall?.[0]).toContain('Orca unavailable');
  faults.duplicate = false;
  timer.rrule = '*/10 * * * *';
  await expect(apply()).rejects.toThrow('cadence or precheck differs');
  timer.rrule = '*/5 * * * *';
  registerBinding(config, 'coordinator', 'new-owner-thread', 'observed');
  await expect(admit()).rejects.toThrow('unchanged owner');
});

it('keeps enabled and previously admitted work with its original timer owner', async () => {
  const { file, store, config, timer, faults, apply, output, setRuns, write } = await orcaScheduleFixture();
  const digestStore = scheduleStore(config.root);
  const oldDigest = { at: Date.now(), data: 'prior', active: true, failed: true, dispatchUnconfirmed: true };
  digestStore.save({ '["trial","supervisor","chat-id"]': oldDigest });
  await expect(apply()).rejects.toThrow('prior digest request');
  digestStore.save({ '["trial","supervisor","chat-id"]': { ...oldDigest, dispatchUnconfirmed: false },
    '["other","supervisor","chat-id"]': oldDigest });
  await apply();
  write({ ...native, backend: 'i247', contents: { kind: 'sensors', sensors: ['capacity'], condition: 'changed' } });
  const pass = () => runCli(['schedule', 'run', '--config', file], output);
  await expect(pass()).rejects.toThrow('verify retirement of the prior backend');
  write({ ...native, enabled: false });
  faults.lostBot = true;
  await apply();
  faults.lostBot = false;
  await requireRetiredOwners(config, store.read(), 'trial', 'i247');
  write({ ...native, backend: 'i247', contents: { kind: 'sensors', sensors: ['capacity'], condition: 'changed' } });
  timer.enabled = true;
  await expect(pass()).rejects.toThrow('prior Orca automation');
  timer.enabled = false;
  setRuns([{ id: 'active', automationId: timer.id, status: 'running', trigger: 'scheduled', scheduledFor: null, chatSessionId: null }]);
  await expect(pass()).rejects.toThrow('unresolved work');
  write(native);
  await expect(apply()).rejects.toThrow('Prior Orca runs are unresolved');
  setRuns([]);
  await apply();
  await runCli(['schedule', 'admit', '--config', file, '--id', 'trial'], output);
  expect(store.read()!.schedules).toHaveProperty(['["orca","trial","timer-id"]', 'enabled'], true);
});

it('rechecks STOP at the admission boundary and refuses a renamed bound automation', async () => {
  const { store, timer, apply, admit, onRuns, setRuns, write } = await orcaScheduleFixture();
  const stop = (active: boolean) => store.update((state, save) => {
    state!.stop = { active, source: 'OWNER STOP' };
    save(state!);
  });
  onRuns(() => stop(true));
  await expect(apply()).rejects.toThrow('STOP or target changed');
  stop(false);
  onRuns(() => {});
  const hourly = { ...native, timing: { kind: 'interval', interval: '1h' } };
  timer.rrule = '0 * * * *';
  write(hourly);
  await apply();
  onRuns(() => stop(true));
  await expect(admit()).rejects.toThrow('skipped by STOP');
  timer.name = 'Renamed';
  await expect(apply()).rejects.toThrow('name no longer matches');
  timer.name = `i247:${store.read()!.installation.id}:trial`;
  stop(false);
  onRuns(() => {});
  setRuns([{ id: 'manual', automationId: timer.id, status: 'running', trigger: 'manual', scheduledFor: null, chatSessionId: null }]);
  await expect(admit()).rejects.toThrow('earlier run');
  store.update((state, save) => { delete state!.schedules; save(state!); });
  await expect(admit()).rejects.toThrow('observed timer and unchanged owner');
});

it('reports a missing local CLI without starting or mutating a timer', async () => {
  const { config, output, status } = await orcaScheduleFixture();
  vi.stubEnv('ORCA_CLI_COMMAND', undefined);
  vi.stubEnv('XDG_CONFIG_HOME', config.root);
  vi.stubEnv('PATH', '');
  await status();
  expect(output.mock.lastCall?.[0]).toContain('Local Orca CLI unavailable');
});

it('reports unknown native status fields and rejects an operator-supplied Orca observation', async () => {
  const { file, store, timer, faults, apply, status, output, write } = await orcaScheduleFixture();
  const paused = { ...native, enabled: false };
  write(paused);
  await apply();
  expect(output.mock.lastCall?.[0]).toContain('No native Orca timer observed');
  write({ ...paused, enabled: true });
  await apply();
  await status();
  expect(output.mock.lastCall?.[0]).toContain('enabled · next unknown');
  faults.lostBot = true;
  await status();
  expect(output.mock.lastCall?.[0]).toContain('Target: supervisor · Orca unknown');
  const receipt = file + '.receipt.json';
  writeFileSync(receipt, JSON.stringify(store.read()?.schedules?.[`["orca","trial","${timer.id}"]`]));
  await expect(runCli(['schedule', 'bind', '--config', file, '--role', 'coordinator', '--session',
    'coordinator-thread', '--input-file', receipt], output)).rejects.toThrow('verified local Orca automation receipts');
});

it('holds both replacement routes while work from a disabled T3 timer remains admitted', async () => {
  const { config, store, file, apply, commands, write, output } = await orcaScheduleFixture();
  saveObservation(config, { installationId: store.read()!.installation.id, scheduleId: 'trial', backend: 't3',
    schedulerId: 'prior-t3', observedAt: new Date().toISOString(), source: 'observed disabled T3 timer',
    availability: 'observed', enabled: false, nextRunAt: null, ownerSession: null, recipients: { retired: 'old-thread' },
    acceptedRevision: null, timing: null, contents: null });
  const drain = vi.spyOn(t3, 'requireT3ScheduleDrained').mockRejectedValue(new Error('previously admitted T3 work'));
  onTestFinished(() => drain.mockRestore());
  await expect(apply()).rejects.toThrow('previously admitted T3 work');
  expect(commands.some(words => words[1] === 'create')).toBe(false);
  write({ ...native, backend: 'i247', contents: { kind: 'sensors', sensors: ['capacity'], condition: 'changed' } });
  await expect(runCli(['schedule', 'run', '--config', file], output)).rejects.toThrow('previously admitted T3 work');
  expect(drain).toHaveBeenCalledWith('prior-t3', ['old-thread'], config.t3?.environmentId);
  drain.mockResolvedValue();
  write(native);
  await apply();
  await runCli(['schedule', 'admit', '--config', file, '--id', 'trial'], output);
});

it.each([
  { kind: 'cron', expression: '0 9 * * 1-5', timezone: 'Europe/Moscow' },
  { kind: 'rrule', expression: 'FREQ=WEEKLY;BYDAY=MO,WE;BYHOUR=9;BYMINUTE=0', timezone: 'Europe/Moscow' },
  { kind: 'rrule', expression: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0;BYSECOND=0;WKST=MO', timezone: 'Europe/Moscow' },
])('passes the calendar trigger unchanged and reuses its read-back automation', async timing => {
  const { write, apply, admit, timer, commands, creations, store } = await orcaScheduleFixture();
  write({ ...native, timing });
  await apply();
  expect(commands.find(words => words[1] === 'create')).toEqual(asymmetric.arrayContaining(['--trigger', timing.expression, '--timezone', timing.timezone]));
  expect(timer).toMatchObject({ rrule: timing.expression, timezone: timing.timezone, enabled: true });
  expect(store.read()!.schedules).toHaveProperty(['["orca","trial","timer-id"]', 'timing'], timing);
  await apply();
  await admit();
  expect(creations()).toBe(1);
});

it.each([true, false])('refuses native create without recording or enabling a timer (trigger diagnostic: %s)', async triggerDiagnostic => {
  const { write, apply, faults, commands, store } = await orcaScheduleFixture();
  const expression = 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0;COUNT=7';
  write({ ...native, timing: { kind: 'rrule', expression, timezone: 'Europe/Moscow' } });
  faults.scheduleError = triggerDiagnostic
    ? `Invalid automation trigger: ${expression}. RRULE part "COUNT=7" is not supported.`
    : 'Unknown provider: fixture.';
  await expect(apply()).rejects.toThrow(triggerDiagnostic ? faults.scheduleError : 'Orca disabled create could not be verified');
  expect(commands.at(-1)?.slice(0, 2)).toEqual(['automations', triggerDiagnostic ? 'create' : 'list']);
  expect(store.read()!.schedules).toBeUndefined();
});
