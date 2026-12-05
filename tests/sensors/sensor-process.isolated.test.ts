import { renderSensorDiagnostics, sensorDiagnostic } from '../../src/sensors/sensor-diagnostics.js';
import { expect, it, vi } from 'vitest';
import { execFile, spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { VerbRefusal } from '../../src/model/verb-refusal.js';
import { sensorProcess } from '../../src/sensors/sensor-process.js';
import { sense } from '../../src/sensors/sense.js';
import { configuration } from '../fixtures/config-fixture.js';
vi.mock('node:child_process', () => ({ execFile: vi.fn(), spawn: vi.fn() }));

it('bounds the real process boundary, supplies config over stdin and parses observations', async () => {
  const end = vi.fn<(payload: string) => void>();
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  vi.mocked(execFile).mockImplementation((...args: unknown[]) => {
    expect(args[2]).toMatchObject({ timeout: 10000, maxBuffer: 1048576 });
    const callback = args[3] as (error: Error | null, stdout: string, stderr: string) => void;
    callback(null, '{"data":{"tasks":3}}', 'github calls: 2 (writes 0)\n');
    return { stdin: { end } } as never;
  });
  expect(await sensorProcess(configuration(), 'example', 'board')).toEqual({ tasks: 3 });
  expect(JSON.parse(end.mock.calls[0][0]) as unknown).toHaveProperty('sensor', 'board');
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

function controlledWorker(pid?: number) {
  return Object.assign(new EventEmitter(), {
    pid, stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough(),
  });
}

it('passes the acquired roster input to the bounded worker group', async () => {
  const worker = controlledWorker();
  const end = vi.spyOn(worker.stdin, 'end');
  vi.mocked(spawn).mockImplementationOnce(() => {
    queueMicrotask(() => {
      worker.stdout.write('{"data":{}}');
      worker.emit('close', 0);
    });
    return worker as never;
  });
  const config = configuration();
  config.sensors = { 'thread-observation': { enabled: true, audience: [], waitingMinutes: 20, thresholds: [], timeoutMs: 400 } };
  const workerBoard = { tasks: [] };
  const clock = vi.spyOn(Date, 'now').mockReturnValue(1000);
  try {
    await sensorProcess(config, 'example', 'thread-observation', true, workerBoard);
    expect(vi.mocked(spawn).mock.lastCall?.[2]).toMatchObject({ detached: true, stdio: 'pipe' });
    expect(JSON.parse(String(end.mock.calls[0][0]))).toMatchObject({ rawShared: true, workerBoard, queueDeadline: 1300 });
  } finally { clock.mockRestore(); }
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

it.each([[undefined, 'ENOBUFS'], ['ESRCH', 'ENOBUFS'], ['EPERM', 'EPERM']])(
  'preserves the bounded worker failure when the owned group signal reports %s',
  async (signalCode, expected) => {
    const worker = controlledWorker(12345);
    vi.mocked(spawn).mockReturnValueOnce(worker as never);
    const kill = vi.spyOn(process, 'kill').mockImplementation(() => {
      if (signalCode) throw Object.assign(new Error('Controlled process signal result'), { code: signalCode });
      return true;
    });
    try {
      const read = sensorProcess(configuration(), 'example', 'thread-observation');
      worker.stdout.write(Buffer.alloc(1048577, 'x'));
      worker.stderr.write('late output');
      worker.stdin.emit('error', new Error('late pipe shutdown'));
      worker.emit('close', null);
      await expect(read).rejects.toMatchObject({ code: expected });
      expect(kill).toHaveBeenCalledExactlyOnceWith(-12345, 'SIGKILL');
    } finally { kill.mockRestore(); }
  },
);

it('classifies a failed spawn and an unstructured worker exit without exposing diagnostics', async () => {
  const worker = controlledWorker();
  vi.mocked(spawn).mockReturnValueOnce(worker as never);
  const unreadable = sensorProcess(configuration(), 'example', 'thread-observation');
  const pipeError = Object.assign(new Error('Worker stdin closed'), { code: 'EPIPE' });
  worker.stdin.emit('error', pipeError);
  worker.emit('error', new Error('Worker executable unavailable'));
  worker.emit('close', -2);
  await expect(unreadable).rejects.toBe(pipeError);

  const exited = controlledWorker(12345);
  vi.mocked(spawn).mockReturnValueOnce(exited as never);
  const read = sensorProcess(configuration(), 'example', 'thread-observation');
  exited.stderr.write('private worker trace');
  exited.emit('close', 2);
  await expect(read).rejects.toMatchObject({ message: 'Sensor worker failed', status: 2 });
});

it('signals the owned group at the configured deadline and reports timeout after it closes', async () => {
  const worker = controlledWorker(12345);
  const config = configuration();
  config.sensors = { 'thread-observation': { enabled: true, audience: [], waitingMinutes: 20, thresholds: [], timeoutMs: 400 } };
  const kill = vi.spyOn(process, 'kill').mockReturnValue(true);
  vi.mocked(spawn).mockReturnValueOnce(worker as never);
  vi.useFakeTimers();
  try {
    const read = sensorProcess(config, 'example', 'thread-observation');
    vi.advanceTimersByTime(399);
    expect(kill).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(kill).toHaveBeenCalledExactlyOnceWith(-12345, 'SIGKILL');
    worker.emit('close', null);
    await expect(read).rejects.toMatchObject({ code: 'ETIMEDOUT' });
  } finally { kill.mockRestore(); vi.useRealTimers(); }
});

it('reports measurements only from each sensor worker and leaves timed-out cost unknown', async () => {
  const config = configuration();
  const diagnostics = vi.fn<(entry: import('../../src/sensors/sensor-diagnostics.js').SensorDiagnostic) => void>();
  vi.mocked(execFile).mockImplementation((...args: unknown[]) => {
    const callback = args[3] as (error: Error | null, stdout: string, stderr: string) => void;
    return { stdin: { end(payload: string) {
      const { sensor } = JSON.parse(payload) as { sensor: string };
      if (sensor === 'flow') {
        callback(Object.assign(new Error('deadline'), { killed: true }), '', '');
      } else {
        const data = { status: 'partial', reason: 'Missing delivery evidence' };
        const cost = { core: { calls: 2 }, graphql: { calls: 1, points: 'unknown' }, writes: 0 };
        callback(null, JSON.stringify({ data, cost }), '');
      }
    } } } as never;
  });
  const options = { bounded: true, diagnostics } as const;
  await Promise.all(['delivery-waste', 'flow'].map(id => sense(config, 'example', id, undefined, options)));
  expect(diagnostics.mock.calls.map(([entry]) => entry)).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: 'delivery-waste', outcome: 'partial', reason: 'Missing delivery evidence',
      github: { rest: 2, graphql: 1, writes: 0, points: 'unknown' } }),
    expect.objectContaining({ id: 'flow', outcome: 'timeout', actNow: null,
      github: { rest: 'unknown', graphql: 'unknown', writes: 'unknown', points: 'unknown' } }),
  ]));
});

it('terminates a sensor group when its collection was already cancelled', async () => {
  const worker = controlledWorker(12345);
  vi.mocked(spawn).mockReturnValueOnce(worker as never);
  const kill = vi.spyOn(process, 'kill').mockReturnValue(true);
  try {
    const reading = sensorProcess(configuration(), 'example', 'board', undefined, undefined, undefined,
      { signal: AbortSignal.abort() });
    worker.emit('close', 0);
    await expect(reading).rejects.toMatchObject({ code: 'ETIMEDOUT' });
    expect(kill).toHaveBeenCalledWith(-12345, 'SIGKILL');
  } finally { kill.mockRestore(); }
});

it('formats unavailability, unknown delivery costs and omitted timeouts distinctly from healthy results', () => {
  const rows = [
    sensorDiagnostic({ id: 'flow', status: 'unavailable', data: null, actNow: null, reason: 'source unavailable' }, 2),
    sensorDiagnostic({ id: 'delivery-waste', status: 'observed', data: { runsPerDelivery: null }, actNow: false }, 3),
    sensorDiagnostic({ id: 'capacity', status: 'observed', data: {}, actNow: true }, 4),
    sensorDiagnostic({ id: 'board', status: 'observed', data: {}, actNow: false }, 5),
    { ...sensorDiagnostic({ id: 'lead-time', status: 'pending/slow', data: null, actNow: null, reason: 'deadline' }, 6), omitted: true as const },
  ];
  const text = renderSensorDiagnostics(rows);
  expect(rows.map(row => row.outcome)).toEqual(['unknown', 'unknown', 'ok', 'ok', 'timeout']);
  for (const marker of ['act-now=unknown · source unavailable', 'act-now=yes', 'act-now=no', 'omitted from digest']) {
    expect(text).toContain(marker);
  }
});
