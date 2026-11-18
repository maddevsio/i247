import { readFileSync, writeFileSync } from 'node:fs';
import * as processes from 'node:child_process';
import { assert, expect, it, vi } from 'vitest';
import { runSchedules } from '../../src/schedules/schedule-run.js';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';
import { scheduleFixture } from '../fixtures/schedule-fixture.js';

vi.mock('node:child_process', { spy: true });

it('compares compact quota briefs, ignoring observation times and ages and percentage drift but sending reset and state changes', async () => {
  const { config, directory } = scheduleFixture('changed');
  const target = config;
  const quotaSchedule = target.scheduling!.schedules.quota;
  assert(quotaSchedule.backend === 'i247');
  quotaSchedule.contents.sensors = ['capacity'];
  const command = [process.execPath, '-e', 'console.log(require("fs").readFileSync("capacity.json","utf8"))'];
  target.sensors = { capacity: sensorConfigSchema.parse({ command }) };
  const readCommand = vi.mocked(processes.execFileSync).mockImplementation((executable, args, options) => {
    expect(executable).toBe(command[0]); expect(args).toEqual(command.slice(1));
    expect(options).toMatchObject({ cwd: directory.path, encoding: 'utf8' });
    return readFileSync(directory.path + '/capacity.json', 'utf8');
  });
  const window = { window_minutes: 10080, remaining_percent: 68.1, state: 'open', resets_at: '2026-11-01T00:00:00Z' };
  const quota = { status: 'available', observed_at: '2026-11-01T00:00:00Z', age_seconds: null as number | null, freshness: 'live', pools: [{ windows: [window] }] };
  const data = { status: 'available', freshness: 'fresh', products: [{ product: 'codex', quota }], github: { remaining: 3200, limit: 5000 }, throttling: { example: { mode: 'normal' } } };
  const save = () => writeFileSync(directory.path + '/capacity.json', JSON.stringify(data));
  const driver = { send: vi.fn() };
  const pass = (time: number, dryRun = false) => runSchedules(config, 'example', dryRun, { driver, now: () => time });
  const expectUnknown = async (time: number) => {
    const result = await pass(time);
    expect(result.messages).toHaveLength(2);
    expect(result.messages[0].message).toContain('codex: неизвестно');
  };
  try {
    quota.status = 'unknown'; quota.pools = []; save();
    expect((await pass(-10000)).messages).toHaveLength(2);
    quota.status = 'available'; quota.pools = [{ windows: [window] }]; save();
    readCommand.mockClear();
    expect((await pass(0, true)).messages[0].message).toContain('7d: осталось 68.1%');
    expect(readCommand).toHaveBeenCalledTimes(1);
    const delivered = await pass(0);
    expect(delivered.messages.map(item => [item.role, item.threadId])).toEqual([['supervisor', 'thread-s'], ['coordinator', 'thread-c']]);
    expect(delivered.messages[1].message).not.toContain('68.1%');
    quota.observed_at = '2026-11-02T00:00:00Z'; quota.age_seconds = 60; quota.freshness = 'cache_fresh';
    window.resets_at = '2026-11-01T00:00:00.500Z'; save();
    expect((await pass(10000)).messages).toEqual([]);
    data.github.remaining = 3191;
    window.remaining_percent = 68.2; save();
    expect((await pass(20000)).messages).toEqual([]);
    window.resets_at = '2026-11-03T00:00:00Z'; save();
    expect((await pass(30000)).messages).toHaveLength(2);
    window.remaining_percent = 69.1; save();
    expect((await pass(40000)).messages).toEqual([]);
    data.throttling.example.mode = 'narrow'; save();
    expect((await pass(50000)).messages).toHaveLength(2);
    window.state = 'exhausted'; save();
    expect((await pass(60000)).messages).toHaveLength(2);
    quota.status = 'unknown'; quota.pools = []; save();
    expect((await pass(70000)).messages).toEqual([]);
    expect((await pass(300000)).messages).toEqual([]);
    await expectUnknown(310000);
    quota.status = 'available'; quota.pools = [{ windows: [window] }]; save();
    expect((await pass(380000)).messages).toHaveLength(2);
    quota.status = 'unknown'; quota.pools = []; data.throttling.example.mode = 'normal'; save();
    await expectUnknown(390000);
    quota.status = 'available'; quota.pools = [{ windows: [window] }]; save();
    expect((await pass(400000)).messages).toEqual([]);
  } finally { readCommand.mockRestore(); directory.remove(); }
});
