import { boardDigestData } from '../fixtures/digest-fixture.js';
import * as operational from '../../src/config/operational-values.js';
import { runSchedules } from '../../src/schedules/schedule-run.js';
import { afterEach, expect, it, vi } from 'vitest';
import { builtinSensors } from '../../src/sensors/builtin-sensors.js';
vi.mock('node:child_process', async original => ({ ...await original<typeof import('node:child_process')>(), execFileSync: vi.fn() }));
vi.mock('../../src/sensors/thread-observation/sensor.js', async original => ({
  ...await original<typeof import('../../src/sensors/thread-observation/sensor.js')>(), threadObservationSensor: vi.fn(),
}));
import * as childProcess from 'node:child_process';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { mockSharedSensorWorker } from '../fixtures/schedule-fixture.js';
import { existsSync } from 'node:fs';
import { readTrackedConfig } from '../../src/config/tracked-config.js';
import { threadObservationSensor } from '../../src/sensors/thread-observation/sensor.js';

afterEach(() => vi.restoreAllMocks());

it('dry-runs tracked i247 digest routes and alerts at the remaining act-now thresholds', async () => {
  mockSharedSensorWorker();
  // Read tracked structure only: no live operational store, network or T3 process.
  const config = operational.applyOperational(readTrackedConfig('tests/fixtures/configuration/legacy-i247.yaml'), 'i247', {
    'supervisor.threadId': 'test-supervisor', 'scheduling.threads': { supervisor: 'test-supervisor', coordinator: 'test-coordinator' },
  });
  const directory = temporaryDirectory('schedule-i247-');
  config.root = directory.path;
  const send = vi.fn();
  vi.spyOn(builtinSensors.capacity, 'read').mockResolvedValue({ source: 'builtin', status: 'unknown', reason: 'unconnected', observed_at: null, freshness: 'unknown', cached: false, products: [] });
  vi.spyOn(builtinSensors.flow, 'read').mockReturnValue({ waitingMinutes: 20, greenWaiting: 0, greenPrs: [], decidedWaiting: 0, decidedPrs: [], deliveringPrs: [], readyWaiting: 0, freeSlots: 4, idleRunners: 2, runners: 2 });
  vi.spyOn(builtinSensors.board, 'read').mockReturnValue(boardDigestData());
  let runsPerDelivery = 2;
  vi.spyOn(builtinSensors['delivery-waste'], 'read').mockImplementation(() => ({ runsPerDelivery }) as never);
  vi.mocked(threadObservationSensor).mockResolvedValue({ status: 'partial', audience: ['supervisor', 'coordinator'], subjects: [], brief: 'Controlled standalone observation; context unknown' });
  const noIntent = 27;
  vi.mocked(childProcess.execFileSync).mockImplementation(() => JSON.stringify({ thread: { threadId: config.scheduling!.threads.coordinator }, messages: Array.from({ length: noIntent }, () => ({ role: 'user', text: 'Without an intent header' })) }));
  try {
    const pass = () => runSchedules(config, 'i247', true, { driver: { send }, now: () => 0 });
    const quiet = await pass();
    expect(quiet.messages.map(row => row.role)).toEqual(['supervisor', 'coordinator', 'owner']);
    const [sup, , ownerDigest] = quiet.messages.map(row => row.message);
    expect(sup).toContain('automation] i247 · sup-feed');
    expect(sup).not.toContain('Thread ');
    expect(sup).not.toContain('Controlled standalone observation; context unknown');
    expect(sup).not.toContain('board:');
    expect(ownerDigest).not.toContain('thread-observation:');
    expect(ownerDigest).toContain('i247 · owner-feed');
    expect(ownerDigest).toContain('board: open tasks=7');
    expect(sup).not.toMatch(/^delivery-waste: .*act-now=yes$/m);
    runsPerDelivery = 3;
    const messages = (await pass()).messages.filter(row => row.role !== 'owner');
    expect(messages.map(row => row.role)).toEqual(['supervisor', 'coordinator']);
    for (const { message } of messages) {
      expect(message).toMatch(/^delivery-waste: .*act-now=yes$/m);
      expect(message).not.toContain('message-load:');
    }
    expect(config.notifications!.channels['owner-telegram']).toMatchObject({ tokenFile: '~/.config/i247/telegram.token', chatIdFile: '~/.config/i247/telegram.chat' });
    expect(send).not.toHaveBeenCalled();
    expect(existsSync(directory.path + '/.state/schedule.json')).toBe(false);
  } finally { directory.remove(); }
});
