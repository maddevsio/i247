import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { expect, it, onTestFinished } from 'vitest';
import { registerBinding } from '../../src/config/state/bindings.js';
import { schedulingSchema } from '../../src/config/schedule-config.js';
import { scheduleInstallation } from '../fixtures/schedule-fixture.js';
import { persistedLimits } from '../../src/config/state/state-schema.js';
import { schedulerLockState } from '../../src/schedules/schedule-ownership.js';
import { scheduleStore } from '../../src/schedules/schedule-store.js';

function foreground(args: string[]) {
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/main.ts', ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', chunk => { stderr += chunk; });
  const exited = once(child, 'close');
  const lines = createInterface({ input: child.stdout });
  onTestFinished(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await exited;
  });
  return { pid: child.pid, async report(): Promise<unknown> {
    const report = [];
    for await (const line of lines) {
      report.push(line);
      if (line === '}') return JSON.parse(report.join('\n'));
    }
    throw new Error(stderr);
  }, async finish(signal?: NodeJS.Signals, code: number | null = 0) {
    if (signal) child.kill(signal);
    expect(await exited, stderr).toEqual([code, code === null ? signal : null]);
    return stderr;
  } };
}

it('excludes a second foreground writer, then restarts the same CLI after Ctrl+C with its history and dedupe memory', async () => {
  const s = scheduleInstallation(), delivered = s.temp.path + '/delivered';
  s.config.sensors = { reading: { enabled: true, audience: [], thresholds: [], waitingMinutes: 20, windowDays: 1,
    command: [process.execPath, '-e', 'console.log(JSON.stringify({ value: 1 }))'] } };
  s.config.scheduling = schedulingSchema.parse({
    command: [process.execPath, '-e', 'require("node:fs").appendFileSync(process.argv[1], "sent\\n")', '--', delivered],
    schedules: { digest: { backend: 'i247', owner: 'coordinator', audience: ['supervisor'], timing: { kind: 'interval', intervalSeconds: 3600 },
      contents: { kind: 'sensors', sensors: ['reading'], condition: 'changed' } } },
  });
  writeFileSync(s.file, JSON.stringify(s.config));
  for (const role of ['coordinator', 'supervisor']) registerBinding(s.config, role, `${role}-actual`, 'Fixture host readback');
  const args = ['schedule', 'loop', '--config', s.file, '--format', 'json', '--quiet'];
  const first = foreground(args);
  expect(await first.report()).toMatchObject({ messages: [{ status: 'sent' }] });
  const before = s.store.read()!, memory = scheduleStore(s.config.root).read();
  const competing = foreground(args);
  expect(await competing.finish(undefined, 2)).toContain('already active');
  expect(s.store.read()).toEqual(before);

  await first.finish('SIGINT');
  expect(schedulerLockState(s.config)).toBe('free');
  const stopped = s.store.read()!;
  expect(stopped.guards).toEqual({});
  const [firstReceipt] = Object.values(before.schedules!);
  expect(Object.values(stopped.schedules!)).toEqual([{ ...firstReceipt, enabled: false, nextRunAt: null,
    source: 'Actual foreground i247 schedule loop shutdown', observedAt: asymmetric.any(String) }]);

  const replacement = foreground(args);
  expect(await replacement.report()).toMatchObject({ messages: [] });
  const receipts = Object.values(s.store.read()!.schedules!);
  expect(receipts).toEqual([...Object.values(stopped.schedules!), expect.objectContaining({ schedulerId: String(replacement.pid), enabled: true })]);
  expect(scheduleStore(s.config.root).read()).toEqual(memory);
  expect(readFileSync(delivered, 'utf8')).toBe('sent\n');
  await replacement.finish('SIGKILL', null);
  expect(schedulerLockState(s.config)).toBe('free');
  const killed = s.store.read()!;
  expect(killed.guards['schedule-loop'].pid).toBe(replacement.pid);
  const unknownPid = 999999999;
  s.store.update((state, save) => {
    const observedAt = new Date().toISOString();
    state!.guards[`process:${unknownPid}`] = { pid: unknownPid, observedAt, source: 'Actual foreground schedule writer' };
    state!.schedules!.historical = { ...firstReceipt, observedAt, schedulerId: String(unknownPid), processInstance: undefined };
    const vacant = persistedLimits.scheduleReceiptLimit - Object.keys(state!.schedules!).length;
    for (let index = 0; index < vacant; index++) {
      state!.schedules![`history-${index}`] = { ...firstReceipt, schedulerId: String(unknownPid - index - 1),
        observedAt: new Date(1000 + index).toISOString(), lastAttempt: undefined };
    }
    save(state!);
  });
  const afterKill = foreground(args);
  expect(await afterKill.report()).toMatchObject({ messages: [] });
  expect(s.store.read()!.schedules!.historical.schedulerId).toBe(String(unknownPid));
  expect(s.store.read()!.schedules!['history-0']).toBeUndefined();
  expect(s.store.read()!.guards[`process:${unknownPid}`]).toBeUndefined();
  await afterKill.finish('SIGINT');
}, 25000);

it('releases a standalone pass receipt so the next CLI can send one unchanged owner digest', () => {
  const s = scheduleInstallation(), delivered = s.temp.path + '/delivered';
  s.config.notifications = undefined;
  s.config.sensors = { reading: { enabled: true, audience: [], thresholds: [], waitingMinutes: 20,
    command: [process.execPath, '-e', 'console.log(JSON.stringify({ value: 1 }))'] } };
  s.config.scheduling = schedulingSchema.parse({
    command: [process.execPath, '-e', 'require("node:fs").appendFileSync(process.argv[1], JSON.stringify(process.argv.at(-1)) + String.fromCharCode(10))', '--', delivered],
    threads: { owner: 'owner-actual' },
    schedules: { 'owner-digest': { backend: 'i247', owner: 'coordinator', audience: ['owner'], timing: { kind: 'interval', intervalSeconds: 3600 },
      contents: { kind: 'sensors', sensors: ['reading'], condition: 'changed' } } },
  });
  writeFileSync(s.file, JSON.stringify(s.config));
  registerBinding(s.config, 'owner', 'owner-actual', 'Fixture host readback');
  const run = (...flags: string[]): unknown => JSON.parse(execFileSync(process.execPath,
    ['--import', 'tsx', 'src/main.ts', 'schedule', 'run', '--config', s.file, '--format', 'json', '--quiet', ...flags],
    { encoding: 'utf8', timeout: 10000 }));
  expect(run()).toMatchObject({ messages: [{ role: 'owner', status: 'sent' }] });
  const [receipt] = Object.values(s.store.read()!.schedules!);
  expect(receipt).toMatchObject({ enabled: false, nextRunAt: null, source: 'Actual foreground i247 schedule pass release',
    lastAttempt: { result: 'success' } });
  expect(schedulerLockState(s.config)).toBe('free');
  expect(run('--send-owner-now')).toMatchObject({ messages: [{ role: 'owner', status: 'sent' }] });
  expect(run()).toMatchObject({ messages: [] });
  const deliveries = readFileSync(delivered, 'utf8').trim().split('\n');
  expect(deliveries).toHaveLength(2);
  expect(deliveries[1]).toBe(deliveries[0]);
}, 20000);
