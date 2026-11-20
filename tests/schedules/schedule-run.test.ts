import type { SendDriver } from '../../src/schedules/schedule-driver.js';
import { scheduleStore } from '../../src/schedules/schedule-store.js';
import { scheduleFixture } from '../fixtures/schedule-fixture.js';
import { expect, it, vi } from 'vitest';
import { runSchedules } from '../../src/schedules/schedule-run.js';
import * as files from 'node:fs';
import * as sensing from '../../src/sensors/sense.js';
import { scheduleDeclarationSchema } from '../../src/config/schedule-config.js';
it('sends only rising thresholds, respects intervals, and persists across passes for both roles', async () => {
  const { config, directory, set } = scheduleFixture();
  config.scheduling!.alias = '[quota timer]';
  const driver = { send: vi.fn<SendDriver['send']>() };
  const pass = (time: number) => runSchedules(config, 'example', false, { driver, now: () => time });
  try {
    expect((await pass(0)).messages).toEqual([]);
    set(5);
    expect((await pass(9999)).messages).toEqual([]);
    expect((await pass(10000)).messages).toHaveLength(2);
    expect(driver.send.mock.calls.map(([message]) => message.threadId)).toEqual(['thread-s', 'thread-c']);
    expect(driver.send.mock.calls[0][0].message).toContain('load · value=5 > 3.');
    expect(driver.send.mock.calls[1][0].message).toContain('[quota timer] example · quota\nload · value=5 > 3.');
    expect((await pass(20000)).messages).toEqual([]);
    set(1); await pass(30000);
    set(7); expect((await pass(40000)).messages).toHaveLength(2);
    expect(driver.send).toHaveBeenCalledTimes(4);
  } finally { directory.remove(); }
});

it('dry-runs changed digests without advancing state and filters sensor audiences', async () => {
  const { config, directory, set } = scheduleFixture('changed');
  const driver = { send: vi.fn<SendDriver['send']>() };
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
  const driver = { send: vi.fn<SendDriver['send']>().mockImplementationOnce(() => {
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
  const send = vi.fn<SendDriver['send']>();
  const save = (age: number) => files.writeFileSync(directory.path + '/load.json', JSON.stringify({ value: 2, age_seconds: age, observed_at: age, freshness: age }));
  try {
    save(0);
    await runSchedules(config, 'example', false, { driver: { send }, now: () => 0 });
    save(60);
    expect((await runSchedules(config, 'example', false, { driver: { send }, now: () => 10000 })).messages).toEqual([]);
  } finally { directory.remove(); }
});


it('does not acquire sensor work for disabled declarations or execute T3 prompts in the sensor loop', async () => {
  const { config, directory } = scheduleFixture();
  const driver = { send: vi.fn<SendDriver['send']>() };
  config.scheduling!.schedules.quota.enabled = false;
  config.scheduling!.schedules.wakeup = scheduleDeclarationSchema.parse({ backend: 't3', owner: 'coordinator',
    audience: ['supervisor'], timing: { kind: 'interval', intervalSeconds: 60 }, contents: { kind: 'prompt', prompt: 'Observe approved work.' } });
  try {
    expect((await runSchedules(config, 'example', false, { driver, now: () => 10000 })).messages).toEqual([]);
    expect(driver.send).not.toHaveBeenCalled();
    expect(files.existsSync(directory.path + '/.state/schedule.json')).toBe(false);
  } finally { directory.remove(); }
});

it('runs a due one-shot once across passes and recipient replacement without advancing it on dry-run', async () => {
  const { config, directory } = scheduleFixture('changed');
  config.scheduling!.schedules.quota.timing = { kind: 'once', at: new Date(10000).toISOString() };
  const driver = { send: vi.fn<SendDriver['send']>() };
  const pass = (time: number, dryRun = false) => runSchedules(config, 'example', dryRun, { driver, now: () => time });
  try {
    expect((await pass(9999)).messages).toEqual([]);
    expect((await pass(10000, true)).messages).toHaveLength(2);
    expect(files.existsSync(directory.path + '/.state/schedule.json')).toBe(false);
    expect((await pass(10000)).messages).toHaveLength(2);
    expect((await pass(20000)).messages).toEqual([]);
    config.scheduling!.threads.supervisor = 'replacement-thread';
    expect((await pass(30000)).messages).toEqual([]);
    expect(driver.send).toHaveBeenCalledTimes(2);
  } finally { directory.remove(); }
});


it('does not persist dry-run acquisition or audience evaluation failures and releases the pass lock', async () => {
  const { config, directory } = scheduleFixture('changed');
  const driver = { send: vi.fn<SendDriver['send']>() };
  const pass = () => runSchedules(config, 'example', true, { driver, now: () => 0 });
  const actualSense = sensing.sense;
  const evaluate = vi.spyOn(sensing, 'sense');
  try {
    files.writeFileSync(directory.path + '/load.json', 'invalid JSON');
    await expect(pass()).rejects.toThrow();
    files.writeFileSync(directory.path + '/load.json', '{"value":5}');
    evaluate.mockImplementation((...args) => args[3]
      ? Promise.reject(new Error('controlled audience evaluation failure')) : actualSense(...args));
    await expect(pass()).rejects.toThrow('controlled audience evaluation failure');
    expect(driver.send).not.toHaveBeenCalled();
    expect(files.existsSync(directory.path + '/.state/schedule.json')).toBe(false);
    evaluate.mockRestore();
    expect((await pass()).messages).toHaveLength(2);
    expect(files.existsSync(directory.path + '/.state/schedule.json')).toBe(false);
  } finally { evaluate.mockRestore(); directory.remove(); }
});


it('dispatches a healthy declaration and reports the first error after one rejected read shared by two due declarations', async () => {
  const { config, directory, set } = scheduleFixture('changed');
  const quota = config.scheduling!.schedules.quota;
  const broken = structuredClone(quota);
  if (broken.contents.kind !== 'sensors') throw new Error('Expected sensor declaration');
  broken.contents.sensors = ['load', 'thread-observation'];
  config.scheduling!.schedules = { first: broken, quota, last: structuredClone(broken) };
  const marker = directory.path + '/reads.log';
  config.sensors!['thread-observation'] = { ...config.sensors!.load, audience: ['supervisor', 'coordinator'],
    command: [process.execPath, '-e', 'require("node:fs").appendFileSync(process.argv[1], "read\\n"); console.log("invalid JSON")', marker] };
  set(5);
  const driver = { send: vi.fn<SendDriver['send']>() }, acquisition = vi.spyOn(sensing, 'sense'), now = 12345;
  try {
    const failure = await runSchedules(config, 'example', false, { driver, now: () => now }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(SyntaxError);
    expect(driver.send.mock.calls.map(([message]) => message.threadId)).toEqual(['thread-s', 'thread-c']);
    expect(driver.send.mock.calls.every(([message]) => message.message.includes('example · quota'))).toBe(true);
    expect(driver.send.mock.calls.every(([message]) => message.message.includes('load: value=5'))).toBe(true);
    expect(acquisition.mock.calls.filter(([, , sensor]) => sensor === 'load')).toHaveLength(1);
    const brokenCall = acquisition.mock.calls.findIndex(([, , sensor]) => sensor === 'thread-observation');
    expect(files.readFileSync(marker, 'utf8')).toBe('read\n');
    await expect(acquisition.mock.results[brokenCall].value).rejects.toBe(failure);
    const evaluations = acquisition.mock.calls.filter(([, , , role]) => role).map(call => call[4]);
    expect(evaluations).toHaveLength(2);
    expect(evaluations[0]).toHaveProperty('snapshots.now', now);
    expect((evaluations[0] as { snapshots: unknown }).snapshots).toBe((evaluations[1] as { snapshots: unknown }).snapshots);
    const receipts = scheduleStore(directory.path).read();
    expect(Object.keys(receipts)).toHaveLength(2);
    expect(Object.values(receipts)).toEqual([expect.objectContaining({ at: now, failed: false }), expect.objectContaining({ at: now, failed: false })]);
  } finally { acquisition.mockRestore(); directory.remove(); }
});
