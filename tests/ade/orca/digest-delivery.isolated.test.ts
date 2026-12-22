import { chmodSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { expect, it, onTestFinished, vi } from 'vitest';
import { runCli } from '../../../src/cli/cli.js';
import { verifyOrcaDispatch } from '../../../src/ade/orca/digest-delivery.js';
import { registerBinding } from '../../../src/config/state/bindings.js';
import { schedulingSchema } from '../../../src/config/schedule-config.js';
import { sensorConfigSchema } from '../../../src/config/sensor-config.js';
import { runSchedules } from '../../../src/schedules/schedule-run.js';
import { scheduleStore } from '../../../src/schedules/schedule-store.js';
import { mockSharedSensorWorker, scheduleInstallation } from '../../fixtures/schedule-fixture.js';

vi.mock('node:child_process', { spy: true });

const intervalMs = 1000;

async function digestFixture() {
  const { config, file, temp, store } = scheduleInstallation();
  const cli = temp.path + '/orca-ide';
  const reading = config.root + '/reading.json';
  writeFileSync(cli, '');
  chmodSync(cli, 0o700);
  vi.stubEnv('ORCA_CLI_COMMAND', cli);
  mockSharedSensorWorker();
  config.sensors = { custom: sensorConfigSchema.parse({ command: [process.execPath, '-e',
    'process.stdout.write(require("node:fs").readFileSync(process.argv[1]))', reading] }) };
  config.scheduling = schedulingSchema.parse({ command: ['t3'], schedules: {
    digest: { backend: 'i247', owner: 'coordinator', audience: ['supervisor'], timing: { kind: 'interval', intervalSeconds: 1 },
      contents: { kind: 'sensors', sensors: ['custom'], condition: 'changed' } },
  } });
  writeFileSync(file, JSON.stringify(config));
  registerBinding(config, 'coordinator', 'thread', 'observed');
  registerBinding(config, 'supervisor', 'chat', 'observed', undefined, { backend: 'orca', sessionId: 'chat', surface: 'chat' });
  const real = (await vi.importActual<typeof import('node:child_process')>('node:child_process')).spawnSync;
  const sends: string[] = [];
  const replies = {
    send: { ok: true, result: { status: 'accepted', receipt: { requestId: 'request', orcaSessionId: 'chat' } } } as unknown,
    wait: { ok: true, result: { status: 'done', requestId: 'request', orcaSessionId: 'chat', turn: 'own', outcome: 'success' } } as unknown,
  };
  const lockPath = process.env.PATH;
  vi.mocked(spawnSync).mockImplementation((command, args, options) => {
    if (command === 'flock') return real(command, args, { ...options, env: { ...process.env, PATH: lockPath } });
    if (command !== cli) return real(command, args, options);
    const [, mode, id, text] = args as string[];
    if (mode === 'send') {
      expect(id).toBe('chat');
      expect(Object.values(scheduleStore(config.root).read()).some(receipt => receipt.dispatchUnconfirmed)).toBe(true);
      sends.push(text);
    } else expect(id).toBe('request');
    const response = replies[mode as keyof typeof replies];
    return { status: 0, stdout: JSON.stringify(response), stderr: '', output: [], pid: 1, signal: null };
  });
  onTestFinished(() => { vi.unstubAllEnvs(); vi.mocked(spawnSync).mockImplementation(real); });
  let now = Date.now();
  return {
    config, file, store, replies, sends, receipt: () => Object.values(scheduleStore(config.root).read())[0],
    step: (value: number, dryRun = false) => {
      writeFileSync(reading, JSON.stringify({ value }));
      now += intervalMs;
      return runSchedules(config, config.id, dryRun, { now: () => now });
    },
  };
}

it('reconciles the original Orca request across passes and sends only changed digests', async () => {
  const fixture = await digestFixture();
  const { step, sends, receipt, replies } = fixture;
  expect((await step(1)).messages).toHaveLength(1);
  expect(receipt().orca).toMatchObject({ requestId: 'request', turn: 'pending' });
  const confirmed = replies.wait;
  replies.wait = { ok: true, result: { status: 'timed_out', requestId: 'request' } };
  expect((await step(2)).messages).toHaveLength(0);
  expect(sends).toHaveLength(1);
  replies.wait = confirmed;
  expect((await step(1)).messages).toHaveLength(0);
  expect(receipt().orca?.turn).toBe('succeeded');
  expect((await step(2)).messages).toHaveLength(1);
  expect(sends).toHaveLength(2);
  fixture.store.update((state, save) => { state!.stop = { active: true, source: 'OWNER STOP' }; save(state!); });
  expect(await step(3)).toHaveProperty('stopped');
  expect(sends).toHaveLength(2);
});

it('holds an interrupted Orca delivery without a request ID across later changes', async () => {
  const fixture = await digestFixture();
  fixture.replies.send = { ok: false, error: { code: 'transport_failure' } };
  await expect(fixture.step(1)).rejects.toThrow('Orca digest admission unknown');
  await expect(fixture.step(2)).rejects.toThrow('without a request ID');
  expect(fixture.sends).toHaveLength(1);
});

it('shows request evidence, preserves a dry run, and holds delivery after a role rebind', async () => {
  const fixture = await digestFixture();
  const { config, file, step, sends } = fixture;
  const cache = scheduleStore(config.root);
  cache.save({ '["other","supervisor","chat"]': { at: Date.now(), data: 'previous', failed: true, active: true,
    dispatchUnconfirmed: true, orca: { firedAt: Date.now(), sessionId: 'chat', turn: 'unknown' } },
  '["old","coordinator","thread"]': { at: Date.now(), data: 'previous', failed: false, active: false } });
  await step(1);
  expect((await step(2, true)).messages).toHaveLength(0);
  const status = vi.fn();
  await runCli(['schedule', 'status', '--config', file], status);
  expect(status.mock.lastCall?.[0]).toContain('request request · role turn: pending');
  registerBinding(config, 'supervisor', 'new-chat', 'observed', undefined, { backend: 'orca', sessionId: 'new-chat', surface: 'chat' });
  await expect(step(2)).rejects.toThrow('reconciled prior Orca session');
  expect(sends).toHaveLength(1);
  expect(() => verifyOrcaDispatch(config, 'digest', 'supervisor', 'chat', Date.now())).toThrow('current Orca chat binding');
  fixture.store.update((state, save) => { state!.stop = { active: true, source: 'OWNER STOP' }; save(state!); });
  expect(() => verifyOrcaDispatch(config, 'digest', 'supervisor', 'new-chat', Date.now())).toThrow('digest held by STOP');
});

it('retries a confirmed refusal when due and can recover an unavailable local CLI', async () => {
  const fixture = await digestFixture();
  const { config, step, receipt, replies } = fixture;
  const cli = process.env.ORCA_CLI_COMMAND;
  const { PATH, XDG_CONFIG_HOME } = process.env;
  vi.stubEnv('ORCA_CLI_COMMAND', config.root + '/missing');
  vi.stubEnv('XDG_CONFIG_HOME', config.root);
  vi.stubEnv('PATH', config.root);
  await expect(step(1)).rejects.toThrow('Orca CLI unavailable');
  vi.stubEnv('PATH', PATH);
  vi.stubEnv('XDG_CONFIG_HOME', XDG_CONFIG_HOME);
  vi.stubEnv('ORCA_CLI_COMMAND', cli);
  const accepted = replies.send;
  replies.send = { ok: false, error: { code: 'send_refused' } };
  await expect(step(1)).rejects.toThrow('Orca digest admission refused');
  expect(receipt().dispatchUnconfirmed).toBe(false);
  replies.send = accepted;
  expect((await step(1)).messages).toHaveLength(1);
});

it.each([undefined, 'request'])('retains a lost response across an audience rename with request %s', async requestId => {
  const { config, replies, sends, step } = await digestFixture();
  const original = replies.send;
  const completed = replies.wait;
  replies.send = { ok: false, error: { code: 'transport_failure', data: { requestId } } };
  await expect(step(1)).rejects.toThrow('Orca digest admission unknown');
  const schedule = config.scheduling!.schedules.digest;
  schedule.audience = ['coordinator'];
  registerBinding(config, 'coordinator', 'chat', 'same verified destination', undefined,
    { backend: 'orca', sessionId: 'chat', surface: 'chat' });
  if (!requestId) {
    await expect(step(2)).rejects.toThrow('without a request ID');
    expect(sends).toHaveLength(1);
    return;
  }
  replies.wait = { ok: true, result: { status: 'timed_out', requestId } };
  expect((await step(2)).messages).toEqual([]);
  replies.wait = completed;
  expect((await step(1)).messages).toEqual([]);
  expect(sends).toHaveLength(1);
  replies.send = original;
  expect((await step(2)).messages).toHaveLength(1);
  expect(sends).toHaveLength(2);
});

it('uses the latest comparison for the same native chat across A→B→A', async () => {
  const { config, step, sends } = await digestFixture();
  const schedule = config.scheduling!.schedules.digest;
  expect((await step(1)).messages).toHaveLength(1);
  registerBinding(config, 'coordinator', 'chat', 'same verified destination', undefined,
    { backend: 'orca', sessionId: 'chat', surface: 'chat' });
  schedule.audience = ['coordinator'];
  expect((await step(2)).messages).toHaveLength(1);
  expect((await step(2)).messages).toEqual([]);
  schedule.audience = ['supervisor'];
  expect((await step(2)).messages).toEqual([]);
  expect(sends).toHaveLength(2);
});
