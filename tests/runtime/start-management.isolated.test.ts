import { assertManagementRunning } from '../../src/runtime/management-state.js';
import { loadConfig } from '../../src/config/config-file.js';
import { admitCliWriter } from '../../src/cli/cli-admission.js';
import '../fixtures/onboarding/startup-mocks.js';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stringify } from 'yaml';
import { afterEach, expect, it, vi } from 'vitest';
import { cliInput } from '../../src/cli/cli-input.js';
import { inspectStartup } from '../../src/onboarding/start.js';
import { probe } from '../../src/onboarding/process.js';
import { startManagement, stopInstallation } from '../../src/runtime/start-management.js';
import { startupProbe, withStartupFixture } from '../fixtures/onboarding/startup.js';

vi.mock('node:child_process', async original => ({
  ...await original<typeof import('node:child_process')>(), execFileSync: vi.fn(),
}));

const ref = 'i247-management';
const params = { project: 't3-project', supervisorWaitMs: 120000, coordinatorWaitMs: 60000 };
const t3 = { environmentId: 't3-environment', management: { ref, params } };
const receipt = { runId: 'run-1', workflow: ref, status: 'running' };

afterEach(() => vi.resetAllMocks());

it('leaves diagnostics read-only and uses the same installation key on repeated explicit starts', async () => {
  vi.mocked(probe).mockImplementation(startupProbe('main'));
  await withStartupFixture(async fixture => {
    writeFileSync(fixture.path, stringify({ ...fixture.config, t3 }));
    const output: string[] = [];
    const context = cliInput(['start', '--config', fixture.path, '--format', 'json'], value => output.push(value));
    expect((await inspectStartup(fixture.path)).next).toContain('i247 start');
    expect(execFileSync).not.toHaveBeenCalled();
    const config = loadConfig(fixture.path);
    expect(() => assertManagementRunning(config, fixture.path)).not.toThrow();

    vi.mocked(execFileSync).mockReturnValue(JSON.stringify({ run: receipt }));
    await startManagement(context);
    expect(() => assertManagementRunning(config, fixture.path)).not.toThrow();
    await startManagement(context);

    const calls = vi.mocked(execFileSync).mock.calls;
    expect(calls).toHaveLength(2);
    expect(calls[0]).toEqual(calls[1]);
    expect(calls[0][1]).toEqual([
      'workflow', 'start', '--key', expect.stringMatching(/^i247-management-[a-f0-9]{64}$/), '--json',
      '--input', JSON.stringify({ configPath: fixture.path, taskAdmission: new URL('../../src/runtime/workflow-task-admission.js', import.meta.url).href, implementation: new URL('../../src/runtime/workflow-implementation.js', import.meta.url).href, ci: new URL('../../src/runtime/workflow-ci.js', import.meta.url).href, ...params }), ref,
    ]);
    expect(output.map(value => JSON.parse(value) as unknown)).toEqual([receipt, receipt]);
    await startManagement(cliInput(['start', '--config', fixture.path], value => output.push(value)));
    expect(output.at(-1)).toContain('run: run-1');
  });
});

it('rejects unconfigured starts and mismatched T3 receipts', async () => {
  await withStartupFixture(async fixture => {
    const context = cliInput(['start', '--config', fixture.path], () => {});
    await expect(startManagement(context)).rejects.toThrow('Configure t3.management');
    expect(execFileSync).not.toHaveBeenCalled();

    writeFileSync(fixture.path, stringify({ ...fixture.config, t3 }));
    vi.mocked(execFileSync).mockReturnValue(JSON.stringify({ run: { ...receipt, workflow: 'different' } }));
    await expect(startManagement(context)).rejects.toThrow('receipt for another workflow');
  });
});

it('persists STOP and refuses a later start before calling T3', async () => {
  await withStartupFixture(async fixture => {
    writeFileSync(fixture.path, stringify({ ...fixture.config, t3 }));
    const output: string[] = [];
    await stopInstallation(cliInput(['stop', '--config', fixture.path], value => output.push(value)));
    expect(output.join('')).toContain('STOP is active');
    for (const command of ['task-assign', 'ci-dispatch', 'deliver']) {
      const writer = cliInput([command, '--config', fixture.path], () => {});
      writer.values.project = fixture.config.id;
      expect(() => admitCliWriter(writer)).toThrow('STOP is active');
    }
    await expect(startManagement(cliInput(['start', '--config', fixture.path], () => {}))).rejects.toThrow('STOP is active');
    expect(execFileSync).not.toHaveBeenCalled();
  });
});

it('isolates STOP and run receipts to the selected installation', async () => {
  await withStartupFixture(async fixture => {
    const other = join(fixture.root, 'other.yaml');
    const content = stringify({ ...fixture.config, t3 });
    writeFileSync(fixture.path, content);
    writeFileSync(other, content);
    const output = () => {};
    await stopInstallation(cliInput(['stop', '--config', fixture.path, '--format', 'json'], output));
    const context = cliInput(['start', '--config', other], output);
    await expect(startManagement(context)).rejects.toThrow('another workflow installation');
    expect(execFileSync).not.toHaveBeenCalled();
  });
});
