import { boardDigestData } from '../fixtures/digest-fixture.js';
import * as operational from '../../src/config/operational-values.js';
import { runSchedules } from '../../src/schedules/schedule-run.js';
import { afterEach, expect, it, vi } from 'vitest';
import { builtinSensors } from '../../src/sensors/builtin-sensors.js';
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
import * as childProcess from 'node:child_process';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { mockSharedSensorWorker } from '../fixtures/schedule-fixture.js';
import { existsSync } from 'node:fs';
import { readTrackedConfig } from '../../src/config/tracked-config.js';

afterEach(() => vi.restoreAllMocks());

it('dry-runs tracked i247 quota digests and supervisor alerts at the configured threshold', async () => {
  mockSharedSensorWorker();
  // Read tracked structure only: no live operational store, network or T3 process.
  const config = operational.applyOperational(readTrackedConfig('i247.yaml'), 'i247', {
    'supervisor.threadId': 'test-supervisor', 'scheduling.threads': { supervisor: 'test-supervisor', coordinator: 'test-coordinator' },
  });
  const directory = temporaryDirectory('schedule-i247-');
  config.root = directory.path;
  const send = vi.fn();
  vi.spyOn(builtinSensors.capacity, 'read').mockResolvedValue({ source: 'builtin', status: 'unknown', reason: 'unconnected', observed_at: null, freshness: 'unknown', cached: false, products: [] });
  vi.spyOn(builtinSensors.flow, 'read').mockReturnValue({ waitingMinutes: 20, greenWaiting: 0, greenPrs: [], decidedWaiting: 0, decidedPrs: [], deliveringPrs: [], readyWaiting: 0, freeSlots: 4, idleRunners: 2, runners: 2 });
  vi.spyOn(builtinSensors.board, 'read').mockReturnValue(boardDigestData());
  vi.spyOn(builtinSensors['delivery-waste'], 'read').mockReturnValue({ runsPerDelivery: 0 } as never);
  vi.spyOn(builtinSensors['thread-observation'], 'read').mockReturnValue({ status: 'partial', audience: ['supervisor', 'coordinator'], subjects: [], brief: 'Controlled standalone observation; context unknown' });
  let matches = 30;
  vi.mocked(childProcess.execFileSync).mockImplementation(() => JSON.stringify({ thread: { threadId: config.scheduling!.threads.coordinator }, messages: Array.from({ length: matches }, () => ({ role: 'user', text: 'super · fyi: assign' })) }));
  try {
    const pass = () => runSchedules(config, 'i247', true, { driver: { send }, now: () => 0 });
    const quiet = await pass();
    const health = (report: typeof quiet) => report.messages.filter(row => row.message.includes('i247 · schedule-health\n'));
    const original = (report: typeof quiet) => report.messages.filter(row => !health(report).includes(row));
    expect(quiet.messages).toHaveLength(5);
    expect(health(quiet).map(row => row.role)).toEqual(['supervisor', 'coordinator']);
    expect(health(quiet).every(row => row.message.includes('unknown'))).toBe(true);
    expect(original(quiet).map(row => row.role)).toEqual(['supervisor', 'coordinator', 'owner']);
    expect(original(quiet).slice(0, 2).every(row => row.message.includes('automation] i247 · quotas'))).toBe(true);
    expect(original(quiet).slice(0, 2).every(row => !row.message.includes('Thread '))).toBe(true);
    expect(original(quiet).every(row => !row.message.includes('Controlled standalone observation; context unknown'))).toBe(true);
    expect(original(quiet)[2].message).not.toContain('thread-observation:');
    expect(original(quiet)[2].message).toContain('i247 · owner-digest');
    expect(original(quiet)[2].message).toContain('board: open tasks=7');
    expect(original(quiet).slice(0, 2).every(row => !row.message.includes('board:'))).toBe(true);
    matches = 31;
    const crossed = await pass();
    expect(crossed.messages).toHaveLength(7);
    expect(health(crossed).map(row => row.role)).toEqual(['supervisor', 'coordinator']);
    expect(original(crossed)).toHaveLength(5);
    expect(original(crossed)[3]).toMatchObject({ role: 'supervisor', threadId: config.supervisor!.threadId, status: 'dry-run' });
    expect(original(crossed)[3].message).toContain('i247 · act-now');
    expect(original(crossed)[3].message).toContain('act-now=yes');
    expect(original(crossed)[4]).toMatchObject({ role: 'owner', threadId: 'owner', status: 'dry-run' });
    expect(config.notifications!.channels['owner-telegram']).toMatchObject({ tokenFile: '~/.config/i247/telegram.token', chatIdFile: '~/.config/i247/telegram.chat' });
    expect(send).not.toHaveBeenCalled();
    expect(existsSync(directory.path + '/.state/schedule.json')).toBe(false);
  } finally { directory.remove(); }
});
