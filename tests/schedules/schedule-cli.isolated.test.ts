import { exitSuccess, frame, projectedThread, reply, send } from '../fixtures/runtime/t3-transport.js';
import { assertBudget } from '../fixtures/github-budget.js';
import { expect, it, vi } from 'vitest';
import { writeFileSync } from 'node:fs';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { configuration } from '../fixtures/config-fixture.js';
import { cliInput } from '../../src/cli/cli-input.js';
import { stateInstallation } from '../fixtures/configuration/state-installation.js';
import { schedulingSchema } from '../../src/config/schedule-config.js';
import { registerBinding } from '../../src/config/state/bindings.js';
import { desiredRevision } from '../../src/config/state/config-adoption.js';
import { runCli } from '../../src/cli/cli.js';
import { mockSharedSensorWorker, scheduleInstallation } from '../fixtures/schedule-fixture.js';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';
import { builtinSensors } from '../../src/sensors/builtin-sensors.js';
import { loadConfig } from '../../src/config/config-file.js';

it('runs configured schedules through flags and JSON, rendering only messages', async () => {
  const { runScheduleCli } = await import('../../src/schedules/schedule-cli.js');
  const { runCli } = await import('../../src/cli/cli.js');
  const directory = temporaryDirectory('schedule-cli-');
  const config = configuration();
  config.root = directory.path;
  const path = directory.path + '/factory.json';
  const request = directory.path + '/request.json';
  config.context = {};
  Object.assign(config, {
    sensors: { custom: { command: [process.execPath, '-e', 'console.log(JSON.stringify({value:1}))'] } },
    scheduling: { command: ['t3'], threads: { implementer: 'thread' }, schedules: {
      trial: { backend: 'i247', owner: 'coordinator', timing: { kind: 'interval', intervalSeconds: 1 },
        audience: ['implementer'], contents: { kind: 'sensors', sensors: ['custom'], condition: 'changed' } },
    } },
  });
  writeFileSync(path, JSON.stringify(config));
  writeFileSync(request, JSON.stringify({ command: 'run', 'dry-run': true }));
  try {
    for (const format of ['text', 'json']) {
      const write = vi.fn<(text: string) => void>();
      await runCli(['schedule', 'run', '--config', path, '--dry-run', '--format', format], write);
      expect(write.mock.calls[0][0]).toContain(format === 'json' ? '"status": "dry-run"' : 'dry-run · implementer');
    }
    await assertBudget('schedule command digest', () => runCli(['schedule', '--config', path, '--input', request], vi.fn()));
    reply.thread = id => Response.json({ projection: { thread: projectedThread(id) } });
    send.mockImplementation((_request, socket) => frame(socket, exitSuccess({ sequence: 1 })));
    await assertBudget('schedule command digest', () => runCli(['schedule', 'run', '--config', path], vi.fn()));
    expect(send).toHaveBeenCalledOnce();

    await expect(runCli(['schedule', 'status', '--config', path, '--send-owner-now'], vi.fn())).rejects.toThrow('--send-owner-now requires schedule run');
    await expect(runCli(['schedule', 'run', '--config', path, '--send-owner-now'], vi.fn())).rejects.toThrow('Immediate owner digest requires');
    await expect(runCli(['schedule', 'run', '--config', path, '--tick-seconds', '2'], vi.fn())).rejects.toThrow('--tick-seconds requires schedule loop');
    for (const tick of ['0', '-1', '0.5', '1000000']) {
      expect(() => runCli(['schedule', 'loop', '--config', path, '--tick-seconds', tick], vi.fn())).toThrow();
    }
    const loop = vi.spyOn(await import('../../src/schedules/schedule-loop.js'), 'loopSchedules').mockResolvedValue(undefined);
    await runCli(['schedule', 'loop', '--config', path], vi.fn());
    expect(loop).toHaveBeenLastCalledWith(expect.anything(), 'example', expect.any(Function), undefined, false, path, expect.any(Function));
    await runCli(['schedule', 'loop', '--config', path, '--tick-seconds', '2', '--dry-run'], vi.fn());
    expect(loop).toHaveBeenLastCalledWith(expect.anything(), 'example', expect.any(Function), 2, true, path, undefined);
    loop.mockImplementation(async (active, project, report, _tick, dryRun = false) => {
      const pass = { version: 1, kind: 'schedule', project, dryRun, messages: [] };
      report(pass, active);
      report(pass, active);
    });
    const write = vi.fn<(text: string) => void>();
    await runCli(['schedule', 'loop', '--config', path], write);
    expect(write.mock.calls.flat().join('')).toBe('i247 Scheduler unavailable · inspect local lock and installation state\n');
    await runCli(['schedule', 'loop', '--config', path, '--dry-run'], write);
    expect(write.mock.calls.flat().filter(Boolean)).toHaveLength(1);

    for (const args of [['schedule'], ['schedule', 'bad', '--config', path], ['schedule', 'run', '--config', path]]) {
      await expect(runScheduleCli(cliInput(args, vi.fn()))).rejects.toThrow('requires config and project');
    }
  } finally { vi.restoreAllMocks(); directory.remove(); }
});

it('shows an actionable manual T3 plan and binds an actual receipt through the owning CLI without creating a task', async () => {
  const s = stateInstallation();
  s.config.githubReadiness!.testFixture = true;
  s.config.scheduling = schedulingSchema.parse({ command: ['t3'], schedules: {
    reminder: { backend: 't3', owner: 'coordinator', audience: ['supervisor'], timing: { kind: 'interval', intervalSeconds: 60 },
      contents: { kind: 'prompt', prompt: 'Inspect current obligations.' } },
  } });
  writeFileSync(s.file, JSON.stringify(s.config));
  const args = ['--config', s.file], output = vi.fn<(text: string) => void>();
  await runCli(['schedule', 'status', ...args], output);
  expect(output.mock.lastCall![0]).toContain('reminder [t3] unknown');
  s.store.initialize();
  for (const role of ['coordinator', 'supervisor']) registerBinding(s.config, role, `${role}-actual`, 'Controlled host readback');
  s.store.update((state, save) => { state!.recovery.hold = false; save(state!); });
  writeFileSync(s.file, JSON.stringify(s.config));
  await runCli(['schedule', 'status', ...args], output);
  expect(output.mock.lastCall![0]).toContain('missing');
  expect(output.mock.lastCall![0]).toContain('Inspect current obligations.');
  const receipt = s.temp.path + '/receipt.json', at = new Date().toISOString();
  writeFileSync(receipt, JSON.stringify({ installationId: s.store.read()!.installation.id, scheduleId: 'reminder', backend: 't3',
    schedulerId: 'observed-task', observedAt: at, source: 'Controlled actual task listing', availability: 'observed', enabled: true,
    nextRunAt: new Date(Date.now() + 60000).toISOString(), ownerSession: 'coordinator-actual', recipients: { supervisor: 'supervisor-actual' },
    acceptedRevision: desiredRevision(loadConfig(s.file)), timing: s.config.scheduling.schedules.reminder.timing,
    contents: s.config.scheduling.schedules.reminder.contents }));
  const bind = ['schedule', 'bind', ...args, '--role', 'coordinator', '--session', 'coordinator-actual', '--input-file', receipt];
  await runCli(bind, output);
  expect(output.mock.lastCall![0]).toContain('recorded');
  await runCli(bind, output);
  expect(output.mock.lastCall![0]).toContain('unchanged');
  await runCli(['schedule', 'status', ...args, '--format', 'json'], output);
  expect(JSON.parse(output.mock.lastCall![0])).toMatchObject({ installationId: s.store.read()!.installation.id, healthy: true, schedules: [{ status: 'active' }] });
  await expect(runCli(['schedule', 'bind', ...args], output)).rejects.toThrow('trusted role/session');
  await expect(runCli(['schedule', 'status', ...args, '--input-file', receipt], output)).rejects.toThrow('requires schedule bind');
  await expect(runCli(['schedule', 'status', ...args, '--dry-run'], output)).rejects.toThrow('observes only');
  writeFileSync(receipt, '{unreadable backend readback');
  await expect(runCli(bind, output)).rejects.toThrow('readable JSON backend receipt');
});

it('renders real foreground delivery failures and only repeats the block when the retry advances', async () => {
  const s = scheduleInstallation();
  reply.thread = () => new Response(null, { status: 404 });
  const now = Date.parse('2026-11-17T17:00:00Z');
  const intervalSeconds = 2;
  s.config.sensors = { 'host-load': sensorConfigSchema.parse({}) };
  s.config.scheduling = schedulingSchema.parse({
    command: ['t3'],
    schedules: { digest: { backend: 'i247', owner: 'coordinator', audience: ['supervisor'],
      timing: { kind: 'interval', intervalSeconds }, contents: { kind: 'sensors', sensors: ['host-load'], condition: 'changed' } } },
  });
  writeFileSync(s.file, JSON.stringify(s.config));
  for (const role of ['coordinator', 'supervisor']) registerBinding(s.config, role, `${role}-actual`, 'Controlled host readback');
  mockSharedSensorWorker();
  const read = vi.spyOn(builtinSensors['host-load'], 'read').mockReturnValue({ load5: 1, cpus: 8, cpuPercent: null, cpuIntervalMs: null });
  const log = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  vi.useFakeTimers().setSystemTime(now);
  const blocks: string[] = [];
  const running = runCli(['schedule', 'loop', '--config', s.file, '--tick-seconds', '1', '--quiet'], output => {
    if (!output) return;
    blocks.push(output);
    if (blocks.length === 2) process.emit('SIGTERM');
  });
  const failedBlock = (next: number) => 'i247 Scheduler running · 1 schedule enabled\n'
    + `digest · Execution or delivery failed · next due ${new Date(next).toISOString()}\n`;
  try {
    await vi.waitFor(() => expect(blocks).toEqual([failedBlock(now + 2000)]));
    await vi.advanceTimersByTimeAsync(1000);
    expect(blocks).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1000);
    await vi.waitFor(() => expect(blocks).toHaveLength(2));
    const lastAttempt = Object.values(s.store.read()!.schedules!)[0].lastAttempt!;
    expect(lastAttempt).toMatchObject({ result: 'failed' });
    expect(blocks).toEqual([failedBlock(now + 2000), failedBlock(Date.parse(lastAttempt.at) + 2000)]);
    expect(read).toHaveBeenCalledTimes(2);
  } finally {
    process.emit('SIGTERM');
    await running;
    vi.useRealTimers(); read.mockRestore(); log.mockRestore();
  }
});
