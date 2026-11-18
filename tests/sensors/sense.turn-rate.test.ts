import { readTrackedConfig } from '../../src/config/tracked-config.js';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { sense, renderSense } from '../../src/sensors/sense.js';
import { configuration } from '../fixtures/config-fixture.js';

afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

it('uses the scheduling executable and prefix argv without T3 on PATH', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'i247-turn-rate-'));
  try {
    const cli = join(directory, 'fake-t3.cjs');
    writeFileSync(cli, `const expected = ['prefix', 'thread', 'show', 'coordinator', '--json', '--messages', '100'];
if (JSON.stringify(process.argv.slice(2)) !== JSON.stringify(expected)) process.exit(1);
console.log(JSON.stringify({thread:{threadId:'coordinator',runCount:12,createdAt:'2026-11-15T10:00:00Z'},messages:[]}));`);
    vi.stubEnv('PATH', directory);
    vi.useFakeTimers().setSystemTime(new Date('2026-11-15T12:00:00Z'));
    const config = configuration();
    config.workflow = readTrackedConfig('examples/factory.yaml').workflow;
    config.scheduling = { command: [process.execPath, cli, 'prefix'], threads: { coordinator: 'coordinator' }, schedules: {}, alias: '[test]' };
    const report = await sense(config, 'example', 'coordinator-turn-rate');
    expect(report.sensors[0].data).toMatchObject({ turnsPerHour: 6, source: 'coordinator', window: 'lifetime', runCount: 12 });
    expect(renderSense(report)).toBe('coordinator-turn-rate: 6 turns/h (lifetime) · act-now=no\n');
    delete config.scheduling.threads.coordinator;
    expect((await sense(config, 'example', 'coordinator-turn-rate')).sensors[0].data).toMatchObject({ turnsPerHour: null, source: null, reason: expect.stringContaining('scheduling.command') });
    config.scheduling.threads.coordinator = 'coordinator';
    config.scheduling.command = [join(directory, 'missing-t3')];
    expect((await sense(config, 'example', 'coordinator-turn-rate')).sensors[0].data).toMatchObject({ turnsPerHour: null, source: 'coordinator', reason: expect.stringContaining('unavailable') });
  } finally { rmSync(directory, { recursive: true, force: true }); }
});


it('resolves bare t3 from PATH first, then the HOME installation, with unknown fallback', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'i247-home-cli-'));
  try {
    vi.stubEnv('HOME', directory);
    const bin = join(directory, '.t3', 'bin');
    const pathBin = join(directory, 'path-bin');
    mkdirSync(bin, { recursive: true });
    mkdirSync(pathBin);
    const install = (path: string, runCount: number) => writeFileSync(path, `#!${process.execPath}
console.log(JSON.stringify({thread:{threadId:'coordinator',runCount:${runCount},createdAt:'2026-11-15T10:00:00Z'},messages:[]}));`, { mode: 0o755 });
    install(join(bin, 't3'), 12);
    install(join(pathBin, 't3'), 24);
    vi.stubEnv('PATH', pathBin);
    vi.useFakeTimers().setSystemTime(new Date('2026-11-15T12:00:00Z'));
    const config = configuration();
    config.workflow = readTrackedConfig('examples/factory.yaml').workflow;
    config.scheduling = { command: ['t3'], threads: { coordinator: 'coordinator' }, schedules: {}, alias: '[test]' };
    const read = async () => (await sense(config, 'example', 'coordinator-turn-rate')).sensors[0].data;
    expect(await read()).toMatchObject({ turnsPerHour: 12, window: 'lifetime' });
    vi.stubEnv('PATH', directory);
    expect(await read()).toMatchObject({ turnsPerHour: 6, window: 'lifetime' });
    vi.stubEnv('PATH', undefined);
    expect(await read()).toMatchObject({ turnsPerHour: 6, window: 'lifetime' });
    vi.stubEnv('PATH', directory);
    rmSync(join(bin, 't3'));
    expect(await read()).toMatchObject({ turnsPerHour: null, reason: expect.stringContaining('unavailable') });
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
