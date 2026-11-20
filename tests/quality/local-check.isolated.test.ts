import { localCheck, waitForLocalLoad } from '../../src/quality/local-check.js';
import { hostLoadSensor } from '../../src/sensors/host-load.js';
import { loadConfig } from '../../src/config/config-file.js';
import { discoverConfig } from '../../src/config/config-discovery.js';
import type { FactoryConfig } from '../../src/config/config.js';
import { afterEach, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';

vi.mock('node:child_process');
vi.mock('node:timers/promises', () => ({ setTimeout: vi.fn(async () => undefined) }));
vi.mock('../../src/config/config-file.js');
vi.mock('../../src/config/config-discovery.js');
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); vi.resetAllMocks(); });

it('waits at 30 second intervals, announces once, and admits at equality', async () => {
  let clock = 0;
  const load = vi.fn().mockReturnValueOnce(18).mockReturnValueOnce(16).mockReturnValue(15);
  const sleep = vi.fn(async (ms: number) => { clock += ms; });
  const log = vi.fn();
  await waitForLocalLoad({}, { threshold: () => 15, load, now: () => clock, sleep, log });
  expect(sleep.mock.calls).toEqual([[30000], [30000]]);
  expect(log.mock.calls).toEqual([['waiting for host load 18/15']]);
});

it('bounds a persistent high load to ten minutes', async () => {
  let clock = 0;
  const sleep = vi.fn(async (ms: number) => { clock += ms; });
  await expect(waitForLocalLoad({}, { threshold: () => 15, load: () => 16, now: () => clock,
    sleep, log: vi.fn() })).rejects.toThrow('after 10 minutes');
  expect(sleep).toHaveBeenCalledTimes(20);
});

function policy(thresholds = [{ path: 'load5', above: 15 }], enabled = true) {
  vi.mocked(loadConfig).mockReturnValue({  ...{ sensors: { 'host-load': { enabled, thresholds } } } , id: "i247"} as unknown as FactoryConfig);
  vi.mocked(discoverConfig).mockReturnValue('/repo/i247.yaml');
}

it('reads effective configured thresholds and skips unavailable load', async () => {
  policy([{ path: 'cpuPercent', above: 1 }, { path: 'cpus', above: 2 }, { path: 'load5', above: 15 }, { path: 'load5', above: 20 }]);
  vi.spyOn(hostLoadSensor, 'read').mockReturnValueOnce({ load5: 16, cpus: 8, cpuPercent: null, cpuIntervalMs: null }).mockReturnValue({ load5: 15, cpus: 8, cpuPercent: null, cpuIntervalMs: null });
  const log = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const waiting = waitForLocalLoad({ CONFIG: '/explicit/config.yaml' });
  await waiting;
  expect(loadConfig).toHaveBeenCalledWith('/explicit/config.yaml');
  expect(log).toHaveBeenCalledWith('waiting for host load 16/15\n');
  for (const load5 of [null, NaN]) {
    vi.mocked(hostLoadSensor.read).mockReturnValue({ load5, cpus: 8, cpuPercent: null, cpuIntervalMs: null });
    await waitForLocalLoad({});
  }
  vi.mocked(hostLoadSensor.read).mockImplementation(() => { throw new Error('unreadable'); });
  await waitForLocalLoad({});
});

it('skips CI, absent configuration, disabled/missing sensors and missing load5 policy', async () => {
  await waitForLocalLoad({ CI: 'true' });
  expect(loadConfig).not.toHaveBeenCalled();
  vi.mocked(discoverConfig).mockReturnValue(undefined);
  await waitForLocalLoad({});
  policy([], false);
  await waitForLocalLoad({});
  policy([]);
  await waitForLocalLoad({});
  vi.mocked(loadConfig).mockReturnValue({  ...{} , id: "i247"} as unknown as FactoryConfig);
  await waitForLocalLoad({});
});

it('uses the process environment for ordinary entry calls', async () => {
  vi.stubEnv('CI', 'true');
  try {
    await waitForLocalLoad();
    expect(await localCheck([])).toBe(0);
  } finally { vi.unstubAllEnvs(); }
});

it('gates both full test routes before build while targeted file runs bypass admission', async () => {
  policy();
  vi.spyOn(hostLoadSensor, 'read').mockReturnValue({ load5: null, cpus: 8, cpuPercent: null, cpuIntervalMs: null });
  vi.mocked(spawnSync).mockReturnValue({ status: 0 } as ReturnType<typeof spawnSync>);
  for (const mode of ['test', 'conformance']) {
    expect(await localCheck([mode], {})).toBe(0);
    expect(loadConfig).toHaveBeenCalled();
    vi.mocked(loadConfig).mockClear();
    expect(await localCheck([mode, '--maxWorkers', '2', 'tests/quality/local-check.isolated.test.ts'], {})).toBe(0);
    expect(loadConfig).not.toHaveBeenCalled();
  }
  expect(spawnSync).toHaveBeenCalledWith('npm', ['run', 'build'], { env: {}, stdio: 'inherit' });
  expect(await localCheck([], { CI: 'true' })).toBe(0);
});

it('propagates build and test failures and never tests a failed build', async () => {
  for (const status of [2, null]) {
    vi.mocked(spawnSync).mockReturnValue({ status } as ReturnType<typeof spawnSync>);
    expect(await localCheck(['test'], { CI: 'true' })).toBe(status ?? 1);
    expect(spawnSync).toHaveBeenCalledTimes(1);
    vi.mocked(spawnSync).mockClear();
  }
  vi.mocked(spawnSync).mockReturnValueOnce({ status: 0 } as ReturnType<typeof spawnSync>)
    .mockReturnValueOnce({ status: 3 } as ReturnType<typeof spawnSync>);
  expect(await localCheck(['conformance'], { CI: 'true' })).toBe(3);
});
