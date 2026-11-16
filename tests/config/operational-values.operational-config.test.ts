import { afterEach, expect, it, vi } from 'vitest';
vi.mock('../../src/github/github-process.js', () => ({ githubExec: vi.fn() }));
vi.mock(import('../../src/task/writer-release.js'), async original => ({ ...await original(), requireReleasedWriter: vi.fn() }));
import { join } from 'node:path';
import * as roleFixture from '../fixtures/role-capability-fixture.js';
import { configuration } from '../fixtures/config-fixture.js';
import * as operationalFixture from '../fixtures/operational-config-fixture.js';
import * as policy from '../../src/config/operational-values.js';
import * as configFile from '../../src/config/config-file.js';
import { githubExec } from '../../src/github/github-process.js';
import * as fs from 'node:fs';
import * as yaml from 'yaml';
import * as store from '../../src/config/operational-store.js';
import { runCli } from '../../src/cli/cli.js';

afterEach(() => { vi.restoreAllMocks(); });
const scenario = operationalFixture.operationalScenario;

it('derives allowed paths from schema metadata, validates whole config and refuses structural keys', () => {
  const config = configuration();
  expect(policy.operationalValues(config, 'example')).toEqual({
    'tasks.stall.afterHours': 6, 'tasks.stall.ownReturns': 3, 'tasks.stall.externalReturns': 3,
    'tasks.maxActive': 4, 'supervision.featureFreeze': false,
    'capacity.github.reserve': 1000, 'capacity.github.graphqlReserve': 1500,
    'ci.runners': 1, 'ci.precedence': 'always', 'supervisor.threadId': config.projects.example.supervisor!.threadId,
    'deliveryAuthority.threadId': config.projects.example.deliveryAuthority!.threadId,
    'delivery.strategy': undefined, 'delivery.batch.max': 3,
  });
  expect(() => policy.operationalValues(config, 'missing')).toThrow('Unknown project');
  expect(() => policy.applyOperational(config, 'example', { root: '/tmp' })).toThrow('Not an operational key');
  expect(() => policy.applyOperational(config, 'example', { 'ci.runners': 0 })).toThrow();
  expect(policy.applyOperational(config, 'example', { 'ci.runners': 2 }).projects.example.ci.runners).toBe(2);
  expect(config.projects.example.ci.runners).toBe(1);
});

it('sets atomically, survives a fresh load and shows effective values with sources through flags and JSON', () => {
  const s = scenario();
  const output: string[] = [];
  const run = (args: string[]) => runCli(['config', '--config', s.file, '--project', 'example', ...args], text => output.push(text));
  run(['show', '--format', 'json']);
  expect(JSON.parse(output.pop()!).values.every((row: { source: string }) => row.source === 'tracked')).toBe(true);
  run(['set', '--role', 'coordinator', '--session', 'actual', '--key', 'ci.runners', '--value', '3']);
  expect(configFile.loadConfig(s.file).projects.example.ci.runners).toBe(3);
  expect(fs.readdirSync(s.temp.path).sort()).toEqual(['config.yaml', 'overlay.yaml']);
  run(['show']);
  expect(output.pop()).toContain('ci.runners: 3 (file)');
  const request = join(s.temp.path, 'request.json');
  fs.writeFileSync(request, JSON.stringify({ command: 'show', project: 'example' }));
  runCli(['config', '--config', s.file, '--input', request, '--format', 'json'], text => output.push(text));
  expect(JSON.parse(output.pop()!).values.find((row: { key: string }) => row.key === 'ci.runners').source).toBe('file');
});

it('refuses invalid requests without changing the file store', () => {
  const s = scenario();
  const run = (args: string[]) => runCli(['config', '--config', s.file, '--project', 'example', ...args], () => {});
  expect(() => run(['set'])).toThrow('requires --key');
  expect(() => run(['show', '--key', 'ci.runners'])).toThrow('does not accept');
  expect(() => run(['show', '--value', '2'])).toThrow('does not accept');
  const flags = ['--role', 'coordinator', '--session', 'actual', '--key', 'ci.runners', '--value', '2'];
  for (const flag of ['--role', '--session', '--key', '--value']) {
    expect(() => run(['set', ...flags.filter((_, index) => index !== flags.indexOf(flag) && index !== flags.indexOf(flag) + 1)])).toThrow('requires --key');
  }
  for (const [key, value] of [['ci.runners', '0'], ['root', '/evil'], ['ci.precedence', 'invalid'], ['ci.runners', '[invalid']]) {
    expect(() => run(['set', '--role', 'coordinator', '--session', 'actual', '--key', key, '--value', value])).toThrow();
    expect(fs.existsSync(s.store)).toBe(false);
  }
  expect(() => run(['set', '--role', 'implementer', '--session', 'actual', '--key', 'ci.runners', '--value', '2'])).toThrow('Forbidden: config.operational');
  expect(() => run(['set', '--role', 'reviewer', '--session', 'actual', '--key', 'ci.runners', '--value', '2'])).toThrow();
  expect(() => runCli(['config', 'show', '--project', 'example'], () => {})).toThrow('requires --config');
  fs.writeFileSync(s.store, 'root: /bad\n');
  expect(() => configFile.loadConfig(s.file)).toThrow('Not an operational key');
  fs.writeFileSync(s.store, '[]');
  expect(() => configFile.loadConfig(s.file)).toThrow();
});

it('reads and updates paginated repository variables with the shared transport', () => {
  const s = scenario('github-variables');
  vi.mocked(githubExec).mockReturnValue([{ name: 'I247_CI_RUNNERS', value: '4' }, { name: 'CI_RUNS_ON', value: 'ignored' }].map(row => JSON.stringify(row)).join('\n'));
  expect(configFile.loadConfig(s.file).projects.example.ci.runners).toBe(4);
  const current = store.readOperational(s.config, 'example', s.file);
  store.writeOperational(s.config, 'example', s.file, 'ci.runners', 5, current);
  expect(vi.mocked(githubExec).mock.calls.at(-1)![1]).toContain('PATCH');
  store.writeOperational(s.config, 'example', s.file, 'ci.precedence', 'never', current);
  expect(vi.mocked(githubExec).mock.calls.at(-1)![1]).toContain('POST');
  vi.mocked(githubExec).mockReturnValue('{"name":"I247_ROOT","value":"/bad"}');
  expect(() => configFile.loadConfig(s.file)).toThrow('Unknown operational variable');
  delete s.config.projects.example.githubReadiness;
  expect(() => store.readOperational(s.config, 'example', s.file)).toThrow('requires githubReadiness');
});

it('handles missing stores, no store, unsafe paths and write failures', () => {
  const s = scenario();
  expect(store.readOperational(s.config, 'example', s.file)).toEqual({});
  s.config.projects.example.operational = { driver: 'file', path: join(s.config.projects.example.root, 'tracked.yaml') };
  expect(() => store.readOperational(s.config, 'example', s.file)).toThrow('must be outside');
  delete s.config.projects.example.operational;
  expect(store.readOperational(s.config, 'example', s.file)).toEqual({});
  expect(() => store.writeOperational(s.config, 'example', s.file, 'ci.runners', 2, {})).toThrow('No operational store');
  s.config.projects.example.operational = { driver: 'file', path: s.store };
  fs.mkdirSync(s.store);
  expect(() => store.writeOperational(s.config, 'example', s.file, 'ci.runners', 2, {})).toThrow();
  expect(fs.readdirSync(s.temp.path).sort()).toEqual(['config.yaml', 'overlay.yaml']);
});

it('validates the illustrative example and discovers configured throttle keys', async () => {
  const { readTrackedConfig } = await import('../../src/config/tracked-config.js');
  const config = readTrackedConfig('examples/factory.yaml');
  const values = policy.operationalValues(config, 'example');
  expect(values['capacity.throttle.providers.codex.spendCredits']).toBe(false);
  expect(Object.keys(values)).toContain('capacity.throttle.github.core.thresholds');
  expect(() => policy.applyOperational(config, 'example', { 'capacity.throttle.providers.codex.windows': [] })).toThrow();
});

it('sets and refuses through the GitHub CLI driver before any mutation, with JSON source output', () => {
  const s = scenario('github-variables');
  const output: string[] = [];
  vi.mocked(githubExec).mockReturnValue('');
  const run = (key: string, value: string) => runCli(['config', 'set', '--project', 'example', '--config', s.file,
    '--role', 'supervisor', '--session', 'actual', '--key', key, '--value', value, '--format', 'json'], text => output.push(text));
  for (const [key, value] of [['root', '/bad'], ['ci.runners', '-1']]) {
    vi.mocked(githubExec).mockClear();
    expect(() => run(key, value)).toThrow();
    expect(vi.mocked(githubExec).mock.calls.every(call => !call[1].includes('--method'))).toBe(true);
  }
  run('ci.runners', '7');
  expect(JSON.parse(output.pop()!).values.find((row: { key: string }) => row.key === 'ci.runners')).toEqual({ key: 'ci.runners', value: 7, source: 'github-variables' });
  vi.mocked(githubExec).mockReturnValue('{"name":"I247_CI_RUNNERS","value":"7"}');
  expect(configFile.loadConfig(s.file).projects.example.ci.runners).toBe(7);
  vi.mocked(githubExec).mockReturnValue('{"name":"I247_CI_RUNNERS","value":"0"}');
  expect(() => configFile.loadConfig(s.file)).toThrow();
  vi.mocked(githubExec).mockImplementation(() => { throw new Error('transport failure'); });
  expect(() => configFile.loadConfig(s.file)).toThrow('Operational GitHub store unavailable');
});

it('keeps one policy snapshot within an invocation and refreshes on the next invocation', () => {
  const s = scenario();
  configFile.withConfigSnapshot(() => {
    expect(configFile.loadConfig(s.file).projects.example.ci.runners).toBe(1);
    fs.writeFileSync(s.store, 'ci.runners: 8\n');
    const copy = configFile.loadConfig(s.file);
    expect(copy.projects.example.ci.runners).toBe(1);
    copy.projects.example.ci.runners = 99;
    expect(configFile.loadConfig(s.file).projects.example.ci.runners).toBe(1);
  });
  expect(configFile.withConfigSnapshot(() => configFile.loadConfig(s.file)).projects.example.ci.runners).toBe(8);
});

it('retains shared transport refusals without repeating uncertain GitHub writes', async () => {
  const s = scenario('github-variables');
  const { VerbRefusal } = await import('../../src/model/verb-refusal.js');
  const failure = new VerbRefusal('retry the same command');
  vi.mocked(githubExec).mockClear().mockImplementation(() => { throw failure; });
  expect(() => store.writeOperational(s.config, 'example', s.file, 'ci.runners', 2, {})).toThrow(failure);
  expect(githubExec).toHaveBeenCalledTimes(1);
});

it('uses only ignored .state files within a project and rejects a tracked state file', async () => {
  const s = scenario();
  const { execFileSync } = await import('node:child_process');
  s.config.projects.example.root = s.temp.path;
  s.config.projects.example.operational = { driver: 'file', path: '.state/overlay.yaml' };
  execFileSync('git', ['init', '--quiet', s.temp.path]);
  fs.writeFileSync(join(s.temp.path, '.gitignore'), '.state/\n');
  expect(store.readOperational(s.config, 'example', s.file)).toEqual({});
  store.writeOperational(s.config, 'example', s.file, 'ci.runners', 2, {});
  expect(store.readOperational(s.config, 'example', s.file)).toEqual({ 'ci.runners': 2 });
  execFileSync('git', ['-C', s.temp.path, 'add', '--force', '.state/overlay.yaml']);
  expect(() => store.readOperational(s.config, 'example', s.file)).toThrow('must be outside');
});

it('supports a file-only project without GitHub readiness', () => {
  const s = scenario();
  delete s.config.projects.example.githubReadiness;
  fs.writeFileSync(s.file, yaml.stringify(s.config));
  runCli(['config', 'set', '--config', s.file, '--project', 'example', '--role', 'coordinator', '--session', 'actual', '--key', 'ci.runners', '--value', '2'], () => {});
  expect(configFile.loadConfig(s.file).projects.example.ci.runners).toBe(2);
});

it.each(['file', 'github-variables'] as const)('refreshes actual throttle admission decisions after a %s update', async driver => {
  const s = scenario(driver);
  const fixture = await import('../fixtures/throttle-fixture.js');
  const { throttleBuckets } = await import('../../src/throttle/throttle-observation.js');
  const { evaluateThrottle } = await import('../../src/throttle/throttle-evaluate.js');
  s.config.projects.example.capacity.throttle = fixture.throttlePolicy();
  fs.writeFileSync(s.file, yaml.stringify(s.config));
  vi.mocked(githubExec).mockReturnValue('');
  const admission = () => {
    const effective = configFile.loadConfig(s.file).projects.example;
    return evaluateThrottle(throttleBuckets(effective.capacity.throttle!, fixture.throttleSnapshot(1), 300000, fixture.throttleNow), [], fixture.throttleNow);
  };
  expect(admission().mode).toBe('stop');
  const key = 'capacity.throttle.providers.codex.spendCredits';
  runCli(['config', 'set', '--config', s.file, '--project', 'example', '--role', 'coordinator', '--session', 'actual', '--key', key, '--value', 'true'], () => {});
  vi.mocked(githubExec).mockReturnValue('{"name":"I247_CAPACITY_THROTTLE_PROVIDERS_CODEX_SPENDCREDITS","value":"true"}');
  expect(admission().mode).toBe('normal');
});

it('updates both operational routing keys and reports tracked and file sources through config show', () => {
  const s = scenario();
  const tracked = fs.readFileSync(s.file, 'utf8');
  let output = '';
  const invoke = (verb: string, flags: string[] = []) => runCli([
    'config', verb, '--config', s.file, '--project', 'example', '--format', 'json', ...flags,
  ], text => { output = text; });
  const keys = ['supervisor.threadId', 'deliveryAuthority.threadId'];
  invoke('show');
  for (const key of keys) expect(JSON.parse(output).values).toContainEqual(expect.objectContaining({ key, source: 'tracked' }));
  for (const key of keys) {
    invoke('set', ['--role', 'supervisor', '--session', 'actual', '--key', key, '--value', 'mcp:launch:next-supervisor']);
    invoke('show');
    expect(JSON.parse(output).values).toContainEqual({ key, value: 'mcp:launch:next-supervisor', source: 'file' });
  }
  expect(fs.readFileSync(s.file, 'utf8')).toBe(tracked);
  const effective = configFile.loadConfig(s.file).projects.example;
  expect(effective.supervisor!.threadId).toBe('mcp:launch:next-supervisor');
  expect(effective.deliveryAuthority!.threadId).toBe('mcp:launch:next-supervisor');
});

it('persists supervisor policy overrides and refreshes the rendered briefing without tracked writes', async () => {
  const s = scenario();
  const { startupContext } = await import('../../src/bootstrap/bootstrap.js');
  const { renderBriefingDetails: renderBriefing } = await import('../../src/bootstrap/render-briefing.js');
  const tracked = fs.readFileSync(s.file, 'utf8');
  for (const [key, value] of [['tasks.maxActive', '3'], ['supervision.featureFreeze', 'true']]) {
    runCli(['config', 'set', '--config', s.file, '--project', 'example', '--role', 'supervisor',
      '--session', 'actual', '--key', key, '--value', value], () => {});
  }
  const effective = configFile.loadConfig(s.file);
  expect(effective.projects.example.tasks.maxActive).toBe(3);
  expect(effective.projects.example.supervision).toEqual({ featureFreeze: true });
  const text = renderBriefing(startupContext(effective, 'supervisor', 'example'));
  expect(text).toContain('supervision.maxActiveImplementers: 3');
  expect(text).toContain('supervision.featureFreeze: true');
  expect(fs.readFileSync(s.file, 'utf8')).toBe(tracked);
});

it('switches delivery strategy and cap through file and GitHub stores without a PR', () => {
  for (const driver of ['file', 'github-variables'] as const) {
    const s = scenario(driver);
    const tracked = yaml.parse(fs.readFileSync(s.file, 'utf8'));
    tracked.projects.example.delivery = { ...tracked.projects.example.delivery, batch: { max: 3 } };
    fs.writeFileSync(s.file, yaml.stringify(tracked));
    const variables: Record<string, string> = {};
    if (driver === 'github-variables') vi.mocked(githubExec).mockImplementation((_command, args, options) => {
      if (args.includes('--method')) {
        const input = JSON.parse(String(options?.input)) as { name: string; value: string };
        variables[input.name] = input.value; return '';
      }
      return Object.entries(variables).map(([name, value]) => JSON.stringify({ name, value })).join('\n');
    });
    const set = (key: string, value: string) => runCli(['config', 'set', '--config', s.file, '--project', 'example', '--role', 'coordinator',
      '--session', 'actual', '--key', key, '--value', value], () => {});
    set('delivery.strategy', 'serial'); set('delivery.batch.max', '1');
    expect(configFile.loadConfig(s.file).projects.example.delivery).toMatchObject({ strategy: 'serial', batch: { max: 1 } });
    let output = '';
    runCli(['config', 'show', '--config', s.file, '--project', 'example', '--format', 'json'], text => { output = text; });
    expect(JSON.parse(output).delivery).toEqual({ strategy: 'serial', batchMax: 1, configuredBatchMax: 1 });
    set('delivery.strategy', 'batch'); set('delivery.batch.max', '3');
    expect(configFile.loadConfig(s.file).projects.example.delivery).toMatchObject({ strategy: 'batch', batch: { max: 3 } });
    runCli(['config', 'show', '--config', s.file, '--project', 'example', '--format', 'json'], text => { output = text; });
    expect(JSON.parse(output).delivery).toEqual({ strategy: 'batch', batchMax: 3, configuredBatchMax: 3 });
  }
});

it('uses the operational capability with renamed roles and refuses revoked authority before a write', () => {
  const s = scenario();
  roleFixture.renameRoles(s.config);
  fs.writeFileSync(s.file, yaml.stringify(s.config));
  const invoke = () => runCli(['config', 'set', '--config', s.file, '--project', 'example', '--role', 'steward', '--session', 'bound', '--key', 'ci.runners', '--value', '3'], () => {});
  invoke();
  expect(configFile.loadConfig(s.file).projects.example.ci.runners).toBe(3);
  const before = fs.readFileSync(s.store, 'utf8');
  s.config.roles.steward.permissions = ['github.update'];
  fs.writeFileSync(s.file, yaml.stringify(s.config));
  expect(invoke).toThrow('Forbidden: config.operational');
  expect(fs.readFileSync(s.store, 'utf8')).toBe(before);
});

it('allows a host command override only when scheduling is configured', () => {
  const config = configuration();
  config.projects.example.scheduling = { command: ['t3'], threads: {}, schedules: {}, alias: '[test]' };
  expect(policy.operationalValues(config, 'example')['scheduling.command']).toEqual(['t3']);
  const overridden = policy.applyOperational(config, 'example', { 'scheduling.command': ['/opt/custom/t3', '--profile', 'factory'] });
  expect(overridden.projects.example.scheduling!.command).toEqual(['/opt/custom/t3', '--profile', 'factory']);
  expect(config.projects.example.scheduling.command).toEqual(['t3']);
  expect(() => policy.applyOperational(config, 'example', { 'scheduling.command': [] })).toThrow();
});

it('lets the supervisor tune each configured sinking threshold without changing tracked values', () => {
  const s = scenario();
  s.config.projects.example.tasks.stall = { afterHours: 6, ownReturns: 3, externalReturns: 3 };
  fs.writeFileSync(s.file, yaml.stringify(s.config));
  const tracked = fs.readFileSync(s.file, 'utf8');
  for (const key of ['tasks.stall.afterHours', 'tasks.stall.ownReturns', 'tasks.stall.externalReturns']) {
    runCli(['config', 'set', '--config', s.file, '--project', 'example', '--role', 'supervisor',
      '--session', 'actual', '--key', key, '--value', '2'], () => {});
  }
  expect(configFile.loadConfig(s.file).projects.example.tasks.stall).toEqual({ afterHours: 2, ownReturns: 2, externalReturns: 2 });
  expect(fs.readFileSync(s.file, 'utf8')).toBe(tracked);
});

it('loads missing tracked bindings from the file driver and reports sources without inventing absent values', () => {
  const s = scenario();
  s.config.projects.example.supervisor = {};
  delete s.config.projects.example.deliveryAuthority!.threadId;
  delete s.config.projects.example.tasks.maxActive;
  s.config.projects.example.scheduling = { command: ['t3'], alias: '[test]', threads: {}, schedules: {} };
  fs.writeFileSync(s.file, yaml.stringify(s.config));
  fs.writeFileSync(s.store, yaml.stringify({ 'supervisor.threadId': 'active-supervisor', 'scheduling.threads': { coordinator: 'replacement' } }));
  expect(configFile.loadConfig(s.file).projects.example.scheduling!.threads.coordinator).toBe('replacement');
  const output: string[] = [];
  runCli(['config', 'show', '--config', s.file, '--project', 'example', '--format', 'json'], text => output.push(text));
  const rows = JSON.parse(output[0]).values;
  expect(rows).toContainEqual({ key: 'supervisor.threadId', value: 'active-supervisor', source: 'file' });
  expect(rows.some((row: { key: string }) => row.key === 'deliveryAuthority.threadId' || row.key === 'tasks.maxActive')).toBe(false);
});
