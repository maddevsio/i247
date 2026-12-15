import * as runtime from '../../src/runtime/loaded-runtime.js';
import { processInstance } from '../../src/platform/process-instance.js';
import * as ownership from '../../src/schedules/schedule-ownership.js';
import { mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { expect, it, vi, onTestFinished } from 'vitest';
import { stringify } from 'yaml';
import { runSchedules, scheduleRunner } from '../../src/schedules/schedule-run.js';
import { coreStore } from '../../src/config/state/core-store.js';
import { resumeOwnerStop } from '../../src/state/resume.js';
import { runCli } from '../../src/cli/cli.js';
import { configuration } from '../fixtures/config-fixture.js';
import { schedulingSchema } from '../../src/config/schedule-config.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { scheduleFixture } from '../fixtures/schedule-fixture.js';
import { bindScheduleObservation, scheduleStatus } from '../../src/schedules/schedule-observations.js';
import { desiredRevision } from '../../src/config/state/config-adoption.js';
import { registerBinding } from '../../src/config/state/bindings.js';
import type { ScheduleObservation } from '../../src/config/state/schema.js';

function managedSchedule() {
  const s = scheduleFixture('changed');
  const managed = temporaryDirectory('schedule-core-'); onTestFinished(managed.remove);
  s.config.state.directory = managed.path + '/managed';
  s.config.scheduling!.schedules.quota.audience = ['supervisor'];
  const store = coreStore(s.config); store.initialize();
  store.update((state, save) => { state!.recovery.hold = false; save(state!); });
  return { ...s, store };
}

it('records actual recurring process/revision/attempt receipts without treating dry-run as consumption', async () => {
  const s = managedSchedule(), now = Date.parse('2026-11-17T17:00:00Z'), send = vi.fn();
  try {
    const before = s.store.read();
    await runSchedules(s.config, 'example', true, { driver: { send }, now: () => now });
    expect(s.store.read()).toEqual(before);
    expect(send).not.toHaveBeenCalled();
    const runner = scheduleRunner(s.config, 'example', false, { driver: { send }, now: () => now });
    try {
      await runner.pass();
      const report = scheduleStatus(s.config, now);
      expect(report).toMatchObject({ healthy: false, schedules: [{ status: 'active', observations: [{
        schedulerId: String(process.pid), acceptedRevision: report.schedules[0].expectedRevision,
        nextRunAt: new Date(now + 10000).toISOString(), lastAttempt: { result: 'success' },
      }] }] });
    } finally { runner.release(); }
    expect(Object.values(s.store.read()!.schedules!)).toEqual([expect.objectContaining({
      enabled: false, nextRunAt: null, source: 'Actual foreground i247 schedule pass release',
    })]);
    await runSchedules(s.config, 'example', false, { driver: { send }, now: () => now + 1000 });
    expect(scheduleStatus(s.config, now + 1000).schedules[0].observations[0].lastAttempt!.at).toBe(new Date(now).toISOString());
    expect(send).toHaveBeenCalledTimes(1);
  } finally { s.directory.remove(); }
});

it('records the launcher and loaded SHA for a real one-shot attempt without attributing inherited attempts', async () => {
  const s = managedSchedule(), now = Date.parse('2026-11-17T17:00:00Z');
  const launcher = s.directory.path + '/bin/i247', sha = 'a'.repeat(40);
  vi.stubEnv('I247_INVOKED_LAUNCHER', launcher);
  const loaded = vi.spyOn(runtime, 'loadedRuntime').mockReturnValue({ root: s.directory.path, sha, activeAtStartup: true });
  try {
    const driver = { send: vi.fn() };
    await runSchedules(s.config, 'example', false, { driver, now: () => now });
    expect(scheduleStatus(s.config, now).schedules[0].observations[0]).toMatchObject({
      invocation: { launcher, lastAttemptSha: sha }, lastAttempt: { result: 'success' },
    });
    await runSchedules(s.config, 'example', false, { driver, now: () => now + 1 });
    expect(scheduleStatus(s.config, now + 1).schedules[0].observations[0].invocation).toEqual({ launcher });
    vi.stubEnv('I247_INVOKED_LAUNCHER', 'relative-launcher');
    await runSchedules(s.config, 'example', false, { driver, now: () => now + 2 });
    expect(scheduleStatus(s.config, now + 2).schedules[0].observations[0].invocation).toBeUndefined();
  } finally { loaded.mockRestore(); vi.unstubAllEnvs(); s.directory.remove(); }
});

it('refuses an obsolete explicit pin before acquisition, preserving unknown liveness and actual current routing', async () => {
  const s = managedSchedule(), send = vi.fn(), now = Date.parse('2026-11-17T17:00:00Z');
  const pass = () => runSchedules(s.config, 'example', false, { driver: { send }, now: () => now });
  try {
    registerBinding(s.config, 'supervisor', 'replacement-thread', 'Actual recipient replacement');
    const before = s.store.read();
    await expect(runSchedules(s.config, 'example', true, { driver: { send }, now: () => now })).rejects.toThrow('obsolete or unavailable binding');
    expect(s.store.read()).toEqual(before);
    await expect(pass()).rejects.toThrow('obsolete or unavailable binding');
    expect(send).not.toHaveBeenCalled();
    expect(existsSync(s.directory.path + '/.state/schedule.json')).toBe(false);
    registerBinding(s.config, 'supervisor', 'thread-s', 'Explicit pin reconciled against host receipt');
    s.store.update((state, save) => { state!.bindings.supervisor.status = 'stale'; save(state!); });
    await expect(pass()).rejects.toThrow('obsolete or unavailable binding');
    expect(send).not.toHaveBeenCalled();
    registerBinding(s.config, 'supervisor', 'thread-s', 'Current recipient observed');
    expect((await pass()).messages).toHaveLength(1);
    expect(send).toHaveBeenCalledTimes(1);
  } finally { s.directory.remove(); }
});

function stoppedOneShot(s: ReturnType<typeof managedSchedule>, now: number) {
  const declaration = s.config.scheduling!.schedules.quota, at = new Date(now).toISOString();
  declaration.timing = { kind: 'once', at };
  s.store.update((state, save) => {
    state!.stop = { active: true, source: 'OWNER STOP' };
    state!.pending = [{ id: 'return-loan', source: 'Actual outstanding loan', obligation: 'Return temporary allocation' }]; save(state!);
  });
  const actual = processInstance(process.pid);
  if (actual.state !== 'running') throw new Error('Expected controlled current process');
  const receipt: ScheduleObservation = {
    processInstance: actual.identity,
    installationId: s.store.read()!.installation.id, scheduleId: 'quota', backend: 'i247', schedulerId: String(process.pid),
    observedAt: at, source: 'Actual current process/obligation receipt', availability: 'observed', enabled: true,
    nextRunAt: at, ownerSession: 'thread-c', recipients: { supervisor: 'thread-s' },
    acceptedRevision: desiredRevision(s.config), timing: declaration.timing, contents: declaration.contents, obligationId: 'return-loan',
  };
  return (change: Partial<ScheduleObservation>) => bindScheduleObservation(s.config, { role: 'coordinator', sessionId: 'thread-c' }, { ...receipt, ...change }, now);
}

it('permits only an explicitly bound pending one-shot under STOP and never reactivates its completed loan', async () => {
  const s = managedSchedule(), now = Date.parse('2026-11-17T17:00:00Z'), send = vi.fn();
  const pass = (dryRun = false) => runSchedules(s.config, 'example', dryRun, { driver: { send }, now: () => now });
  try {
    const bind = stoppedOneShot(s, now);
    expect(await pass()).toMatchObject({ stopped: { active: true }, messages: [] });
    const old = new Date(now - 25 * 60 * 1000).toISOString();
    bind({ observedAt: old, lastAttempt: { at: old, result: 'failed' } });
    expect(await pass()).toMatchObject({ stopped: { active: true }, messages: [] });
    bind({ lastAttempt: { at: new Date(now + 1000).toISOString(), result: 'failed' } });
    expect(await pass()).toMatchObject({ stopped: { active: true }, messages: [] });
    expect(send).not.toHaveBeenCalled();
    bind({ timing: { kind: 'interval', intervalSeconds: 120 } });
    expect(await pass()).toMatchObject({ stopped: { active: true }, messages: [] });
    bind({ nextRunAt: null });
    expect(await pass()).toMatchObject({ stopped: { active: true }, messages: [] });
    bind({ acceptedRevision: null });
    expect(scheduleStatus(s.config, now).schedules[0].status).toBe('unknown');
    expect(await pass()).toMatchObject({ stopped: { active: true }, messages: [] });
    bind({ lastAttempt: { at: new Date(now).toISOString(), result: 'failed' } });
    const before = s.store.read();
    expect((await pass(true)).messages).toHaveLength(1);
    expect(s.store.read()).toEqual(before);
    s.config.scheduling!.threads.supervisor = 'replacement-thread';
    expect(await pass()).toMatchObject({ stopped: { active: true }, messages: [] });
    s.config.scheduling!.threads.supervisor = 'thread-s';
    const alias = s.config.scheduling!.alias;
    s.config.scheduling!.alias = 'Unconsumed replacement configuration';
    expect(await pass()).toMatchObject({ stopped: { active: true }, messages: [] });
    s.config.scheduling!.alias = alias;
    bind({ acceptedRevision: scheduleStatus(s.config, now).schedules[0].expectedRevision });
    expect((await pass()).messages).toHaveLength(1);
    expect(s.store.read()).toMatchObject({ stop: { active: true }, pending: [{ id: 'return-loan' }] });
    // Dispatch completion does not fabricate external loan return or remove the pending obligation.
    expect(await pass()).toMatchObject({ stopped: { active: true }, messages: [] });
    s.store.update((state, save) => {
      state!.pending = [];
      state!.resolutions = { 'return-loan': { id: 'return-loan', source: 'OWNER readback', obligation: 'Return temporary allocation',
        disposition: 'observed-resolved', evidence: 'Actual allocation returned', at: new Date(now).toISOString() } }; save(state!);
    });
    expect(scheduleStatus(s.config, now).schedules[0].status).toBe('completed');
    expect(await pass()).toMatchObject({ stopped: { active: true }, messages: [] });
    rmSync(s.directory.path + '/.state/schedule.json');
    s.store.update((state, save) => { state!.stop!.active = false; save(state!); });
    expect((await pass()).messages).toEqual([]);
    expect(send).toHaveBeenCalledTimes(1);
  } finally { s.directory.remove(); }
});

it('honors persisted STOP at new work and natural pass boundaries, then records explicit resume without restarting', async () => {
  const temp = temporaryDirectory('owner-stop-');
  try {
    const config = configuration(); config.root = temp.path + '/project'; mkdirSync(config.root);
    config.context = {}; for (const role of Object.values(config.roles)) role.context = [];
    config.state.directory = temp.path + '/managed';
    config.scheduling = schedulingSchema.parse({ command: ['unused-t3'], alias: 'factory', threads: {}, schedules: {
      wakeup: { backend: 't3', owner: 'coordinator', audience: ['supervisor'],
        timing: { kind: 'once', at: '2026-11-17T00:00:00Z' }, contents: { kind: 'prompt', prompt: 'Observe only.' } },
    } });
    config.githubReadiness!.testFixture = true;
    const store = coreStore(config); store.initialize();
    store.update((state, save) => { state!.stop = { active: true, source: 'Explicit OWNER stop' }; save(state!); });
    const file = temp.path + '/config.yaml'; writeFileSync(file, stringify(config));
    expect(() => runCli(['task-start', '--config', file, '--role', 'implementer', '--session', 'actual', '--issue', '8'], () => {})).toThrow('OWNER STOP');
    const send = vi.fn();
    expect(await runSchedules(config, 'example', false, { driver: { send } })).toMatchObject({ stopped: { active: true }, messages: [] });
    expect(send).not.toHaveBeenCalled();
    expect(() => resumeOwnerStop(config, 'resume', 'source')).toThrow('owner-resume');
    expect(resumeOwnerStop(config, 'owner-resume:example', 'Explicit OWNER resume reference')).toMatchObject({ processesRestarted: false, sessionsCreated: false });
    expect(store.read()?.stop).toMatchObject({ active: false, source: 'Explicit OWNER resume reference' });
    expect(await runSchedules(config, 'example', false, { driver: { send } })).toMatchObject({ messages: [] });
    writeFileSync(store.directory + '/state.json', 'invalid core');
    expect(() => scheduleRunner(config, 'example')).toThrow('Corrupt managed state');
    expect(ownership.schedulerLockState(config)).toBe('free');
  } finally { temp.remove(); }
});
