import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import '../fixtures/onboarding/startup-mocks.js';
import { afterEach, expect, it, vi } from 'vitest';
import { probe } from '../../src/onboarding/process.js';
import * as files from 'node:fs';
import * as YAML from 'yaml';
import { inspectStartup, runStart } from '../../src/onboarding/start.js';
import { coreStore } from '../../src/config/state/core-store.js';
import { runCli } from '../../src/cli/cli.js';
import { cliInput } from '../../src/cli/input.js';
import { nativeCatalog, nativeOption } from '../../src/native/catalog.js';
import { installOrcaFixture, startupProbe, startupFixture, withStartupFixture } from '../fixtures/onboarding/startup.js';
afterEach(() => { vi.resetAllMocks(); vi.unstubAllEnvs(); });

it('reports unresolved caller evidence without offering a T3 launch', async () => {
  vi.stubEnv('T3CODE_THREAD_ID', 'stale');
  const output: string[] = [];
  await runStart(cliInput(['diagnostics'], text => output.push(text), true));
  expect(output.join('')).toContain('T3 did not confirm the advertised available thread');
  expect(output.join('')).not.toContain('host-action');
});

it('checks Orca startup without a T3 prerequisite', async () => {
  ready();
  await withStartupFixture(async fixture => {
    const command = installOrcaFixture(fixture.root);
    vi.stubEnv('I247_INVOKED_LAUNCHER', fixture.path);
    const fallback = vi.mocked(probe).getMockImplementation()!;
    const caller = { backend: 'orca', sessionId: 'chat', send: command } as const;
    expect((await inspectStartup(fixture.path, caller, 'startup')).step).toBe('ade-runtime');
    vi.mocked(probe).mockImplementation((cli, ...args) => cli === command
      ? JSON.stringify({ ok: true, result: { runtime: { state: 'ready', reachable: true } } }) : fallback(cli, ...args));
    const result = await inspectStartup(fixture.path, caller, 'startup');
    expect(result).toMatchObject({ step: 'orca-startup', checked: asymmetric.stringContaining('live readback') });
    stop(fixture);
    expect(await inspectStartup(fixture.path, caller, 'startup')).toMatchObject({ step: 'owner-resume' });
    expect(result.hostAction).toBeUndefined();
    expect(vi.mocked(probe).mock.calls.some(([cmd]) => cmd.endsWith('t3'))).toBe(false);
  });
});
function stop(fixture: ReturnType<typeof startupFixture>) {
  coreStore(fixture.config).update((state, save) => {
    state!.stop = { active: true, source: 'OWNER STOP' };
    save(state!);
  });
}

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

it.each([false, true])('scopes the legacy diagnostics launch prompt and preserves the host request (parent: %s)', async managesChildren => {
  ready();
  const fixture = startupFixture();
  try {
    const config = { ...fixture.config, topology: { entrypoint: 'dispatcher', actors: {
      dispatcher: { placement: 'standalone' },
    } } };
    if (managesChildren) {
      config.roles.dispatcher.permissions.push('task.assign');
      config.roles.builder = { ...config.roles.dispatcher, permissions: ['work.submit'] };
      Object.assign(config.topology.actors, { builder: { placement: 'delegate', parent: 'dispatcher' } });
    }
    files.writeFileSync(fixture.path, YAML.stringify(config));
    const output: string[] = [];
    await runStart(cliInput(['diagnostics', '--config', fixture.path], text => output.push(text), true));
    expect(output.join('')).toContain('host-action:');
    const delegateLaunch = 'Launch task-scoped roles as T3 delegates';
    if (managesChildren) expect(output.join('')).toContain(delegateLaunch);
    else expect(output.join('')).not.toContain(delegateLaunch);
    expect(output.join('')).toContain('"model":"configured"');
    output.length = 0;
    await runStart(cliInput(['diagnostics', '--config', fixture.path, '--format', 'json'], text => output.push(text), true));
    expect(JSON.parse(output.join(''))).toMatchObject({ step: 'standalone-launch', hostAction: {
      tool: 't3_thread_launch', role: 'dispatcher', profile: config.profiles.worker,
    } });
  } finally { fixture.remove(); }
});

it('hands a valid installation to startup and preserves STOP without applying the plan', async () => {
  ready();
  vi.stubEnv('T3CODE_THREAD_ID', 'verified-thread');
  const original = vi.mocked(probe).getMockImplementation()!;
  vi.mocked(probe).mockImplementation((cmd, args) => args[0] === 'thread'
    ? JSON.stringify({ thread: { threadId: 'verified-thread', archived: false } }) : original(cmd, args));
  await withStartupFixture(async fixture => {
    const invoke = async (command: string) => {
      let output = '';
      await runCli([command, '--config', fixture.path, '--format', 'json'], text => { output += text; });
      return JSON.parse(output) as unknown;
    };
    const before = files.readFileSync(fixture.path, 'utf8');
    expect(await invoke('hello')).toMatchObject({ route: 'startup', next: `i247 startup --config '${fixture.path}'` });
    expect(await invoke('startup')).toMatchObject({ step: 'standalone-launch' });
    stop(fixture);
    expect(await invoke('hello')).toHaveProperty('route', 'startup');
    expect(await invoke('startup')).toMatchObject({ step: 'owner-resume' });
    expect(coreStore(fixture.config).read()?.stop?.active).toBe(true);
    expect(files.readFileSync(fixture.path, 'utf8')).toBe(before);
  });
});

it('offers setup for missing or invalid configuration', async () => {
  ready();
  const shell = { backend: null, sessionId: null } as const;
  expect(await inspectStartup('/missing path/i247.yaml', shell, 'startup')).toMatchObject({
    step: 'config', next: "i247 setup --config '/missing path/i247.yaml'",
  });
  await withStartupFixture(async fixture => {
    files.writeFileSync(fixture.path, 'invalid: yaml');
    expect(await inspectStartup(fixture.path, shell, 'startup')).toMatchObject({
      step: 'config-check', next: `i247 setup --config '${fixture.path}'`,
    });
  });
});

it('honors a hold before resolving an unverified caller', async () => {
  ready();
  await withStartupFixture(async fixture => {
    stop(fixture);
    expect(await inspectStartup(fixture.path, { backend: null, sessionId: null }, 'startup')).toMatchObject({ step: 'owner-resume' });
  });
});

it('requires verified T3 placement for startup even when the T3 executable is installed', async () => {
  ready();
  await withStartupFixture(async fixture => {
    const plain = { backend: null, sessionId: null } as const;
    const result = await inspectStartup(fixture.path, plain, 'startup');
    expect(result).toMatchObject({ step: 'ade-caller', next: `i247 startup --config '${fixture.path}'` });
    expect(result.hostAction).toBeUndefined();
    expect(vi.mocked(probe).mock.calls.some(([cmd]) => cmd.endsWith('t3'))).toBe(false);
    expect(await inspectStartup(fixture.path, plain)).toHaveProperty('step', 'standalone-launch');
  });
});

it('keeps the discovered configuration in the plain-shell startup retry', async () => {
  ready();
  vi.stubEnv('T3CODE_THREAD_ID', undefined);
  vi.stubEnv('ORCA_AGENT_SESSION_ID', undefined);
  vi.stubEnv('ORCA_TERMINAL_HANDLE', undefined);
  await withStartupFixture(async fixture => {
    const cwd = process.cwd();
    try {
      process.chdir(fixture.root);
      const output: string[] = [];
      await runStart(cliInput(['startup'], text => output.push(text), true));
      expect(output.join('')).toContain(`next: i247 startup --config '${fixture.path}'`);
    } finally { process.chdir(cwd); }
  });
});

it('shows missing-state observations before the exact T3 continuation without writing state', async () => {
  ready();
  const fixture = startupFixture(false);
  try {
    const directory = coreStore(fixture.config).directory;
    fixture.config.roles.dispatcher.permissions.push('config.operational');
    files.writeFileSync(fixture.path, YAML.stringify(fixture.config));
    vi.stubEnv('T3CODE_THREAD_ID', 'live-setup-chat');
    vi.stubEnv('I247_RUNTIME', '/test runtime');
    const fallback = vi.mocked(probe).getMockImplementation()!;
    vi.mocked(probe).mockImplementation((command, args, ...rest) => args[0] === 'thread'
      ? JSON.stringify({ thread: { threadId: 'live-setup-chat', archived: false } }) : fallback(command, args, ...rest));
    const output: string[] = [];
    const run = async (...args: string[]) => {
      output.length = 0;
      await runStart(cliInput(['startup', '--config', fixture.path, ...args], line => output.push(line), true));
      return output.join('');
    };
    const text = await run();
    const checked = text.indexOf(`Checked ${directory}/state.json — not found`);
    expect(checked).toBeGreaterThan(-1);
    expect(text.indexOf('Next: Install a verified runtime at /test runtime')).toBeGreaterThan(checked);
    expect(text).toContain(`state initialize --config '${fixture.path}' --role 'dispatcher' --session '<actual-T3-thread-id>' --value 'acknowledge-unknown:target'`);
    expect(JSON.parse(await run('--format', 'json'))).toMatchObject({
      step: 'state', state: { config: fixture.path, directory: { path: directory, status: 'found', reason: 'empty' },
        command: `curl -fsSL https://github.com/maddevsio/i247/releases/latest/download/install-i247.sh | I247_RUNTIME='/test runtime' bash -s -- --config '${fixture.path}'` },
    });
    expect(files.readdirSync(directory)).toEqual([]);
  } finally { fixture.remove(); }
});
