import { readJsonMapping } from '../fixtures/input/json-mapping.js';
import os from 'node:os';
import { readFileSync, writeFileSync } from 'node:fs';
import fs from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { hostCpu } from '../../src/sensors/host-cpu.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

let directory: ReturnType<typeof temporaryDirectory>;
const cpu = (user = 100, idle = 100, model = 'fixture'): os.CpuInfo => ({ model, speed: 1, times: { user, idle, nice: 0, sys: 0, irq: 0 } });
const unknown = { cpuPercent: null, cpuIntervalMs: null };
beforeEach(() => {
  directory = temporaryDirectory('host-cpu-');
  vi.stubEnv('XDG_CACHE_HOME', directory.path);
  vi.spyOn(os, 'hostname').mockReturnValue('fixture');
  vi.spyOn(os, 'uptime').mockReturnValue(10);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); directory.remove(); });

it.each(['linux', 'darwin', 'win32'] as const)('measures busy counter deltas over the observed interval on %s', platform => {
  vi.spyOn(os, 'platform').mockReturnValue(platform);
  expect(hostCpu([cpu(), cpu()])).toEqual(unknown);
  vi.mocked(os.uptime).mockReturnValue(12);
  expect(hostCpu([cpu(130, 170), cpu(130, 170)])).toEqual({ cpuPercent: 30, cpuIntervalMs: 2000 });
  vi.mocked(os.uptime).mockReturnValue(13);
  expect(hostCpu([cpu(130, 270), cpu(130, 270)])).toEqual({ cpuPercent: 0, cpuIntervalMs: 1000 });
});

it.each([
  ['same time', 10, [cpu(110)]], ['clock reset', 1, [cpu(110)]],
  ['counter reset', 11, [cpu(0)]], ['no ticks', 11, [cpu()]],
  ['CPU count changed', 11, [cpu(110), cpu()]], ['CPU model changed', 11, [cpu(110, 110, 'other')]],
] as const)('keeps %s unknown', (_name, time, cpus) => {
  hostCpu([cpu()]);
  vi.mocked(os.uptime).mockReturnValue(time);
  expect(hostCpu([...cpus])).toEqual(unknown);
});

it.each(['host', 'platform'])('rejects a changed %s identity', field => {
  hostCpu([cpu()]);
  const path = join(directory.path, 'i247', 'host-cpu.json');
  const previous = readJsonMapping(readFileSync(path, 'utf8'));
  previous[field] = 'other';
  writeFileSync(path, JSON.stringify(previous));
  vi.mocked(os.uptime).mockReturnValue(11);
  expect(hostCpu([cpu(110)])).toEqual(unknown);
});

it('keeps missing counters and inaccessible or corrupt history unknown', () => {
  expect(hostCpu([])).toEqual(unknown);
  expect(hostCpu([cpu(NaN)])).toEqual(unknown);
  hostCpu([cpu()]);
  writeFileSync(join(directory.path, 'i247', 'host-cpu.json'), 'broken');
  vi.mocked(os.uptime).mockReturnValue(11);
  expect(hostCpu([cpu(110)])).toEqual(unknown);
  vi.spyOn(fs, 'renameSync').mockImplementation(() => { throw new Error('read-only'); });
  expect(hostCpu([cpu(120)])).toEqual(unknown);
  expect(fs.renameSync).toHaveBeenCalledOnce();
});

it.each(['', 'relative'])('uses the account home cache when XDG_CACHE_HOME=%s', cache => {
  vi.stubEnv('XDG_CACHE_HOME', cache);
  vi.spyOn(os, 'homedir').mockReturnValue(directory.path);
  expect(hostCpu([cpu()])).toEqual(unknown);
  expect(readFileSync(join(directory.path, '.cache', 'i247', 'host-cpu.json'), 'utf8')).toContain('fixture');
});

it('removes only its incomplete snapshot across three failed processes', async () => {
  const { execFileSync } = await import('node:child_process');
  const cache = join(directory.path, 'i247');
  fs.mkdirSync(cache);
  const preserved = { 'host-cpu.json': 'previous sample', 'host-cpu.json.other.tmp': 'other writer', 'owner-cache': 'owner data' };
  for (const [name, value] of Object.entries(preserved)) writeFileSync(join(cache, name), value);
  const module = new URL('../../src/sensors/host-cpu.ts', import.meta.url).href;
  const script = `import fs from 'node:fs'; import os from 'node:os'; import { hostCpu } from ${JSON.stringify(module)};
    os.hostname = () => 'fixture'; os.platform = () => 'darwin'; os.uptime = () => 10;
    fs.renameSync = () => { throw new Error('ENOSPC'); };
    console.log(JSON.stringify(hostCpu([{model:'fixture',speed:1,times:{user:100,nice:0,sys:0,idle:100,irq:0}}])));`;
  const entries: string[][] = [];
  for (let invocation = 0; invocation < 3; invocation++) {
    const result = execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], { env: process.env, encoding: 'utf8' });
    expect(JSON.parse(result)).toEqual(unknown);
    entries.push(fs.readdirSync(cache).sort());
  }
  expect(entries).toEqual(Array(3).fill(Object.keys(preserved).sort()));
  for (const [name, value] of Object.entries(preserved)) expect(readFileSync(join(cache, name), 'utf8')).toBe(value);
});

it('removes a partially written owned artifact and closes its descriptor', () => {
  hostCpu([cpu()]);
  const cache = join(directory.path, 'i247');
  const previous = readFileSync(join(cache, 'host-cpu.json'), 'utf8');
  const close = vi.spyOn(fs, 'closeSync');
  vi.spyOn(fs, 'writeFileSync').mockImplementation(file => {
    fs.writeSync(file as number, 'partial');
    throw new Error('ENOSPC');
  });
  expect(hostCpu([cpu(120)])).toEqual(unknown);
  expect(close).toHaveBeenCalledOnce();
  expect(fs.readdirSync(cache)).toEqual(['host-cpu.json']);
  expect(readFileSync(join(cache, 'host-cpu.json'), 'utf8')).toBe(previous);
});

it('does not modify or delete a pre-existing temporary path it cannot own', () => {
  const cache = join(directory.path, 'i247');
  fs.mkdirSync(cache);
  const path = join(cache, `host-cpu.json.${process.pid}.tmp`);
  writeFileSync(path, 'pre-existing artifact');
  const unlink = vi.spyOn(fs, 'unlinkSync');
  expect(hostCpu([cpu()])).toEqual(unknown);
  expect(readFileSync(path, 'utf8')).toBe('pre-existing artifact');
  expect(unlink).not.toHaveBeenCalled();
});
