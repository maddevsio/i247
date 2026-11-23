import { z } from 'zod';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync, rmSync, rmdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { stringify } from 'yaml';
import { scheduleInstallation, schedulePair } from '../fixtures/schedule-fixture.js';
import { registerBinding } from '../../src/config/state/bindings.js';
import { schedulingSchema } from '../../src/config/schedule-config.js';
import { capture779Predecessor, snapshot779Exit, retire779Guards, stoppedSchema } from '../../src/schedules/issue-779-handoff.js';
import { runScheduleCli } from '../../src/schedules/schedule-cli.js';
import { selectedCliInput as cliInput } from '../fixtures/input/selected-cli.js';
import { loopSchedules } from '../../src/schedules/schedule-loop.js';
import { scheduleStore } from '../../src/schedules/schedule-store.js';
import * as instances from '../../src/platform/process-instance.js';
import type { CoreState } from '../../src/config/state/state-schema.js';

afterEach(() => vi.restoreAllMocks());
const actor = { role: 'coordinator', sessionId: 'controlled-owner' };

async function legacyBoundary() {
  const s = scheduleInstallation([{ id: 'loan', source: 'OWNER', obligation: 'Existing work' }]);
  s.config.githubReadiness!.testFixture = true;
  s.config.scheduling = schedulingSchema.parse({ command: ['unused'], threads: {}, schedules: {
    digest: schedulePair(actor.role, ['supervisor'], 'changed').digest,
  } });
  writeFileSync(s.file, stringify(s.config));
  registerBinding(s.config, actor.role, actor.sessionId, 'Controlled actual operator');
  registerBinding(s.config, 'supervisor', 'controlled-supervisor', 'Controlled actual SUP');
  const source = pathToFileURL(resolve('src')).href;
  const code = `import { observeInvocation, registerGuard } from '${source}/state/state-guards.ts';
    import { scheduleStore } from '${source}/schedules/schedule-store.ts';
    const config = JSON.parse(process.argv[1]), lock = scheduleStore(config.root);
    lock.lock(); observeInvocation(config, 'Actual foreground schedule writer');
    registerGuard(config, 'schedule-loop', String(process.pid), 'Actual schedule loop startup');
    process.on('SIGTERM', () => { lock.release(); process.exit(0); });
    process.on('message', () => {}); process.send('ready');`;
  const child = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', code, JSON.stringify(s.config)], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
  const ended = once(child, 'exit'); await once(child, 'message');
  const stop = async () => { child.kill('SIGTERM'); const result: unknown[] = await ended;
    expect(result).toEqual([0, null]); return { code: 0, signal: null, observedAt: new Date().toISOString(), provenance: 'Actual fixture parent observed EXIT 0' }; };
  onTestFinished(async () => { if (child.exitCode === null) await stop(); });
  seedLegacyFacts(s, child.pid!);
  const capture = capture779Predecessor(s.config, actor, child.pid!, 'Known fixture predecessor before STOP');
  const exit = async () => ({ ...await stop(), pid: capture.pid, instance: capture.instance });
  return { ...s, capture, exit, lock: s.config.root + '/.state/schedule.lock', stateFile: s.store.directory + '/state.json' };
}

function seedLegacyFacts(s: ReturnType<typeof scheduleInstallation>, pid: number) {
  const declaration = s.config.scheduling!.schedules.digest;
  const at = new Date().toISOString();
  s.store.update((state, save) => {
    state!.stop = { active: true, source: 'OWNER STOP retained' };
    state!.guards.foreign = { pid: process.pid, source: 'Foreign live fixture writer', observedAt: at };
    const receipt = { installationId: state!.installation.id, scheduleId: 'digest', backend: 'i247' as const, schedulerId: String(pid),
      observedAt: at, source: 'Actual legacy pass fixture', availability: 'observed' as const, enabled: true, nextRunAt: at,
      ownerSession: actor.sessionId, recipients: { supervisor: 'existing-recipient' }, acceptedRevision: 'captured-old-revision',
      timing: declaration.timing, contents: declaration.contents, lastAttempt: { at, result: 'success' as const }, obligationId: 'loan' };
    const actual = instances.processInstance(process.pid);
    if (actual.state !== 'running') throw new Error('Expected actual fixture process');
    state!.schedules = { [JSON.stringify(['i247', 'digest', String(pid)])]: receipt,
      foreign: { ...receipt, installationId: randomUUID() },
      host: { ...receipt, backend: 't3', schedulerId: 'host-task', contents: { kind: 'prompt', prompt: 'Existing host work' } },
      other: { ...receipt, schedulerId: String(process.pid), processInstance: actual.identity },
      history: { ...receipt, enabled: false, nextRunAt: null } };
    save(state!);
  });
  scheduleStore(s.config.root).save({ digest: { at: 1, data: 'Existing delivered memory', active: true, failed: false } });
}

async function bindRetired(s: Awaited<ReturnType<typeof legacyBoundary>>, stopped: ReturnType<typeof snapshot779Exit>) {
  const { exit } = stopped;
  for (const [key, receipt] of Object.entries(stopped.receipts)) {
    const file = s.temp.path + '/retired.json';
    writeFileSync(file, JSON.stringify({ ...receipt, enabled: false, nextRunAt: null, availability: 'observed', observedAt: exit.observedAt, source: exit.provenance }));
    await runScheduleCli(cliInput(['schedule', 'bind', '--config', s.file,
      '--role', actor.role, '--session', actor.sessionId, '--input-file', file], () => {}, false, s.config.id));
    expect(s.store.read()!.schedules![key].enabled).toBe(false);
  }
}

function unchangedRefusal(s: Awaited<ReturnType<typeof legacyBoundary>>, stopped: ReturnType<typeof snapshot779Exit>, reason: string) {
  const bytes = readFileSync(s.stateFile);
  expect(() => retire779Guards(s.config, actor, stopped)).toThrow(reason);
  expect(readFileSync(s.stateFile)).toEqual(bytes);
}

async function changedRetirement(edit: (state: CoreState) => void, reason: string) {
  const s = await legacyBoundary(), stopped = snapshot779Exit(s.config, actor, s.capture, await s.exit()); await bindRetired(s, stopped);
  s.store.update((state, save) => { edit(state!); save(state!); });
  unchangedRefusal(s, stopped, reason);
}

it('uses native receipt binds then one atomic guard-only handoff before a singleton STOP-preserving start', async () => {
  const s = await legacyBoundary();
  s.store.update((state, save) => { Object.values(state!.schedules!)[0].lastAttempt = { at: new Date().toISOString(), result: 'success' }; save(state!); });
  const stopped = snapshot779Exit(s.config, actor, s.capture, await s.exit()); await bindRetired(s, stopped);
  const before = s.store.read()!, memory = scheduleStore(s.config.root).read();
  const expected = structuredClone(before); for (const key of Object.keys(s.capture.guards)) delete expected.guards[key];
  expect(retire779Guards(s.config, actor, stopped).retired).toEqual(['schedule-loop', `process:${s.capture.pid}`]);
  expect(s.store.read()).toEqual(expected);
  let reuse: ReturnType<typeof loopSchedules> | undefined;
  const report = vi.fn(() => { reuse = loopSchedules(s.config, s.config.id, vi.fn()); process.emit('SIGTERM'); });
  await loopSchedules(s.config, s.config.id, report);
  expect(await reuse).toMatchObject({ status: 'reused', pid: process.pid }); expect(report).toHaveBeenCalledTimes(1);
  expect(s.store.read()).toMatchObject({ stop: before.stop, pending: before.pending, schedules: before.schedules, guards: { foreign: before.guards.foreign } });
  expect(scheduleStore(s.config.root).read()).toEqual(memory); expect(existsSync(s.lock)).toBe(false);
});

it('aborts changed predecessor guards without a byte of state mutation or foreign guard removal', async () => {
  await changedRetirement(state => { state.guards['schedule-loop'].observedAt = '2026-11-17T00:00:00Z'; }, 'guard CAS changed');
  await changedRetirement(state => { state.guards['schedule-loop'].source = 'conflicting guard'; }, 'legacy guard identity changed');
});

it('requires actual bound EXIT, native retirement and an already absent lock before any write', async () => {
  const s = await legacyBoundary(), exit = await s.exit();
  const bytes = readFileSync(s.stateFile);
  expect(() => snapshot779Exit(s.config, actor, s.capture, { ...exit, pid: process.pid })).toThrow('EXIT does not bind');
  expect(() => snapshot779Exit(s.config, actor, s.capture, { ...exit, instance: 'other' })).toThrow('EXIT does not bind');
  expect(() => snapshot779Exit(s.config, actor, s.capture, { ...exit, observedAt: '2000-01-01T00:00:00Z' })).toThrow('chronology');
  expect(() => snapshot779Exit(s.config, actor, s.capture, { ...exit, observedAt: '2099-01-01T00:00:00Z' })).toThrow('chronology');
  expect(() => snapshot779Exit(s.config, { role: 'supervisor', sessionId: 'controlled-supervisor' }, s.capture, exit)).toThrow('capturing operator');
  const stopped = snapshot779Exit(s.config, actor, s.capture, exit);
  expect(() => retire779Guards(s.config, actor, stopped)).toThrow('native receipt retirement');
  mkdirSync(s.lock);
  expect(() => retire779Guards(s.config, actor, stopped)).toThrow('lock must already be absent');
  expect(existsSync(s.lock)).toBe(true); expect(readFileSync(s.stateFile)).toEqual(bytes);
});

it('captures only a verified legacy writer with an available unchanged operator binding', async () => {
  const s = await legacyBoundary();
  const probe = vi.spyOn(instances, 'processInstance').mockReturnValueOnce({ state: 'unknown' });
  expect(() => capture779Predecessor(s.config, actor, s.capture.pid, 'Observed')).toThrow('not verified running'); probe.mockRestore();
  writeFileSync(s.lock + '/owner.json', '{}');
  expect(() => capture779Predecessor(s.config, actor, s.capture.pid, 'Observed')).toThrow('ownerless legacy lock'); rmSync(s.lock + '/owner.json');
  rmdirSync(s.lock);
  expect(() => capture779Predecessor(s.config, actor, s.capture.pid, 'Observed')).toThrow('ownerless legacy lock'); mkdirSync(s.lock);
  expect(() => capture779Predecessor(s.config, { ...actor, sessionId: 'wrong' }, s.capture.pid, 'Observed')).toThrow('operator binding');
  s.config.scheduling!.threads.coordinator = 'other-pin';
  expect(() => capture779Predecessor(s.config, { ...actor, sessionId: 'other-pin' }, s.capture.pid, 'Observed')).toThrow('operator binding');
});

it('refuses unbound configuration provenance and mixed predecessor instance receipts', async () => {
  const s = await legacyBoundary();
  const original = readFileSync(s.stateFile);
  const unbound = installationFields.parse(JSON.parse(String(original)));
  unbound.installation.config = null;
  writeFileSync(s.stateFile, JSON.stringify(unbound)); const bytes = readFileSync(s.stateFile);
  expect(() => capture779Predecessor(s.config, actor, s.capture.pid, 'Observed')).toThrow('expected string');
  expect(readFileSync(s.stateFile)).toEqual(bytes); writeFileSync(s.stateFile, original);
  s.store.update((state, save) => { Object.values(state!.schedules!)[0].processInstance = s.capture.instance; save(state!); });
  const exit = await s.exit();
  expect(() => snapshot779Exit(s.config, actor, s.capture, exit)).toThrow('not from the PID-only legacy');
});

it('refuses foreign installation or missing managed state without reconstructing either', async () => {
  const s = await legacyBoundary(), stopped = snapshot779Exit(s.config, actor, s.capture, await s.exit());
  const foreign = { ...stopped, capture: { ...s.capture, installation: { ...s.capture.installation, id: randomUUID() } } };
  expect(() => retire779Guards(s.config, actor, foreign)).toThrow('installation changed');
  const bytes = readFileSync(s.stateFile); rmSync(s.stateFile);
  expect(() => retire779Guards(s.config, actor, stopped)).toThrow('installation missing');
  expect(existsSync(s.stateFile)).toBe(false); writeFileSync(s.stateFile, bytes);
});

it('hands off a verified legacy loop with no receipt inventory without manufacturing receipts', async () => {
  const s = await legacyBoundary();
  s.store.update((state, save) => { delete state!.schedules; save(state!); });
  const capture = capture779Predecessor(s.config, actor, s.capture.pid, 'Known loop before any successful receipt');
  const stopped = snapshot779Exit(s.config, actor, capture, await s.exit()); expect(stopped.receipts).toEqual({});
  retire779Guards(s.config, actor, stopped);
  expect(s.store.read()!.schedules).toBeUndefined();
  expect(Object.keys(s.store.read()!.guards)).toEqual(['foreign']);
});

it('refuses changed native disabled readback without repairing or rewriting it', async () => {
  await changedRetirement(state => { delete state.schedules; }, 'native receipt retirement');
});

async function invokeArtifact(argv: string[]) {
  const previous = process.argv;
  process.argv = [process.execPath, ...argv]; vi.resetModules();
  try { await import('../../src/schedules/issue-779-handoff.js'); }
  finally { process.argv = previous; }
}

it('runs the documented manual transport, including a symlinked release entry, without an automatic import caller', async () => {
  const s = await legacyBoundary(), entry = s.temp.path + '/manual-entry.ts';
  symlinkSync(resolve('src/schedules/issue-779-handoff.ts'), entry);
  const actorFile = s.temp.path + '/actor.json', captureFile = s.temp.path + '/capture.json';
  const exitFile = s.temp.path + '/exit.json', stoppedFile = s.temp.path + '/stopped.json';
  writeFileSync(actorFile, JSON.stringify(actor));
  await invokeArtifact([]);
  await expect(invokeArtifact([entry, 'unknown'])).rejects.toThrow('choose capture');
  await invokeArtifact([entry, 'capture', s.file, actorFile, String(s.capture.pid), 'Actual fixture operator', captureFile]);
  writeFileSync(exitFile, JSON.stringify(await s.exit()));
  await invokeArtifact([entry, 'snapshot', s.file, actorFile, captureFile, exitFile, stoppedFile]);
  const stopped = stoppedSchema.parse(JSON.parse(readFileSync(stoppedFile, 'utf8')));
  await bindRetired(s, stopped);
  const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  await invokeArtifact([entry, 'retire', s.file, actorFile, stoppedFile]);
  expect(JSON.parse(String(stdout.mock.calls[0][0])) as unknown).toHaveProperty('retired', ['schedule-loop', `process:${s.capture.pid}`]);
  expect(Object.keys(s.store.read()!.guards)).toEqual(['foreign']);
});

const installationFields = z.looseObject({ installation: z.record(z.string(), z.unknown()) });
