import './mocks.js';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { runCli } from '../../../src/cli/cli.js';
import { githubExec } from '../../../src/github/process.js';
import { configuredLabels } from '../../../src/bootstrap/config-labels.js';
import { coreStore } from '../../../src/config/state/core-store.js';
import { registerBinding } from '../../../src/config/state/bindings.js';
import { readTrackedConfig } from '../../../src/config/tracked-config.js';
import { check, dev, directory, fixture, github, trunk } from './fixture.js';


it('follows the pending label command and confirms configured colors through the CLI', async () => {
  const config = fixture();
  config.tasks.driver = 'labels';
  config.githubReadiness!.testFixture = true;
  config.githubReadiness!.issueStateLabels = { 'in-progress': { name: 'working', color: 'abcdef' } };
  config.scheduling = { command: ['t3'], alias: 'scheduler', threads: { coordinator: 'actual-coordinator' }, schedules: {} };
  const launcher = join(directory.path, 'verified runtime', 'bin', 'i247');
  vi.stubEnv('I247_INVOKED_LAUNCHER', launcher);
  const labels = new Map<string, string>();
  vi.mocked(githubExec).mockImplementation((_command, args) => {
    if (args[1] === 'graphql') return JSON.stringify({ data: { repository: { defaultBranchRef: dev, fallback: trunk } } });
    if (args[0] === 'api') return JSON.stringify([...labels.keys()].map(name => ({ name })));
    expect(args).toEqual(['label', 'create', expect.any(String), '--repo', config.githubReadiness!.repository, '--color', expect.any(String), '--force']);
    labels.set(args[2], args[6]);
    return '';
  });

  const pending: unknown = JSON.parse(await check(config));
  expect(pending).toMatchObject({ valid: true, problems: [], labelProvisioning: { status: 'pending', missing: expect.arrayContaining(['needs-analysis', 'working']) as unknown } });
  const path = join(directory.path, 'config.yaml');
  const command = `'${launcher}' config labels --config '${path}' --role 'coordinator' --session 'actual-coordinator'`;
  expect(pending).toHaveProperty('labelProvisioning.command', command);
  const setup = vi.fn<(value: string) => void>();
  await runCli(['setup', '--config', path, '--format', 'json'], setup);
  const setupReport = JSON.parse(setup.mock.calls.map(([value]) => value).join('')) as unknown;
  expect(setupReport).toHaveProperty('labelProvisioning.command', command);
  expect(setupReport).toHaveProperty('labelProvisioning.missing', [...configuredLabels(config).keys()]);
  const text = await check(config, 'text');
  expect(text).toContain(`Labels missing: ${[...configuredLabels(config).keys()].join(', ')}; create with: ${command}`);
  expect(text).toContain('needs-analysis, built-in');
  expect(process.exitCode).toBe(0);
  const args = ['config', 'labels', '--config', path, '--session', 'actual-coordinator', '--role'];
  await expect(async () => runCli([...args, 'reviewer'], vi.fn())).rejects.toThrow('Forbidden: github.update');
  expect(labels.size).toBe(0);
  await runCli([...args, 'coordinator'], vi.fn());
  expect(labels.get('working')).toBe('abcdef');
  expect(labels.get('needs-analysis')).toBe('ededed');
  expect(labels.size).toBe(configuredLabels(config).size);
  expect(await check(config, 'text')).toContain(`Labels confirmed: ${labels.size}`);
  expect(JSON.parse(await check(config))).not.toHaveProperty('labelProvisioning');
});

it.each(['unbound-coordinator', 'fallback-writer', 'no-writer'])('reports the provisioning route for %s', async route => {
  const config = fixture();
  config.tasks.driver = 'labels';
  if (route !== 'unbound-coordinator') config.roles.coordinator.permissions = ['task.assign'];
  if (route === 'no-writer') config.roles.supervisor.permissions = [];
  github(config, dev, []);
  if (route === 'fallback-writer') {
    config.state.directory = join(directory.path, 'state');
    await check(config);
    const selected = readTrackedConfig(join(directory.path, 'config.yaml'));
    coreStore(selected).initialize();
    registerBinding(selected, 'supervisor', 'actual-supervisor', 'host receipt');
  }
  const result: unknown = JSON.parse(await check(config));
  expect(result).toMatchObject({ valid: true, labelProvisioning: { status: 'pending' } });
  if (route === 'no-writer') {
    expect(result).toHaveProperty('labelProvisioning.command', null);
    expect(await check(config, 'text')).toContain('Configure a standalone role with github.update');
  } else {
    const role = route === 'fallback-writer' ? 'supervisor' : 'coordinator';
    const session = route === 'fallback-writer' ? 'actual-supervisor' : 'ACTUAL_SESSION';
    const authority = `After binding the authorized ${role} session and before the first task, run from the verified launcher.`;
    expect(result).toHaveProperty('labelProvisioning.command', expect.stringContaining(`--role '${role}' --session '${session}'`));
    expect(result).toHaveProperty('labelProvisioning.authority', authority);
    expect(await check(config, 'text')).toContain(authority);
  }
});

it('withholds a session selector when the configured pin conflicts with the host receipt', async () => {
  const config = fixture();
  config.tasks.driver = 'labels';
  config.state.directory = join(directory.path, 'state');
  github(config, dev, []);
  await check(config);
  const selected = readTrackedConfig(join(directory.path, 'config.yaml'));
  coreStore(selected).initialize();
  registerBinding(selected, 'coordinator', 'registered-session', 'host receipt');
  config.scheduling = { command: ['t3'], alias: 'scheduler', threads: { coordinator: 'conflicting-pin' }, schedules: {} };
  const result: unknown = JSON.parse(await check(config));
  expect(result).toHaveProperty('labelProvisioning.command', expect.stringContaining("--session 'ACTUAL_SESSION'"));
});
