import { assertManagementRunning, managementKey, recordWorkflowAssignment } from '../../src/runtime/management-state.js';
import { loadConfig } from '../../src/config/file.js';
import { admitCliWriter } from '../../src/cli/admission.js';
import '../fixtures/onboarding/startup-mocks.js';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { stringify } from 'yaml';
import { afterEach, expect, it, vi } from 'vitest';
import { cliInput } from '../../src/cli/input.js';
import { inspectStartup, runStart } from '../../src/onboarding/start.js';
import { probe } from '../../src/onboarding/process.js';
import { startManagement, stopInstallation } from '../../src/runtime/start-management.js';
import { startupProbe, withStartupFixture } from '../fixtures/onboarding/startup.js';
import { schedulingSchema } from '../../src/config/schedule-config.js';
import * as discovery from '../../src/config/discovery.js';
import { writeT3WorkflowJournal } from '../fixtures/workflow-implementation/journal.js';

vi.mock('node:child_process', async original => ({
  ...await original<typeof import('node:child_process')>(), execFileSync: vi.fn(),
}));

const ref = 'i247-management';
const params = { project: 't3-project' };
const t3 = { environmentId: 't3-environment', management: { ref, params } };
const receipt = { runId: 'run-1', workflow: ref, status: 'running' };

afterEach(() => vi.resetAllMocks());

it('points an installation without a discovered config to hello', async () => {
  const discover = vi.spyOn(discovery, 'discoverConfig').mockReturnValue(undefined);
  try {
    await expect(startManagement({ ...cliInput(['start'], () => {}), values: {} })).rejects.toThrow('Run i247 hello');
    expect(execFileSync).not.toHaveBeenCalled();
  } finally { discover.mockRestore(); }
});

it.each(['issue', 'pr', 'sha'] as const)('refuses a stray %s selector on the default start', async flag => {
  await expect(startManagement({ ...cliInput(['start'], () => {}), values: { [flag]: 'unexpected' } }))
    .rejects.toThrow('require --mode retry-acceptance');
});

it('leaves diagnostics read-only and uses the same installation key on repeated explicit starts', async () => {
  vi.mocked(probe).mockImplementation(startupProbe('main'));
  await withStartupFixture(async fixture => {
    const topology = { entrypoint: fixture.config.topology.entrypoint };
    fixture.config.roles.dispatcher.permissions.push('delivery.execute');
    const stage = { owner: { roles: ['dispatcher'] }, entry: ['Ready'], output: 'Verified', criteria: [] };
    const workflow = { initial: 'deliver', stages: {
      deliver: { ...stage, transitions: [{ to: 'done', when: 'Delivered' }] },
      done: { ...stage, terminal: true },
    } };
    writeFileSync(fixture.path, stringify({ ...fixture.config, topology, t3, workflow }));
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
      '--input', JSON.stringify({
        ...params, configPath: fixture.path,
        runtimeRoot: new URL('../../src/runtime/', import.meta.url).href,
        launcherPath: fileURLToPath(new URL('../../bin/i247.mjs', import.meta.url)),
      }), ref,
    ]);
    expect(output.map(value => JSON.parse(value) as unknown)).toEqual([receipt, receipt]);
    await startManagement(cliInput(['start', '--config', fixture.path], value => output.push(value)));
    expect(output.at(-1)).toContain('run: run-1');
    expect(output.at(-1)).not.toContain('workflow resume');
    vi.mocked(execFileSync).mockReturnValueOnce(JSON.stringify({ run: { ...receipt, status: 'paused' } }));
    await startManagement(cliInput(['start', '--config', fixture.path], value => output.push(value)));
    expect(output.at(-1)).toContain('t3 workflow resume "run-1"');
    vi.mocked(execFileSync).mockReturnValueOnce(JSON.stringify({ run: { ...receipt, runId: 'unexpected' } }));
    await expect(startManagement(context)).rejects.toThrow('different run for the confirmed management key');
    await expect(startManagement(context)).resolves.toBeUndefined();
    expect(output.at(-1)).toContain('run-1');
  });
});

it('discovers the tracked root config and starts one continuous queue without issue selection', async () => {
  vi.mocked(probe).mockImplementation(startupProbe('main'));
  await withStartupFixture(async fixture => {
    mkdirSync(join(fixture.root, 'docs'));
    expect(spawnSync('git', ['init', '--quiet', fixture.root]).status).toBe(0);
    for (const file of ['i247.yaml', '.gitignore', 'README.md', 'docs/architecture.md', 'docs/interfaces.md',
      'docs/worker-protocol.md', 'docs/task-verbs.md']) {
      copyFileSync(new URL(`../../${file}`, import.meta.url), join(fixture.root, file));
    }
    const cwd = vi.spyOn(process, 'cwd').mockReturnValue(fixture.root);
    vi.stubEnv('I247_T3_ENVIRONMENT_ID', 't3-environment');
    vi.stubEnv('I247_T3_PROJECT', 't3-project');
    try {
      const output: string[] = [];
      const capture = (value: string) => output.push(value);
      await runStart(cliInput(['diagnostics', '--format', 'json'], capture));
      expect(JSON.parse(output[0]), output[0]).toMatchObject({ step: 'workflow-ready' });
      expect(execFileSync).not.toHaveBeenCalled();

      const launches = new Map<string, string[]>();
      vi.mocked(execFileSync).mockImplementation((_command, rawArgs) => {
        if (_command === 'gh') return JSON.stringify({ name: 'in-progress' });
        const args = [...rawArgs!];
        launches.set(args[args.indexOf('--key') + 1], args);
        return JSON.stringify({ run: receipt });
      });
      await startManagement(cliInput(['start', '--format', 'json'], capture));
      await startManagement(cliInput(['start', '--format', 'json'], capture));
      expect(launches.size).toBe(1);
      const [args] = launches.values();
      const payload: unknown = JSON.parse(args[args.indexOf('--input') + 1]);
      expect(payload).toMatchObject({ project: params.project, configPath: fixture.path });
      expect(payload).not.toHaveProperty('issue');
      expect(output.slice(1).map(value => JSON.parse(value) as unknown)).toEqual([receipt, receipt]);
      const { managementQueueCapacity, managementRoute } = await import('../../src/task/workflow-task-admission.js');
      await expect(managementRoute(fixture.path)).resolves.toMatchObject({
        run: receipt.runId, intervals: null, declarative: { delivery: { stage: 'delivery' } },
      });
      expect(managementQueueCapacity(fixture.path)).toBeGreaterThan(0);
    } finally {
      cwd.mockRestore();
      vi.unstubAllEnvs();
    }
  });
});

it('rejects unconfigured starts and mismatched T3 receipts', async () => {
  vi.mocked(probe).mockImplementation(startupProbe('main'));
  await withStartupFixture(async fixture => {
    const context = cliInput(['start', '--config', fixture.path], () => {});
    await expect(startManagement(context)).rejects.toThrow('Configure t3.management');
    const selector = 'I247_TEST_UNSET_SELECTOR';
    writeFileSync(fixture.path, stringify({ ...fixture.config, t3: { ...t3, environmentId: { env: selector } } }));
    vi.stubEnv(selector, undefined);
    try {
      const diagnostics = await inspectStartup(fixture.path);
      expect(diagnostics.step).toBe('workflow-config');
      expect(diagnostics.checked).toContain(selector);
      expect(vi.mocked(probe).mock.calls.some(([, args]) => args[0] === 'workflow')).toBe(false);
    } finally { vi.unstubAllEnvs(); }
    const scheduling = schedulingSchema.parse({ command: ['t3'], threads: {}, schedules: {} });
    writeFileSync(fixture.path, stringify({ ...fixture.config, t3, scheduling }));
    await expect(inspectStartup(fixture.path)).resolves.toMatchObject({ step: 'workflow-config' });
    await expect(startManagement(context)).rejects.toThrow('Remove scheduler');
    expect(execFileSync).not.toHaveBeenCalled();

    writeFileSync(fixture.path, stringify({ ...fixture.config, t3 }));
    vi.mocked(execFileSync).mockReturnValue(JSON.stringify({ run: { ...receipt, workflow: 'different' } }));
    await expect(startManagement(context)).rejects.toThrow('receipt for another workflow');
  });
});

it('keeps STOP until a normal start confirms an active launch', async () => {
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
    const start = cliInput(['start', '--config', fixture.path], value => output.push(value));
    vi.mocked(execFileSync).mockReturnValueOnce(JSON.stringify({ run: { ...receipt, status: 'paused' } }));
    await expect(startManagement(start)).rejects.toThrow('STOP remains active');
    expect(() => assertManagementRunning(loadConfig(fixture.path), fixture.path)).toThrow('STOP is active');
    vi.mocked(execFileSync).mockReturnValue(JSON.stringify({ run: receipt }));
    await expect(startManagement(start)).resolves.toBeUndefined();
    expect(() => assertManagementRunning(loadConfig(fixture.path), fixture.path)).not.toThrow();
    expect(output.at(-1)).toContain(receipt.runId);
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

it('requires quiescence and reuses the replacement launch key on retry', async () => {
  await withStartupFixture(async fixture => {
    const output = vi.fn<(value: string) => void>();
    const ctx = cliInput(['start', '--config', fixture.path, '--format', 'json'], output);
    const home = join(fixture.root, 't3');
    vi.stubEnv('T3CODE_HOME', home);
    writeFileSync(fixture.path, stringify({ ...fixture.config, t3 }));
    const journal = (status: string, runId = receipt.runId) => writeT3WorkflowJournal(home, [{
      run: { ...receipt, runId, parentRunId: null, status }, steps: [],
    }], runId);
    vi.mocked(execFileSync).mockReturnValue(JSON.stringify({ run: receipt }));
    try {
      await startManagement(ctx);
      await stopInstallation(ctx);
      journal('waiting');
      await expect(startManagement(ctx)).rejects.toThrow('must reach a terminal state');
      expect(execFileSync).toHaveBeenCalledOnce();
      journal('completed');
      const replacement = { ...receipt, runId: 'run-2' };
      vi.mocked(execFileSync).mockReturnValue(JSON.stringify({ run: replacement }));
      await startManagement(ctx);
      await startManagement(ctx);
      const [, generation, retry] = vi.mocked(execFileSync).mock.calls.map(([, args]) => {
        const flags = args as string[];
        return flags[flags.indexOf('--key') + 1];
      });
      expect(generation).toMatch(/-after-run-1$/);
      expect(retry).toBe(generation);
      expect(JSON.parse(output.mock.lastCall![0])).toEqual(replacement);
      const config = loadConfig(fixture.path);
      await recordWorkflowAssignment(config, managementKey(fixture.path), 878, () => 'approved');
      await stopInstallation(ctx);
      journal('stopped', replacement.runId);
      await expect(startManagement(ctx)).rejects.toThrow('Issue #878 has an unfinished checkpoint in management workflow run-2.');
      expect(() => assertManagementRunning(config, fixture.path)).toThrow('STOP is active');
      expect(execFileSync).toHaveBeenCalledTimes(3);
    } finally { vi.unstubAllEnvs(); }
  });
});

it.each([
  [undefined, 'workflow-unavailable'],
  ['not JSON', 'workflow-unavailable'],
  ['{}', 'workflow-unavailable'],
])('reports T3 workflow readiness for %s without starting a run', async (response, expected) => {
  const normalProbe = startupProbe('main');
  vi.mocked(probe).mockImplementation((command, args) => args[0] === 'workflow' ? response : normalProbe(command, args));
  await withStartupFixture(async fixture => {
    writeFileSync(fixture.path, stringify({ ...fixture.config, t3 }));
    const result = await inspectStartup(fixture.path);
    expect(result.step).toBe(expected);
    expect(result.next).toContain('i247 diagnostics');
    expect(probe).toHaveBeenCalledWith(expect.any(String), ['workflow', 'list', '--status', 'running', '--json'], undefined, expect.any(Function));
    expect(execFileSync).not.toHaveBeenCalled();
  });
});

it('reports the disabled-workflows diagnostic from T3 stderr', async () => {
  const normalProbe = startupProbe('main');
  vi.mocked(probe).mockImplementation((command, args, _cwd, diagnostic) => {
    if (args[0] !== 'workflow') return normalProbe(command, args);
    diagnostic?.('Workflows are off on this server.');
    return undefined;
  });
  await withStartupFixture(async fixture => {
    writeFileSync(fixture.path, stringify({ ...fixture.config, t3 }));
    await expect(inspectStartup(fixture.path)).resolves.toMatchObject({ step: 'workflow-disabled' });
    expect(execFileSync).not.toHaveBeenCalled();
  });
});

it('lets a second SQLite connection take the write lock inside the T3 start call', async () => {
  await withStartupFixture(async fixture => {
    writeFileSync(fixture.path, stringify({ ...fixture.config, t3 }));
    const { DatabaseSync } = await import('node:sqlite');
    const { workflowDatabasePath } = await import('../../src/config/state/workflow-migrations.js');
    const config = loadConfig(fixture.path);
    vi.mocked(execFileSync).mockImplementation(() => {
      const db = new DatabaseSync(workflowDatabasePath(config));
      try {
        db.exec('PRAGMA busy_timeout=0; BEGIN IMMEDIATE; ROLLBACK;');
      } finally { db.close(); }
      return JSON.stringify({ run: receipt });
    });
    await startManagement(cliInput(['start', '--config', fixture.path], () => {}));
    expect(execFileSync).toHaveBeenCalledOnce();
  });
});

it('keeps repeated starts idempotent within each independently configured state directory', async () => {
  await withStartupFixture(async first => withStartupFixture(async second => {
    const emitted: string[] = [];
    const runs = new Map<string, string>();
    vi.mocked(execFileSync).mockImplementation((_command, args) => {
      const key = (args as string[])[3];
      const runId = runs.get(key) ?? `run-${runs.size + 1}`;
      runs.set(key, runId);
      return JSON.stringify({ run: { ...receipt, runId } });
    });
    for (const { config, path } of [first, second]) {
      writeFileSync(path, stringify({ ...config, t3 }));
      const start = cliInput(['start', '--config', path, '--format', 'json'], value => emitted.push(value));
      await startManagement(start);
      await startManagement(start);
    }
    expect(runs.size).toBe(2);
    expect(emitted.map(value => JSON.parse(value) as unknown)).toEqual(
      ['run-1', 'run-1', 'run-2', 'run-2'].map(runId => ({ ...receipt, runId })),
    );
  }));
});
