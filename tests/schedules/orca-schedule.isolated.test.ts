import { chmodSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { expect, it, onTestFinished, vi } from 'vitest';
import { parseConfig } from '../../src/config/config.js';
import { registerBinding } from '../../src/config/state/bindings.js';
import { runCli } from '../../src/cli/cli.js';
import { scheduleInstallation } from '../fixtures/schedule-fixture.js';
import * as t3 from '../../src/runtime/t3-observe.js';
import { saveObservation } from '../../src/schedules/schedule-observations.js';
import { requireRetiredOwners } from '../../src/schedules/orca-schedule.js';
import { scheduleStore } from '../../src/schedules/schedule-store.js';
import { configuration } from '../fixtures/config-fixture.js';

vi.mock('node:child_process', { spy: true });

const native = {
  backend: 'orca', owner: 'coordinator', audience: ['supervisor'],
  timing: { kind: 'interval', interval: '5m' }, contents: { kind: 'prompt', prompt: 'Inspect obligations' },
};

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
  const { store, timer, commands, setRuns, apply, admit, status, output } = await fixture();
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
  expect(commands.filter(words => words[1] === 'create')).toHaveLength(1);
});

async function fixture() {
  const { config, file, store, temp } = scheduleInstallation();
  config.githubReadiness!.testFixture = true;
  const write = (trial: unknown) =>
    writeFileSync(file, JSON.stringify({ ...config, scheduling: { command: ['t3'], schedules: { trial } } }));
  write(native);
  registerBinding(config, 'coordinator', 'coordinator-thread', 'observed');
  registerBinding(config, 'supervisor', 'chat-id', 'observed', undefined, { backend: 'orca', sessionId: 'chat-id', surface: 'chat' });
  const cli = temp.path + '/orca-ide';
  writeFileSync(cli, '');
  chmodSync(cli, 0o700);
  vi.stubEnv('ORCA_CLI_COMMAND', cli);
  vi.stubEnv('I247_INVOKED_LAUNCHER', '/opt/i247/bin/i247');
  const name = `i247:${store.read()!.installation.id}:trial`;
  const host = await mockHost(cli, name);
  const args = ['--config', file, '--id', 'trial'];
  const output = vi.fn();
  const apply = () => runCli(['schedule', 'apply', ...args, '--role', 'coordinator', '--session', 'coordinator-thread'], output);
  const admit = () => runCli(['schedule', 'admit', ...args], output);
  const status = () => runCli(['schedule', 'status', '--config', file], output);
  onTestFinished(() => { vi.unstubAllEnvs(); host.cleanup(); });
  return { ...host, config, store, file, apply, admit, status, output, write };
}

async function mockHost(cli: string, name: string) {
  const timer = { id: 'timer-id', name, enabled: false, rrule: '*/5 * * * *', prompt: native.contents.prompt,
    timezone: 'UTC', nextRunAt: null as number | null, precheck: { command: '' },
    bot: { botId: 'bot-id', runsIn: 'chat', chat: { sessionId: 'chat-id' } } };
  const faults = { createLost: true, duplicate: false, paused: false, closed: false, ignoreEdit: false, badShow: false, loseCreate: false, driftOnEnable: false, lostBot: false };
  const unrelated = { id: 'unrelated', name: 'Unrelated automation' };
  let onRead: () => void = () => {};
  let created = false;
  let runs: unknown[] = [];
  const real = (await vi.importActual<typeof import('node:child_process')>('node:child_process')).spawnSync;
  const commands: string[][] = [];
  vi.mocked(spawnSync).mockImplementation((command, args, options) => {
    if (command !== cli) return real(command, args, options);
    const words = args as string[];
    commands.push(words);
    const [group, verb] = words;
    const reply = (result: unknown, status = 0) => ({ status, stdout: JSON.stringify({ ok: status === 0, result }),
      stderr: '', pid: 1, output: [], signal: null });
    if (group === 'bot') return reply(verb === 'list'
      ? { bots: [{ id: 'bot-id', name: 'test', paused: faults.paused }] }
      : { chats: [{ id: 'chat-id', closed: faults.closed }] });
    if (verb === 'list') {
      return reply({ automations: automationList(timer, unrelated, created, faults.duplicate) });
    }
    if (verb === 'show') return reply({ automation: automationReadback(timer, faults) });
    if (verb === 'runs') { onRead(); return reply({ runs }); }
    if (verb === 'create') {
      expect(words).toContain('--disabled');
      expect(words).toContain('chat:chat-id');
      timer.precheck.command = words[words.indexOf('--precheck') + 1];
      created = !faults.loseCreate;
      return faults.createLost ? reply(null, 1) : reply({ automation: timer });
    }
    if (verb === 'edit') {
      expect(words[2]).toBe(timer.id);
      if (!faults.ignoreEdit) timer.enabled = words.includes('--enabled');
      if (timer.enabled && faults.driftOnEnable) timer.timezone = 'Europe/Moscow';
      return reply({ automation: timer });
    }
    throw new Error(words.join(' '));
  });
  return { timer, commands, faults, onRuns: (fn: () => void) => { onRead = fn; }, setRuns: (value: unknown[]) => { runs = value; },
    cleanup: () => vi.mocked(spawnSync).mockImplementation(real) };
}

function automationList<T extends { id: string; name: string }>(timer: T, unrelated: { id: string; name: string }, created: boolean, duplicate: boolean) {
  const records = created ? [timer, unrelated] : [unrelated];
  if (duplicate) records.push({ ...timer, id: 'other-id' });
  return records;
}

function automationReadback<T extends { id: string }>(timer: T, faults: { badShow: boolean; lostBot: boolean }) {
  if (faults.badShow) return { ...timer, id: 'other-id' };
  return faults.lostBot ? { ...timer, bot: undefined } : timer;
}

it('leaves conflicting timers untouched and verifies current cadence, owner and chat after restart', async () => {
  const { config, timer, faults, commands, apply, admit, status, output, setRuns } = await fixture();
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
  expect(commands.filter(words => words[1] === 'create')).toHaveLength(1);
});

it('refuses unavailable installation state and unverified native create and edit readbacks', async () => {
  const { file, store, config, timer, faults, apply, admit, output, setRuns } = await fixture();
  await expect(runCli(['schedule', 'admit', '--config', file], output)).rejects.toThrow('schedule ID');
  store.update((state, save) => { state!.recovery.hold = true; save(state!); });
  await expect(apply()).rejects.toThrow('selected initialized installation');
  store.update((state, save) => { state!.recovery.hold = false; save(state!); });
  vi.stubEnv('I247_INVOKED_LAUNCHER', 'relative');
  await expect(apply()).rejects.toThrow('installed i247 launcher');
  vi.stubEnv('I247_INVOKED_LAUNCHER', '/opt/i247/bin/i247');
  faults.loseCreate = true;
  await expect(apply()).rejects.toThrow('disabled create could not be verified');
  faults.loseCreate = false;
  faults.driftOnEnable = true;
  await expect(apply()).rejects.toThrow('enable readback differs');
  faults.driftOnEnable = false;
  timer.timezone = 'UTC';
  faults.badShow = true;
  await expect(admit()).rejects.toThrow('different ID');
  faults.badShow = false;
  setRuns([{ id: 'wrong', automationId: 'wrong', status: 'running', trigger: 'scheduled',
    scheduledFor: null, chatSessionId: null }]);
  await expect(admit()).rejects.toThrow('different automation ID');
  registerBinding(config, 'supervisor', 'replacement', 'observed');
  await expect(admit()).rejects.toThrow('current Orca role binding');
  registerBinding(config, 'coordinator', 'new-owner', 'observed');
  store.update((state, save) => { state!.bindings.coordinator.status = 'stale'; save(state!); });
  await expect(admit()).rejects.toThrow('verified schedule owner');
});

it('keeps enabled and previously admitted work with its original timer owner', async () => {
  const { file, store, config, timer, faults, apply, output, setRuns, write } = await fixture();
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
  const { store, timer, apply, admit, onRuns, setRuns, write } = await fixture();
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
  const { config, output, status } = await fixture();
  vi.stubEnv('ORCA_CLI_COMMAND', config.root + '/missing');
  vi.stubEnv('XDG_CONFIG_HOME', config.root);
  vi.stubEnv('PATH', '');
  await status();
  expect(output.mock.lastCall?.[0]).toContain('Local Orca CLI unavailable');
});

it('reports unknown native status fields and rejects an operator-supplied Orca observation', async () => {
  const { file, store, timer, faults, apply, status, output, write } = await fixture();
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
  const { config, store, file, apply, commands, write, output } = await fixture();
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
