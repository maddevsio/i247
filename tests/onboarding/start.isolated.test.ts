import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import '../fixtures/onboarding/startup-mocks.js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { probe } from '../../src/onboarding/process.js';
import * as files from 'node:fs';
import * as YAML from 'yaml';
import { inspectStartup, runStart } from '../../src/onboarding/start.js';
import { cliInput } from '../../src/cli/input.js';
import { nativeCatalog, nativeOption } from '../../src/native/catalog.js';
import { startupProbe, startupFixture, withStartupFixture } from '../fixtures/onboarding/startup.js';
beforeEach(() => {
  vi.stubEnv('T3CODE_THREAD_ID', '');
  vi.stubEnv('ORCA_AGENT_SESSION_ID', '');
  vi.stubEnv('ORCA_TERMINAL_HANDLE', '');
});
afterEach(() => { vi.resetAllMocks(); vi.unstubAllEnvs(); });

it('reports unresolved caller evidence without offering a T3 launch', async () => {
  vi.stubEnv('T3CODE_THREAD_ID', 'stale');
  vi.stubEnv('ORCA_AGENT_SESSION_ID', '');
  vi.stubEnv('ORCA_TERMINAL_HANDLE', '');
  const output: string[] = [];
  await runStart(cliInput(['diagnostics'], text => output.push(text), true));
  expect(output.join('')).toContain('T3 did not confirm the advertised available thread');
  expect(output.join('')).not.toContain('host-action');
});

it('checks Orca startup without a T3 prerequisite', async () => {
  ready();
  await withStartupFixture(async fixture => {
    const result = await inspectStartup(fixture.path, { backend: 'orca', sessionId: 'chat', send: true });
    expect(result.step).toBe('ade');
    expect(result.hostAction).toBeUndefined();
    expect(vi.mocked(probe).mock.calls.some(([cmd]) => cmd.endsWith('t3'))).toBe(false);
  });
});
function ready() {
  vi.mocked(probe).mockImplementation(startupProbe('trunk'));
  vi.mocked(nativeCatalog).mockReturnValue({ field: { id: 'priority', options: [] }, types: [] });
}

it.each([
  ['node', 'node', 'v22.12.0'], ['github', 'gh', undefined], ['t3', 't3', undefined], ['launcher', 'i247', undefined],
])('reports the first missing %s prerequisite', async (expected, missing, response) => {
  ready();
  const original = vi.mocked(probe).getMockImplementation()!;
  vi.mocked(probe).mockImplementation((cmd, ...args) => cmd.endsWith(missing) ? response : original(cmd, ...args));
  expect((await inspectStartup()).step).toBe(expected);
});

it('offers init with an optional explicit project and validates config without modifying files', async () => {
  ready();
  expect((await inspectStartup()).next).toBe('i247 init');
  expect((await inspectStartup('/missing/config')).next).toBe("i247 init");
  await withStartupFixture(async fixture => {
    files.writeFileSync(fixture.path, 'invalid: yaml');
    expect((await inspectStartup(fixture.path)).step).toBe('config-check');
  });
});

it('asserts one explicit project identity and requires a readiness contract', async () => {
  ready();
  await withStartupFixture(async fixture => {
    const config = fixture.config;
    files.writeFileSync(fixture.path, YAML.stringify(config));
    expect((await inspectStartup(fixture.path)).step).toBe('standalone-launch');
    delete config.githubReadiness;
    const yamlWithoutReadiness = YAML.stringify(config);
    files.writeFileSync(fixture.path, yamlWithoutReadiness);
    await expect(inspectStartup(fixture.path)).resolves.toMatchObject({ step: 'readiness' });
  });
});

it('checks native field mappings and proceeds with the configured labels driver on a personal repository', async () => {
  ready();
  await withStartupFixture(async fixture => {
    expect((await inspectStartup(fixture.path)).step).toBe('standalone-launch');
    expect(nativeOption).toHaveBeenCalled();
    vi.mocked(nativeCatalog).mockImplementation(() => { throw new Error('no fields'); });
    expect(await inspectStartup(fixture.path)).toMatchObject({ step: 'task-fields', checked: asymmetric.stringContaining('Use labels with configured mappings') });
    fixture.config.tasks.driver = 'labels';
    files.writeFileSync(fixture.path, YAML.stringify(fixture.config));
    vi.mocked(nativeCatalog).mockClear();
    expect((await inspectStartup(fixture.path)).step).toBe('standalone-launch');
    expect(nativeCatalog).not.toHaveBeenCalled();
  });
});

it('renders text and JSON, discovers root config and ignores the installed runtime fallback', async () => {
  ready();
  const fixture = startupFixture();
  const cwd = process.cwd();
  const output: string[] = [];
  try {
    process.chdir(fixture.root);
    await runStart(cliInput(['diagnostics'], text => output.push(text), true));
    expect(output.join('')).toContain('step: standalone-launch');
    output.length = 0;
    await runStart(cliInput(['diagnostics', '--config', '/absent', '--format', 'json'], text => output.push(text), true));
    expect(JSON.parse(output.join('')) as unknown).toHaveProperty('step', 'config');
    expect(cliInput(['diagnostics', '--default-config', '/runtime/i247.yaml'], () => {}).values.config).toBe(fixture.path);
    files.unlinkSync(fixture.path);
    await expect(runStart(cliInput(['diagnostics', '--id', 'wakeup'], () => {}, true))).rejects.toThrow('configured installation');
    const missing = cliInput(['diagnostics', '--default-config', '/runtime/i247.yaml'], text => output.push(text));
    expect(missing.values.config).toBeUndefined();
    await runStart(missing);
    expect(output.join('')).toContain('step: config');
  } finally { process.chdir(cwd); fixture.remove(); }
});

it('exposes the canonical entrypoint host request and exact profile in text and JSON', async () => {
  ready();
  const fixture = startupFixture();
  try {
    const config = { ...fixture.config, topology: { entrypoint: 'dispatcher', actors: {
      dispatcher: { placement: 'standalone' },
    } } };
    files.writeFileSync(fixture.path, YAML.stringify(config));
    const output: string[] = [];
    await runStart(cliInput(['diagnostics', '--config', fixture.path], text => output.push(text), true));
    expect(output.join('')).toContain('host-action:');
    expect(output.join('')).toContain('"model":"configured"');
    output.length = 0;
    await runStart(cliInput(['diagnostics', '--config', fixture.path, '--format', 'json'], text => output.push(text), true));
    expect(JSON.parse(output.join(''))).toMatchObject({ step: 'standalone-launch', hostAction: {
      tool: 't3_thread_launch', role: 'dispatcher', profile: config.profiles.worker,
    } });
  } finally { fixture.remove(); }
});
