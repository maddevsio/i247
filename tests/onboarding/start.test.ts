import { afterEach, expect, it, vi } from 'vitest';
import { probe } from '../../src/onboarding/process.js';
vi.mock('../../src/onboarding/process.js', async importOriginal => ({ ...await importOriginal<typeof import('../../src/onboarding/process.js')>(), probe: vi.fn() }));
import * as files from 'node:fs';
import * as YAML from 'yaml';
import { inspectStartup, runStart } from '../../src/onboarding/start.js';
import { cliInput } from '../../src/cli/cli-input.js';
import { nativeCatalog, nativeOption } from '../../src/native/native-catalog.js';
vi.mock('../../src/native/native-catalog.js', async importOriginal => ({ ...await importOriginal<typeof import('../../src/native/native-catalog.js')>(), nativeCatalog: vi.fn(), nativeOption: vi.fn() }));
import { startupFixture, withStartupFixture } from '../fixtures/onboarding/startup.js';
afterEach(() => vi.resetAllMocks());
function ready() {
  vi.mocked(probe).mockImplementation((cmd, args) => cmd === 'node' ? 'v22.13.0' : args.includes('defaultBranchRef') ? JSON.stringify({ defaultBranchRef: { name: 'trunk' } }) : 'available');
  vi.mocked(nativeCatalog).mockReturnValue({ field: { id: 'priority', options: [] }, types: [] });
}

it.each([
  ['node', 'node', 'v22.12.0'], ['github', 'gh', undefined], ['t3', 't3', undefined], ['launcher', 'i247', undefined],
])('reports the first missing %s prerequisite', (expected, missing, response) => {
  ready();
  const original = vi.mocked(probe).getMockImplementation()!;
  vi.mocked(probe).mockImplementation((cmd, ...args) => cmd.endsWith(missing) ? response : original(cmd, ...args));
  expect(inspectStartup().step).toBe(expected);
});

it('offers init with an optional explicit project and validates config without modifying files', () => {
  ready();
  expect(inspectStartup().next).toBe('i247 init');
  expect(inspectStartup('/missing/config', 'target').next).toBe("i247 init --project 'target'");
  withStartupFixture(fixture => {
    files.writeFileSync(fixture.path, 'invalid: yaml');
    expect(inspectStartup(fixture.path).step).toBe('config-check');
  });
});

it('asserts one explicit project identity and requires a readiness contract', () => {
  ready();
  withStartupFixture(fixture => {
    expect(inspectStartup(fixture.path, 'missing').step).toBe('project');
    const config = fixture.config;
    files.writeFileSync(fixture.path, YAML.stringify(config));
    expect(inspectStartup(fixture.path).step).toBe('coordinator-launch');
    delete config.githubReadiness;
    files.writeFileSync(fixture.path, YAML.stringify(config));
    expect(inspectStartup(fixture.path, 'target').step).toBe('readiness');
  });
});

it('checks native field mappings, explains unsupported personal repositories and proceeds to bootstrap', () => {
  ready();
  withStartupFixture(fixture => {
    expect(inspectStartup(fixture.path).step).toBe('coordinator-launch');
    expect(nativeOption).toHaveBeenCalled();
    vi.mocked(nativeCatalog).mockImplementation(() => { throw new Error('no fields'); });
    expect(inspectStartup(fixture.path)).toMatchObject({ step: 'task-fields', checked: expect.stringContaining('#587') });
  });
});

it('renders text and JSON, discovers root config and ignores the installed runtime fallback', () => {
  ready();
  const fixture = startupFixture();
  const cwd = process.cwd();
  const output: string[] = [];
  try {
    process.chdir(fixture.root);
    runStart(cliInput(['start'], text => output.push(text), true));
    expect(output.join('')).toContain('step: coordinator-launch');
    output.length = 0;
    runStart(cliInput(['start', '--config', '/absent', '--format', 'json'], text => output.push(text), true));
    expect(JSON.parse(output.join('')).step).toBe('config');
    expect(cliInput(['start', '--default-config', '/runtime/i247.yaml'], () => {}).values.config).toBe(fixture.path);
    files.unlinkSync(fixture.path);
    const missing = cliInput(['start', '--default-config', '/runtime/i247.yaml'], text => output.push(text));
    expect(missing.values.config).toBeUndefined();
    runStart(missing);
    expect(output.join('')).toContain('step: config');
  } finally { process.chdir(cwd); fixture.remove(); }
});

it('exposes the canonical entrypoint host request and exact profile in text and JSON', () => {
  ready();
  withStartupFixture(fixture => {
    const config = { ...fixture.config, topology: { roles: {
      dispatcher: { placement: 'standalone', coordinating: true, entrypoint: true },
    } } };
    files.writeFileSync(fixture.path, YAML.stringify(config));
    const output: string[] = [];
    runStart(cliInput(['start', '--config', fixture.path], text => output.push(text), true));
    expect(output.join('')).toContain('host-action:');
    expect(output.join('')).toContain('"model":"configured"');
    output.length = 0;
    runStart(cliInput(['start', '--config', fixture.path, '--format', 'json'], text => output.push(text), true));
    expect(JSON.parse(output.join(''))).toMatchObject({ step: 'standalone-launch', hostAction: {
      tool: 't3_thread_launch', role: 'dispatcher', profile: config.profiles.worker,
    } });
  });
});
