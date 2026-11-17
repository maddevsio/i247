import { readFileSync, writeFileSync } from 'node:fs';
import * as processes from 'node:child_process';
import { assert, expect, it, vi } from 'vitest';
import { runSchedules } from '../../src/schedules/schedule-run.js';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';
import { scheduleFixture } from '../fixtures/schedule-fixture.js';

vi.mock('node:child_process', { spy: true });

it('compares compact quota briefs, ignoring observation times and ages but sending percentage and state changes', async () => {
  const { config, directory } = scheduleFixture('changed');
  const target = config;
  const quotaSchedule = target.scheduling!.schedules.quota;
  assert(quotaSchedule.backend === 'i247');
  quotaSchedule.contents.sensors = ['capacity'];
  target.sensors = { capacity: sensorConfigSchema.parse({ command: [process.execPath, '-e', 'console.log(require("fs").readFileSync("capacity.json","utf8"))'] }) };
  const execute = vi.mocked(processes.execFileSync);
  const original = execute.getMockImplementation()!;
  const command = target.sensors.capacity.command!;
  execute.mockImplementation((file, args, options) => {
    if (file === command[0] && JSON.stringify(args) === JSON.stringify(command.slice(1)) && options?.cwd === directory.path) {
      return readFileSync(directory.path + '/capacity.json', 'utf8');
    }
    return original(file, args, options);
  });
  const window = { window_minutes: 10080, remaining_percent: 68.1, state: 'open', resets_at: '2026-11-01T00:00:00Z' };
  const quota = { status: 'available', observed_at: '2026-11-01T00:00:00Z', age_seconds: null as number | null, freshness: 'live', pools: [{ windows: [window] }] };
  const data = { products: [{ product: 'codex', quota }], github: { remaining: 3200, limit: 5000 }, throttling: { example: { mode: 'normal' } } };
  const save = () => writeFileSync(directory.path + '/capacity.json', JSON.stringify(data));
  const driver = { send: vi.fn() };
  const pass = (time: number, dryRun = false) => runSchedules(config, 'example', dryRun, { driver, now: () => time });
  const expectUnknown = async (time: number) => {
    const result = await pass(time);
    expect(result.messages).toHaveLength(2);
    expect(result.messages[0].message).toContain('codex unknown');
  };
  try {
    quota.status = 'unknown'; quota.pools = []; save();
    expect((await pass(-10000)).messages).toHaveLength(2);
    quota.status = 'available'; quota.pools = [{ windows: [window] }]; save();
    const digest = (await pass(0, true)).messages[0].message;
    expect(digest.split('\n').filter(Boolean)).toHaveLength(5);
    expect(digest).toContain('capacity:\ncodex available 7d 68% left open reset 2026-11-01T00:00Z\n\nGitHub REST 3200/5000; GitHub GraphQL unknown; throttle normal\nact-now=no');
    await pass(0);
    quota.observed_at = '2026-11-02T00:00:00Z'; quota.age_seconds = 60; quota.freshness = 'cache_fresh';
    window.resets_at = '2026-11-01T00:00:00.500Z'; save();
    expect((await pass(10000)).messages).toEqual([]);
    data.github.remaining = 3191;
    window.remaining_percent = 68.2; save();
    expect((await pass(20000)).messages).toEqual([]);
    window.resets_at = '2026-11-03T00:00:00Z'; save();
    expect((await pass(30000)).messages).toHaveLength(2);
    window.remaining_percent = 69.1; save();
    expect((await pass(40000)).messages).toHaveLength(2);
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
  } finally { execute.mockImplementation(original); directory.remove(); }
});
