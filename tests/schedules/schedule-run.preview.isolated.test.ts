import { digestTransport } from '../fixtures/runtime/t3-digest-transport.js';
import { collectSchedule } from '../../src/schedules/schedule-acquisition.js';
import { coreStore } from '../../src/config/state/core-store.js';
import { boardDigestData } from '../fixtures/digest-fixture.js';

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
  digestTransport();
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
    expect(output.mock.lastCall?.[0]).toContain('digest/supervisor: would send');
    await expect(runCli(['schedule', 'run', ...args], output)).rejects.toThrow('require schedule run --id');
    await runCli(['schedule', 'run', '--id', 'digest', '--dry-run', '--config', path], output);
    expect(output.mock.lastCall?.[0]).toContain('digest/supervisor: would send');
    read.mockImplementation(async (_active, _project, id) => {
      if (id === 'lead-time') throw new worker.SensorAcquisitionFailure({ status: 'pending/slow', reason: 'Observation deadline' });
      return { runsPerDelivery: 1 };
    });
    const focused = ['schedule', 'run', '--id', 'digest', '--dry-run', '--config', path, '--override', 'digestBudget=1s'];
    await runCli(focused, output);
    expect(output.mock.lastCall?.[0]).toContain('digest/supervisor: would send partial digest');
    expect(output.mock.lastCall?.[0]).toContain('Omitted sensors: lead-time');
    expect(output.mock.lastCall?.[0]).not.toContain('REST');
    await runCli([...focused, '--format', 'json'], output);
    const result: unknown = JSON.parse(output.mock.lastCall![0]);
    expect(result).toMatchObject({ preview: { omittedSensors: ['lead-time'] }, messages: [{ role: 'supervisor', status: 'dry-run' }] });
    expect(result).not.toHaveProperty('preview.diagnostics');
    expect(existsSync(directory.path + '/.state')).toBe(false);
  } finally { read.mockRestore(); }
});

it('reports recovery and STOP, then recognizes a completed one-shot without reopening it', async () => {
  const { config, directory, send, now } = previewFixture();
  const read = vi.spyOn(worker, 'sensorProcess').mockResolvedValue({});
  const store = coreStore(config);
  store.initialize();
  config.context = {};
  digestTransport();
  config.scheduling!.schedules.digest.timing = { kind: 'once', at: new Date(now()).toISOString() };
  const file = directory.path + '/factory.json';
  writeFileSync(file, JSON.stringify(config));
  const output = vi.fn<(line: string) => void>();
  const args = ['schedule', 'run', '--config', file, '--dry-run', '--id', 'digest'];
  const preview = { id: 'digest', force: true };
  try {
    await runCli(args, output);
    expect(output.mock.lastCall?.[0]).toContain('Initialization/recovery');
    expect(output.mock.lastCall?.[0]).toContain('interval=unset (not applicable)');
    store.update((state, save) => { state!.stop = { active: true, source: 'OWNER STOP' }; save(state!); });
    await runCli(args, output);
    expect(output.mock.lastCall?.[0]).toContain('Project stopped');
    store.update((state, save) => { state!.stop = { active: false, source: 'Controlled resume' }; state!.recovery.hold = false; save(state!); });
    await runSchedules(config, config.id, false, { now, driver: { send } });
    const completed = await runSchedules(config, config.id, true, { now, preview });
    expect(completed.preview?.audiences[0].reason).toBe('schedule already completed');
    expect(send).toHaveBeenCalledOnce();
    await expect(runSchedules(config, config.id, false, { preview })).rejects.toThrow('Focused preview requires a dry-run pass');
    await expect(runSchedules(config, config.id, true, { preview: { id: 'absent' } })).rejects.toThrow('enabled i247 sensor schedule');
  } finally { read.mockRestore(); }
});

it('gives roster observation completed board evidence and leaves board-dependent work unstarted after the digest deadline', async () => {
  const { config } = previewFixture();
  config.sensors = {
    'thread-observation': sensorConfigSchema.parse({ audience: ['supervisor'], threadObservation: { workerRoles: ['implementer'] } }),
    'lead-time': sensorConfigSchema.parse({ enabled: false }),
  };
  const roster = vi.fn();
  const snapshot = { tasks: [] };
  const diagnostics = vi.fn();
  const read = vi.spyOn(worker, 'sensorProcess').mockImplementation(async (_config, _project, id, _shared, board) => {
    if (id === 'board') {
      await new Promise(resolve => setTimeout(resolve, 10));
      return { ...boardDigestData(), snapshot };
    }
    if (id === 'thread-observation') {
      roster(board);
      throw new worker.SensorAcquisitionFailure({ status: 'pending/slow', reason: 'Queue deadline elapsed' });
    }
    throw new Error('Unexpected disabled sensor');
  });
  vi.useFakeTimers();
  const sensors = ['board', 'thread-observation', 'lead-time'];
  const collect = (budgetMs: number) => collectSchedule(config, config.id, sensors, ['supervisor'], { budgetMs, diagnostics });
  try {
    const short = collect(1);
    await vi.advanceTimersByTimeAsync(1);
    expect((await short).sensors).toEqual([]);
    expect(roster).not.toHaveBeenCalled();
    const long = collect(20);
    await vi.advanceTimersByTimeAsync(20);
    expect((await long).sensors.map(item => item.id)).toEqual(['board']);
    expect(roster).toHaveBeenCalledWith(snapshot);
    expect(diagnostics).toHaveBeenCalledWith(expect.objectContaining({
      id: 'thread-observation', outcome: 'timeout', reason: 'Queue deadline elapsed', omitted: true,
    }));
  } finally { vi.useRealTimers(); read.mockRestore(); }
});
