import { TelegramDeliveryFailure } from '../../src/notifications/telegram-driver.js';
import { scheduleFixture } from '../fixtures/schedule-fixture.js';
import { expect, it, vi } from 'vitest';
import { runSchedules } from '../../src/schedules/schedule-run.js';
import * as files from 'node:fs';
it('sends only rising thresholds, respects intervals, and persists across passes for both roles', async () => {
  const { config, directory, set } = scheduleFixture();
  config.scheduling!.alias = '[quota timer]';
  const driver = { send: vi.fn() };
  const pass = (time: number) => runSchedules(config, 'example', false, { driver, now: () => time });
  try {
    expect((await pass(0)).messages).toEqual([]);
    set(5);
    expect((await pass(9999)).messages).toEqual([]);
    expect((await pass(10000)).messages).toHaveLength(2);
    expect(driver.send.mock.calls.map(([message]) => message.threadId)).toEqual(['thread-s', 'thread-c']);
    expect(driver.send.mock.calls[0][0].message).toContain('[quota timer] example · quota\nload: value=5; act-now=yes');
    expect((await pass(20000)).messages).toEqual([]);
    set(1); await pass(30000);
    set(7); expect((await pass(40000)).messages).toHaveLength(2);
    expect(driver.send).toHaveBeenCalledTimes(4);
  } finally { directory.remove(); }
});

it('dry-runs changed digests without advancing state and filters sensor audiences', async () => {
  const { config, directory, set } = scheduleFixture('changed');
  const driver = { send: vi.fn() };
  const now = () => 0;
  try {
    expect((await runSchedules(config, 'example', true, { driver, now })).messages).toHaveLength(2);
    expect(files.existsSync(directory.path + '/.state/schedule.json')).toBe(false);
    await runSchedules(config, 'example', false, { driver, now });
    expect((await runSchedules(config, 'example', false, { driver, now: () => 10000 })).messages).toEqual([]);
    set(4);
    expect((await runSchedules(config, 'example', false, { driver, now: () => 20000 })).messages).toHaveLength(2);
    config.sensors!.load.audience = ['other'];
    expect((await runSchedules(config, 'example', true, { driver, now: () => 30000 })).messages).toEqual([]);
    expect(driver.send).toHaveBeenCalledTimes(4);
  } finally { directory.remove(); }
});

it.each(['threshold', 'changed'] as const)('retries an uncertain %s digest only when due, including after restart', async condition => {
  const { config, directory, set } = scheduleFixture(condition);
  config.scheduling!.schedules.quota.audience = ['supervisor'];
  set(5);
  const log = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const driver = { send: vi.fn().mockImplementationOnce(() => {
    expect(files.readFileSync(directory.path + '/.state/schedule.json', 'utf8')).toContain('"failed":true');
    throw new Error('private subprocess output');
  }) };
  const pass = (time: number) => runSchedules(config, 'example', false, { driver, now: () => time });
  try {
    await expect(pass(0)).rejects.toThrow('digest will retry at the next due interval');
    expect((await pass(9999)).messages).toEqual([]);
    expect(driver.send).toHaveBeenCalledTimes(1);
    expect((await pass(10000)).messages).toHaveLength(1);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('retrying digest after uncertain delivery; duplicates possible'));
    expect(files.readFileSync(directory.path + '/.state/schedule.json', 'utf8')).toContain('"failed":false');
    expect((await pass(20000)).messages).toEqual([]);
    expect(driver.send).toHaveBeenCalledTimes(2);
  } finally { log.mockRestore(); directory.remove(); }
});

it('ignores numeric observation ages in custom sensor briefs', async () => {
  const { config, directory } = scheduleFixture('changed');
  const driver = { send: vi.fn() };
  const save = (age: number) => files.writeFileSync(directory.path + '/load.json', JSON.stringify({ value: 2, age_seconds: age, observed_at: age, freshness: age }));
  try {
    save(0);
    await runSchedules(config, 'example', false, { driver, now: () => 0 });
    save(60);
    expect((await runSchedules(config, 'example', false, { driver, now: () => 10000 })).messages).toEqual([]);
  } finally { directory.remove(); }
});

it('keeps code-owned Telegram failure metadata in the retry diagnostic', async () => {
  const s = scheduleFixture('changed');
  try {
    const driver = { send: vi.fn().mockRejectedValue(new TelegramDeliveryFailure('http', 32, 503)) };
    await expect(runSchedules(s.config, 'example', false, { driver, now: () => 0 })).rejects.toThrow('stage=http; status=503; payloadLength=32');
  } finally { s.directory.remove(); }
});
