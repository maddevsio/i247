import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
    config.projects.example.scheduling = { command: [process.execPath, cli, 'prefix'], threads: { coordinator: 'coordinator' }, schedules: {}, senderTag: '[test]' };
    const report = await sense(config, 'example', 'coordinator-turn-rate');
    expect(report.sensors[0].data).toMatchObject({ turnsPerHour: 6, source: 'coordinator', window: 'lifetime', runCount: 12 });
    expect(renderSense(report)).toBe('coordinator-turn-rate: 6 turns/h (lifetime) · act-now=no\n');
    delete config.projects.example.scheduling.threads.coordinator;
    expect((await sense(config, 'example', 'coordinator-turn-rate')).sensors[0].data).toMatchObject({ turnsPerHour: null, source: null, reason: expect.stringContaining('scheduling.command') });
    config.projects.example.scheduling.threads.coordinator = 'coordinator';
    config.projects.example.scheduling.command = [join(directory, 'missing-t3')];
    expect((await sense(config, 'example', 'coordinator-turn-rate')).sensors[0].data).toMatchObject({ turnsPerHour: null, source: 'coordinator', reason: expect.stringContaining('unavailable') });
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
