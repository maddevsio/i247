import { coreStore } from '../../src/config/state/core-store.js';
import { afterEach, expect, it, vi } from 'vitest';
vi.mock('../../src/github/process.js', () => ({ githubExec: vi.fn() }));
vi.mock(import('../../src/task/writer-release.js'), async original => ({ ...await original(), requireReleasedWriter: vi.fn() }));
import { join } from 'node:path';
import * as roleFixture from '../fixtures/role-capability-fixture.js';
import { configuration } from '../fixtures/config-fixture.js';
import * as operationalFixture from '../fixtures/operational-config-fixture.js';
import * as policy from '../../src/config/operational-values.js';
import * as configFile from '../../src/config/file.js';
import { githubExec } from '../../src/github/process.js';
import * as fs from 'node:fs';
import * as yaml from 'yaml';
import { z } from 'zod';
import * as store from '../../src/config/operational-store.js';
import { runCli } from '../../src/cli/cli.js';

const trackedDelivery = z.looseObject({ delivery: z.looseObject({}) });

afterEach(() => { vi.restoreAllMocks(); });
const scenario = operationalFixture.operationalScenario;

it('derives allowed paths from schema metadata, validates whole config and refuses structural keys', () => {
  const config = configuration();
  expect(policy.operationalValues(config, 'example')).toEqual({
    'tasks.stall.afterHours': 6, 'tasks.stall.ownReturns': 3, 'tasks.stall.externalReturns': 3,
    'tasks.maxActive': 4, 'supervision.featureFreeze': false,
    'capacity.github.reserve': 1000, 'capacity.github.graphqlReserve': 1500,
    'ci.runners': 1, 'ci.precedence': 'always', 'supervisor.threadId': config.supervisor!.threadId,
    'deliveryAuthority.threadId': config.deliveryAuthority!.threadId,
    'delivery.strategy': undefined, 'delivery.batch.max': 3,
  });
  expect(() => policy.operationalValues(config, 'missing')).toThrow('Unknown project');
  expect(() => policy.applyOperational(config, 'example', { root: '/tmp' })).toThrow('Not an operational key');
  expect(() => policy.applyOperational(config, 'example', { 'ci.runners': 0 })).toThrow();
  expect(policy.applyOperational(config, 'example', { 'ci.runners': 2 }).ci.runners).toBe(2);
  expect(config.ci.runners).toBe(1);
});

it('sets atomically, survives a fresh load and shows effective values with sources through flags and JSON', async () => {
  const s = operationalFixture.desiredScenario();
  const output: string[] = [];
  const run = (args: string[]) => runCli(['config', '--config', s.file, ...args], text => output.push(text));
  await run(['show', '--format', 'json']);
  expect(operationalFixture.readOperationalValues(output.pop()!).every(row => row.source === 'desired-config')).toBe(true);
  await run(['set', '--role', 'coordinator', '--session', 'actual', '--key', 'ci.runners', '--value', '3']);
  expect(configFile.loadConfig(s.file).ci.runners).toBe(3);
  expect(fs.readdirSync(s.temp.path).sort()).toEqual(['config.yaml']);
  await run(['show']);
  expect(output.pop()).toContain('ci.runners: 3 (desired-config)');
  const request = join(s.temp.path, 'request.json');
  fs.writeFileSync(request, JSON.stringify({ command: 'show' }));
  await runCli(['config', '--config', s.file, '--input', request, '--format', 'json'], text => output.push(text));
  expect(operationalFixture.readOperationalValues(output.pop()!).find(row => row.key === 'ci.runners')?.source).toBe('desired-config');
});

it('refuses invalid requests without changing the file store', () => {
  const s = operationalFixture.desiredScenario();
  const run = (args: string[]) => runCli(['config', '--config', s.file, ...args], () => {});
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
  expect(() => runCli(['config', 'show'], () => {})).toThrow('requires i247.yaml');
  const legacy = scenario();
  fs.writeFileSync(legacy.store, 'root: /bad\n');
  expect(() => configFile.loadConfig(legacy.file)).toThrow('Not an operational key');
  fs.writeFileSync(legacy.store, '[]');
  expect(() => configFile.loadConfig(legacy.file)).toThrow();
});

it('reads paginated repository variables with the shared transport', () => {
  const s = scenario('github-variables');
  vi.mocked(githubExec).mockReturnValue('');
  expect(configFile.loadConfig(s.file).ci.runners).toBe(1);
  vi.mocked(githubExec).mockReturnValue([{ name: 'I247_CI_RUNNERS', value: '4' }, { name: 'CI_RUNS_ON', value: 'ignored' }].map(row => JSON.stringify(row)).join('\n'));
  expect(configFile.loadConfig(s.file).ci.runners).toBe(4);
  vi.mocked(githubExec).mockReturnValue('{"name":"I247_ROOT","value":"/bad"}');
  expect(() => configFile.loadConfig(s.file)).toThrow('Unknown operational variable');
  delete s.config.githubReadiness;
  expect(() => store.readOperational(s.config, 'example', s.file)).toThrow('requires githubReadiness');
});

it('handles missing stores, no store and unsafe paths', () => {
  const s = scenario();
  expect(store.readOperational(s.config, 'example', s.file)).toEqual({});
  s.config.operational = { driver: 'file', path: join(s.config.root, 'tracked.yaml') };
  expect(() => store.readOperational(s.config, 'example', s.file)).toThrow('must be outside');
  delete s.config.operational;
  expect(store.readOperational(s.config, 'example', s.file)).toEqual({});
});

function expectInvalidOverride(config: ReturnType<typeof configuration>, values: Parameters<typeof policy.applyOperational>[2]) {
  expect(() => policy.applyOperational(config, 'example', values)).toThrow();
}

it('validates the illustrative example and discovers configured throttle keys', async () => {
  const { readTrackedConfig } = await import('../../src/config/tracked-config.js');
  const config = readTrackedConfig('i247.bootstrap.yaml');
  const values = policy.operationalValues(config, 'example');
  expect(values['capacity.throttle.providers.codex.spendCredits']).toBe(false);
  expect(Object.keys(values)).toContain('capacity.throttle.github.core.thresholds');
  expectInvalidOverride(config, { 'capacity.throttle.providers.codex.windows': [] });
});

it('sets and refuses through the GitHub CLI driver before any mutation, with JSON source output', async () => {
  const s = operationalFixture.desiredScenario();
  const output: string[] = [];
  vi.mocked(githubExec).mockReturnValue('');
  const run = (key: string, value: string) => runCli(['config', 'set', '--config', s.file,
    '--role', 'supervisor', '--session', 'actual', '--key', key, '--value', value, '--format', 'json'], text => output.push(text));
  for (const [key, value] of [['root', '/bad'], ['ci.runners', '-1']]) {
    vi.mocked(githubExec).mockClear();
    expect(() => run(key, value)).toThrow();
    expect(vi.mocked(githubExec).mock.calls.every(call => !call[1].includes('--method'))).toBe(true);
  }
  await run('ci.runners', '7');
  expect(operationalFixture.readOperationalValues(output.pop()!).find(row => row.key === 'ci.runners')).toEqual({ key: 'ci.runners', value: 7, source: 'desired-config' });
  vi.mocked(githubExec).mockReturnValue('{"name":"I247_CI_RUNNERS","value":"7"}');
  expect(configFile.loadConfig(s.file).ci.runners).toBe(7);
  vi.mocked(githubExec).mockImplementation(() => { throw new Error('legacy transport unavailable'); });
  expect(configFile.loadConfig(s.file).ci.runners).toBe(7);
});

it('keeps one policy snapshot within an invocation and refreshes on the next invocation', () => {
  const s = scenario();
  configFile.withConfigSnapshot(() => {
    expect(configFile.loadConfig(s.file).ci.runners).toBe(1);
    fs.writeFileSync(s.store, 'ci.runners: 8\n');
    const copy = configFile.loadConfig(s.file);
    expect(copy.ci.runners).toBe(1);
    copy.ci.runners = 99;
    expect(configFile.loadConfig(s.file).ci.runners).toBe(1);
  });
  expect(configFile.withConfigSnapshot(() => configFile.loadConfig(s.file)).ci.runners).toBe(8);
});

it('retains shared transport refusals and reports unavailable operational reads', async () => {
  const s = scenario('github-variables');
  const { VerbRefusal } = await import('../../src/model/verb-refusal.js');
  const failure = new VerbRefusal('retry the same command');
  vi.mocked(githubExec).mockClear().mockImplementation(() => { throw failure; });
  expect(() => store.readOperational(s.config, 'example', s.file)).toThrow(failure);
  expect(githubExec).toHaveBeenCalledTimes(1);
  vi.mocked(githubExec).mockClear().mockImplementation(() => { throw new Error('controlled unavailable transport'); });
  expect(() => store.readOperational(s.config, 'example', s.file)).toThrow('Operational GitHub store unavailable');
  expect(githubExec).toHaveBeenCalledTimes(1);
});

it('uses only ignored .state files within a project and rejects a tracked state file', async () => {
  const s = scenario();
  const { execFileSync } = await import('node:child_process');
  s.config.root = s.temp.path;
  s.config.operational = { driver: 'file', path: '.state/overlay.yaml' };
  execFileSync('git', ['init', '--quiet', s.temp.path]);
  fs.writeFileSync(join(s.temp.path, '.gitignore'), '.state/\n');
  expect(store.readOperational(s.config, 'example', s.file)).toEqual({});
  fs.mkdirSync(join(s.temp.path, '.state'));
  fs.writeFileSync(join(s.temp.path, '.state/overlay.yaml'), 'ci.runners: 2\n');
  expect(store.readOperational(s.config, 'example', s.file)).toEqual({ 'ci.runners': 2 });
  execFileSync('git', ['-C', s.temp.path, 'add', '--force', '.state/overlay.yaml']);
  expect(() => store.readOperational(s.config, 'example', s.file)).toThrow('must be outside');
});

it('supports a file-only project without GitHub readiness', async () => {
  const s = operationalFixture.desiredScenario();
  delete s.config.githubReadiness;
  fs.writeFileSync(s.file, yaml.stringify(s.config));
  await runCli(['config', 'set', '--config', s.file, '--role', 'coordinator', '--session', 'actual', '--key', 'ci.runners', '--value', '2'], () => {});
  expect(configFile.loadConfig(s.file).ci.runners).toBe(2);
});

it('refreshes actual throttle admission decisions after a desired configuration update', async () => {
  const s = operationalFixture.desiredScenario();
  const fixture = await import('../fixtures/throttle-fixture.js');
  const { throttleBuckets } = await import('../../src/throttle/observation.js');
  const { evaluateThrottle } = await import('../../src/throttle/evaluate.js');
  s.config.capacity.throttle = fixture.throttlePolicy();
  fs.writeFileSync(s.file, yaml.stringify(s.config));
  vi.mocked(githubExec).mockReturnValue('');
  const admission = () => {
    const effective = configFile.loadConfig(s.file);
    return evaluateThrottle(throttleBuckets(effective.capacity.throttle!, fixture.throttleSnapshot(1), 300000, fixture.throttleNow), [], fixture.throttleNow);
  };
  expect(admission().mode).toBe('stop');
  s.config.state.directory = join(s.temp.path, 'managed');
  fs.writeFileSync(s.file, yaml.stringify(s.config));
  coreStore(s.config).initialize();
  const key = 'capacity.throttle.providers.codex.spendCredits';
  await runCli(['config', 'set', '--config', s.file, '--role', 'coordinator', '--session', 'actual', '--key', key, '--value', 'true'], () => {});
  vi.mocked(githubExec).mockReturnValue('{"name":"I247_CAPACITY_THROTTLE_PROVIDERS_CODEX_SPENDCREDITS","value":"true"}');
  expect(admission().mode).toBe('normal');
});

it('updates both operational routing keys and reports tracked and file sources through config show', async () => {
  const s = operationalFixture.desiredScenario();
  const tracked = fs.readFileSync(s.file, 'utf8');
  let output = '';
  const invoke = (verb: string, flags: string[] = []) => runCli([
    'config', verb, '--config', s.file, '--format', 'json', ...flags,
  ], text => { output = text; });
  const keys = ['supervisor.threadId', 'deliveryAuthority.threadId'];
  await invoke('show');
  for (const key of keys) expect(operationalFixture.readOperationalValues(output)).toContainEqual(expect.objectContaining({ key, source: 'desired-config' }));
  for (const key of keys) {
    await invoke('set', ['--role', 'supervisor', '--session', 'actual', '--key', key, '--value', 'mcp:launch:next-supervisor']);
    await invoke('show');
    expect(operationalFixture.readOperationalValues(output)).toContainEqual({ key, value: 'mcp:launch:next-supervisor', source: 'desired-config' });
  }
  expect(fs.readFileSync(s.file, 'utf8')).not.toBe(tracked);
  const effective = configFile.loadConfig(s.file);
  expect(effective.supervisor!.threadId).toBe('mcp:launch:next-supervisor');
  expect(effective.deliveryAuthority!.threadId).toBe('mcp:launch:next-supervisor');
});

it('persists supervisor policy overrides and refreshes the rendered briefing without tracked writes', async () => {
  const s = operationalFixture.desiredScenario();
  const { startupContext } = await import('../../src/bootstrap/bootstrap.js');
  const { renderBriefingDetails: renderBriefing } = await import('../../src/bootstrap/render-briefing.js');
  const tracked = fs.readFileSync(s.file, 'utf8');
  for (const [key, value] of [['tasks.maxActive', '3'], ['supervision.featureFreeze', 'true']]) {
    await runCli(['config', 'set', '--config', s.file, '--role', 'supervisor',
      '--session', 'actual', '--key', key, '--value', value], () => {});
  }
  const effective = configFile.loadConfig(s.file);
  expect(effective.tasks.maxActive).toBe(3);
  expect(effective.supervision).toEqual({ featureFreeze: true });
  const text = renderBriefing(startupContext(effective, 'supervisor', 'example'));
  expect(text).toContain('supervision.maxActiveImplementers: 3');
  expect(text).toContain('supervision.featureFreeze: true');
  expect(fs.readFileSync(s.file, 'utf8')).not.toBe(tracked);
});

it('switches delivery strategy and cap through desired configuration without a PR', async () => {
  const s = operationalFixture.desiredScenario();
  const tracked = trackedDelivery.parse(yaml.parse(fs.readFileSync(s.file, 'utf8')));
  tracked.delivery = { ...tracked.delivery, batch: { max: 3 } };
  fs.writeFileSync(s.file, yaml.stringify(tracked));
  s.config.state.directory = join(s.temp.path, 'managed');
  tracked.state = s.config.state; fs.writeFileSync(s.file, yaml.stringify(tracked));
  coreStore(s.config).initialize();
  const set = (key: string, value: string) => runCli(['config', 'set', '--config', s.file, '--role', 'coordinator',
    '--session', 'actual', '--key', key, '--value', value], () => {});
  await set('delivery.strategy', 'serial'); await set('delivery.batch.max', '1');
  expect(configFile.loadConfig(s.file).delivery).toMatchObject({ strategy: 'serial', batch: { max: 1 } });
  let output = '';
  await runCli(['config', 'show', '--config', s.file, '--format', 'json'], text => { output = text; });
  expect(JSON.parse(output) as unknown).toHaveProperty('delivery', { strategy: 'serial', targetBranch: ':default', batchMax: 1, configuredBatchMax: 1 });
  await set('delivery.strategy', 'batch'); await set('delivery.batch.max', '3');
  expect(configFile.loadConfig(s.file).delivery).toMatchObject({ strategy: 'batch', batch: { max: 3 } });
  await runCli(['config', 'show', '--config', s.file, '--format', 'json'], text => { output = text; });
  expect(JSON.parse(output) as unknown).toHaveProperty('delivery', { strategy: 'batch', targetBranch: ':default', batchMax: 3, configuredBatchMax: 3 });
});

it('uses the operational capability with renamed roles and refuses revoked authority before a write', async () => {
  const s = operationalFixture.desiredScenario();
  roleFixture.renameRoles(s.config);
  fs.writeFileSync(s.file, yaml.stringify(s.config));
  const invoke = () => runCli(['config', 'set', '--config', s.file, '--role', 'steward', '--session', 'bound', '--key', 'ci.runners', '--value', '3'], () => {});
  await invoke();
  expect(configFile.loadConfig(s.file).ci.runners).toBe(3);
  const before = fs.readFileSync(s.file, 'utf8');
  s.config.roles.steward.permissions = ['github.update'];
  fs.writeFileSync(s.file, yaml.stringify(s.config));
  expect(invoke).toThrow('Forbidden: config.operational');
  expect(configFile.loadConfig(s.file).ci.runners).toBe(1);
  expect(before).toContain('runners: 3');
});

it('allows a host command override only when scheduling is configured', () => {
  const config = configuration();
  config.scheduling = { command: ['t3'], threads: {}, schedules: {}, alias: '[test]' };
  expect(policy.operationalValues(config, 'example')['scheduling.command']).toEqual(['t3']);
  const overridden = policy.applyOperational(config, 'example', { 'scheduling.command': ['/opt/custom/t3', '--profile', 'factory'] });
  expect(overridden.scheduling!.command).toEqual(['/opt/custom/t3', '--profile', 'factory']);
  expect(config.scheduling.command).toEqual(['t3']);
  expectInvalidOverride(config, { 'scheduling.command': [] });
});

it('sets scheduling command auto and refuses invalid argv without a write', async () => {
  const s = operationalFixture.desiredScenario();
  fs.writeFileSync(s.file, yaml.stringify({ ...s.config, scheduling: { command: ['/opt/t3', '--profile', 'factory'], schedules: {} } }));
  const set = (value: string) => runCli(['config', 'set', '--config', s.file, '--role', 'coordinator', '--session', 'actual',
    '--key', 'scheduling.command', '--value', value], () => {});
  await set('auto');
  expect(configFile.loadConfig(s.file).scheduling?.command).toEqual(['t3']);
  const saved = fs.readFileSync(s.file, 'utf8');
  expect(saved).toContain('command: auto');
  expect(() => set('[]')).toThrow();
  expect(fs.readFileSync(s.file, 'utf8')).toBe(saved);
});

it('edits desired stalled thresholds for the supervisor', async () => {
  const s = operationalFixture.desiredScenario();
  s.config.tasks.stall = { afterHours: 6, ownReturns: 3, externalReturns: 3 };
  fs.writeFileSync(s.file, yaml.stringify(s.config));
  const tracked = fs.readFileSync(s.file, 'utf8');
  for (const key of ['tasks.stall.afterHours', 'tasks.stall.ownReturns', 'tasks.stall.externalReturns']) {
    await runCli(['config', 'set', '--config', s.file, '--role', 'supervisor',
      '--session', 'actual', '--key', key, '--value', '2'], () => {});
  }
  expect(configFile.loadConfig(s.file).tasks.stall).toEqual({ afterHours: 2, ownReturns: 2, externalReturns: 2 });
  expect(fs.readFileSync(s.file, 'utf8')).not.toBe(tracked);
});
