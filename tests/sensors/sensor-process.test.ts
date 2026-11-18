import { expect, it, vi } from 'vitest';
import { execFile } from 'node:child_process';
import { VerbRefusal } from '../../src/model/verb-refusal.js';
import { sensorProcess } from '../../src/sensors/sensor-process.js';
import { sense } from '../../src/sensors/sense.js';
import { configuration } from '../fixtures/config-fixture.js';
vi.mock('node:child_process', () => ({ execFile: vi.fn() }));

it('bounds the real process boundary, supplies config over stdin and parses observations', async () => {
  const end = vi.fn();
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  vi.mocked(execFile).mockImplementation((...args: unknown[]) => {
    expect(args[2]).toMatchObject({ timeout: 10000, maxBuffer: 1048576 });
    const callback = args[3] as (error: Error | null, stdout: string, stderr: string) => void;
    callback(null, '{"data":{"tasks":3}}', 'github calls: 2 (writes 0)\n');
    return { stdin: { end } } as never;
  });
  expect(await sensorProcess(configuration(), 'example', 'board')).toEqual({ tasks: 3 });
  expect(JSON.parse(end.mock.calls[0][0]).sensor).toBe('board');
  expect(stderr).toHaveBeenCalledWith(expect.stringContaining('sensor board: github calls: 2'));
  stderr.mockRestore();
});

it('propagates process deadlines and malformed results without raw child diagnostics', async () => {
  for (const error of [Object.assign(new Error('deadline'), { killed: true }), null]) {
    vi.mocked(execFile).mockImplementation((...args: unknown[]) => {
      (args[3] as (error: Error | null, stdout: string, stderr: string) => void)(error, 'bad', '');
      return { stdin: { end: vi.fn() } } as never;
    });
    await expect(sensorProcess(configuration(), 'example', 'board')).rejects.toThrow();
  }
});

it('passes the operational deadline and the acquired roster input to the owning process', async () => {
  const end = vi.fn();
  vi.mocked(execFile).mockImplementation((...args: unknown[]) => {
    const callback = args[3] as (error: Error | null, stdout: string, stderr: string) => void;
    callback(null, '{"data":{}}', '');
    return { stdin: { end } } as never;
  });
  const config = configuration();
  config.sensors = { 'thread-observation': { enabled: true, audience: [], waitingMinutes: 20, thresholds: [], timeoutMs: 400 } };
  const workerBoard = { tasks: [] };
  await sensorProcess(config, 'example', 'thread-observation', true, workerBoard);
  expect(vi.mocked(execFile).mock.lastCall?.[2]).toMatchObject({ timeout: 400 });
  expect(JSON.parse(end.mock.calls[0][0])).toMatchObject({ rawShared: true, workerBoard });
});

it('carries a worker acquisition failure back as structured evidence', async () => {
  const observation = { status: 'unavailable', reason: 'Sensor source execution failed' };
  vi.mocked(execFile).mockImplementation((...args: unknown[]) => {
    const callback = args[3] as (error: Error | null, stdout: string, stderr: string) => void;
    callback(null, JSON.stringify({ failure: observation }), '');
    return { stdin: { end: vi.fn() } } as never;
  });
  vi.mocked(execFile).mockClear();
  const report = await sense(configuration(), 'example', 'board', undefined, { shared: true });
  expect(report.sensors).toMatchObject([{ id: 'board', ...observation, data: null, actNow: null, thresholds: [] }]);
  expect(execFile).toHaveBeenCalledOnce();
});

it('preserves worker refusals and exceptional evaluation failures as errors', async () => {
  for (const [error, expected] of [['refused', VerbRefusal], ['evaluation', Error]] as const) {
    vi.mocked(execFile).mockImplementation((...args: unknown[]) => {
      const callback = args[3] as (error: Error | null, stdout: string, stderr: string) => void;
      callback(null, JSON.stringify({ error }), 'private worker trace');
      return { stdin: { end: vi.fn() } } as never;
    });
    await expect(sensorProcess(configuration(), 'example', 'board')).rejects.toThrow(expected);
  }
});
