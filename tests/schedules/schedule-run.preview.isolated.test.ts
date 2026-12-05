import { boardDigestData } from '../fixtures/digest-fixture.js';
import { workerNow, workerSubject } from '../fixtures/notifications/worker-fixture.js';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';
import { expect, it, vi } from 'vitest';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { scheduleDeclarationSchema } from '../../src/config/schedule-config.js';
import { runCli } from '../../src/cli/cli.js';
import { runSchedules } from '../../src/schedules/schedule-run.js';
import * as worker from '../../src/sensors/sensor-process.js';
import { testSchedule } from '../fixtures/schedule-fixture.js';

function previewFixture(condition: 'changed' | 'threshold' = 'changed') {
  const { config, directory } = testSchedule();
  config.scheduling!.schedules = { digest: scheduleDeclarationSchema.parse({
    backend: 'i247', owner: 'coordinator', audience: ['supervisor'],
    timing: { kind: 'interval', intervalSeconds: 10 },
    contents: { kind: 'sensors', sensors: ['delivery-waste', 'lead-time'], condition },
  }) };
  const send = vi.fn().mockResolvedValue({});
  const now = () => 2000;
  return { config, directory, send, now };
}

it('shares digest rendering, context and dedup with a controlled normal pass', async () => {
  const { config, directory, send, now } = previewFixture();
  const read = vi.spyOn(worker, 'sensorProcess').mockResolvedValue({ status: 'partial', reason: 'Controlled evidence' });
  const preview = { id: 'digest', diagnostics: true };
  const pass = () => runSchedules(config, config.id, true, { now, driver: { send }, preview });
  try {
    const proposed = await pass();
    expect(send).not.toHaveBeenCalled();
    expect(existsSync(directory.path + '/.state')).toBe(false);
    const actual = await runSchedules(config, config.id, false, { now, driver: { send } });
    expect(send).toHaveBeenCalledOnce();
    expect(proposed.messages[0]).toMatchObject({ role: actual.messages[0].role, message: actual.messages[0].message });
    expect(proposed.preview?.diagnostics?.map(entry => entry.outcome)).toEqual(['partial', 'partial']);

    const path = directory.path + '/.state/schedule.json';
    const initial = readFileSync(path, 'utf8');
    const notDue = await pass();
    expect(notDue.preview?.audiences).toEqual([{ role: 'supervisor', reason: 'not due' }]);
    const forced = await runSchedules(config, config.id, true, { now, preview: { ...preview, force: true } });
    expect(forced.preview?.audiences).toEqual([{ role: 'supervisor', reason: 'digest unchanged' }]);
    expect(forced.messages).toEqual([]);
    const examine = (interval: string) => runSchedules(config, config.id, true, {
      now: () => now() + 15000, preview: { id: 'digest', override: `interval=${interval}` },
    });
    expect((await examine('10s')).preview?.audiences[0].reason).toBe('digest unchanged');
    expect((await examine('20s')).preview?.audiences[0].reason).toBe('not due');
    expect(readFileSync(path, 'utf8')).toBe(initial);
  } finally { read.mockRestore(); }
});

it('uses collection and sensor budgets without publishing late observations', async () => {
  vi.useFakeTimers();
  const { config, send, now, directory } = previewFixture();
  const read = vi.spyOn(worker, 'sensorProcess').mockImplementation(async (active, _project, id) => {
    if (id === 'lead-time') {
      expect(active.sensors?.[id].timeoutMs).toBe(100);
      await new Promise(resolve => setTimeout(resolve, 30));
    }
    return { averageLeadTimeMs: 400, slowIncluded: id === 'lead-time' ? 1 : 0 };
  });
  const original = JSON.stringify(config);
  const pass = (budget: number) => runSchedules(config, config.id, true, { now, driver: { send }, preview: {
    id: 'digest', diagnostics: true, override: `interval=20s,digestBudget=${budget}ms,sensors.lead-time.timeout=100ms`,
  } });
  try {
    const short = pass(10);
    await vi.advanceTimersByTimeAsync(10);
    const shortResult = await short;
    expect(shortResult.preview?.diagnostics?.map(entry => entry.outcome)).toEqual(['ok', 'timeout']);
    expect(shortResult.preview?.diagnostics?.[1].omitted).toBe(true);
    expect(shortResult.messages[0].message).not.toContain('lead-time:');

    const long = pass(50);
    await vi.advanceTimersByTimeAsync(50);
    const longResult = await long;
    expect(longResult.preview?.diagnostics?.map(entry => entry.outcome)).toEqual(['ok', 'ok']);
    expect(longResult.messages[0].message).toContain('lead-time:');
    expect(shortResult.messages[0].message).not.toContain('lead-time:');
    expect(JSON.stringify(config)).toBe(original);
    expect(send).not.toHaveBeenCalled();
    expect(existsSync(directory.path + '/.state/schedule.json')).toBe(false);
    const schedule = config.scheduling!.schedules.digest;
    if (schedule.backend !== 'i247') throw new Error('Expected test sensor schedule');
    schedule.digestBudgetMs = 50;
    config.sensors!['lead-time'] = sensorConfigSchema.parse({ timeoutMs: 100 });
    const actual = runSchedules(config, config.id, false, { now, driver: { send } });
    await vi.advanceTimersByTimeAsync(50);
    expect((await actual).messages[0].message).toBe(longResult.messages[0].message);
    expect(send).toHaveBeenCalledOnce();
  } finally { vi.useRealTimers(); read.mockRestore(); }
});

it('keeps threshold eligibility and rejects an unsafe preview source', async () => {
  const { config, now } = previewFixture('threshold');
  const read = vi.spyOn(worker, 'sensorProcess').mockResolvedValue({});
  try {
    const result = await runSchedules(config, config.id, true, { now, preview: { id: 'digest', force: true } });
    expect(result.preview?.audiences[0].reason).toBe('threshold not crossed');
    const schedule = config.scheduling!.schedules.digest;
    if (schedule.backend !== 'i247') throw new Error('Expected test sensor schedule');
    schedule.contents.sensors.push('load');
    await expect(runSchedules(config, config.id, true, { now, preview: { id: 'digest' } })).rejects.toThrow('trusted read-only');
  } finally { read.mockRestore(); }
});

it('exposes diagnostics through both owning CLI entry points', async () => {
  const { config, directory } = previewFixture();
  const read = vi.spyOn(worker, 'sensorProcess').mockResolvedValue({ status: 'unknown' });
  config.context = {};
  config.scheduling!.schedules.digest.audience = ['owner'];
  config.notifications = { channels: {
    primary: { driver: 'telegram', events: ['schedule-digest'], format: 'compact', tokenEnv: 'UNUSED', chatIdEnv: 'UNUSED' },
  } };
  const path = directory.path + '/factory.json';
  writeFileSync(path, JSON.stringify(config));
  const output = vi.fn<(text: string) => void>();
  const args = ['--config', path, '--diagnostics'];
  try {
    await runCli(['sense', '--sensor', 'delivery-waste', ...args], output);
    expect(output.mock.lastCall?.[0]).toContain('delivery-waste: unknown');
    expect(read.mock.lastCall?.[6]?.readOnly).toBe(true);
    await runCli(['schedule', 'run', '--id', 'digest', '--dry-run', '--override', 'interval=20s', ...args], output);
    expect(output.mock.lastCall?.[0]).toContain('interval=20000ms (override)');
    expect(output.mock.lastCall?.[0]).toContain('digest/owner: would send');
    await expect(runCli(['schedule', 'run', ...args], output)).rejects.toThrow('require schedule run --id');
  } finally { read.mockRestore(); }
});

it('renders owner channel text from the same known roster and suppresses unchanged follow-up', async () => {
  const { config, send } = previewFixture();
  vi.useFakeTimers().setSystemTime(workerNow);
  const schedule = config.scheduling!.schedules.digest;
  if (schedule.backend !== 'i247') throw new Error('Expected test sensor schedule');
  schedule.audience = ['owner'];
  config.roles.supervisor.language = 'en';
  schedule.contents.sensors = ['board', 'thread-observation'];
  config.notifications = { channels: {
    primary: { driver: 'telegram', events: ['schedule-digest'], tokenEnv: 'UNUSED', chatIdEnv: 'UNUSED' },
  } };
  config.sensors!['thread-observation'] = sensorConfigSchema.parse({
    threadObservation: { workerRoles: ['implementer', 'reviewer'] },
  });
  const subjects = [workerSubject('implementer', 'active'), workerSubject('implementer', 'completed', false),
    workerSubject('reviewer', 'reviewed', false), workerSubject('implementer', 'unknown', true, 1)];
  const read = vi.spyOn(worker, 'sensorProcess').mockImplementation(async (_config, _project, id) =>
    id === 'board' ? boardDigestData() : { status: 'partial', subjects, rosterComplete: true });
  const now = () => workerNow;
  const preview = { id: 'digest', force: true };
  try {
    const proposed = await runSchedules(config, config.id, true, { now, preview });
    expect(proposed.messages[0].activeWorkers).toEqual({ confirmedActive: 1, unknownStates: 1 });
    expect(proposed.messages[0].destinations?.[0].message).toContain('Active: at least 1; unknown states: 1');
    const sent = await runSchedules(config, config.id, false, { now, driver: { send } });
    expect(sent.messages[0].activeWorkers).toEqual(proposed.messages[0].activeWorkers);
    const quiet = await runSchedules(config, config.id, true, { now, preview });
    expect(quiet.preview?.audiences[0].reason).toBe('digest unchanged');
    expect(send).toHaveBeenCalledOnce();
    subjects.shift();
    const incomplete = await runSchedules(config, config.id, true, { now, preview });
    expect(incomplete.messages[0].activeWorkers).toEqual({ confirmedActive: 0, unknownStates: 1 });
  } finally { vi.useRealTimers(); read.mockRestore(); }
});
