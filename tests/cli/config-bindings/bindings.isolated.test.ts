import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runCli } from '../../../src/cli/cli.js';
import { githubExec } from '../../../src/github/process.js';
import { isReadOnlyCapacity } from '../../../src/capacity/observation-mode.js';
import { builtinCapacity } from '../../../src/capacity/native.js';
import { observeCodexAccount } from '../../../src/capacity/codex-account.js';
import { failedQuota, observedQuota, quotaWindow } from '../../../src/capacity/quota.js';
import { taskFieldsDriver } from '../../../src/task-fields/driver.js';
import { configuration } from '../../fixtures/config-fixture.js';
import { temporaryDirectory } from '../../fixtures/temp-directory.js';
import { configuredLabels } from '../../../src/bootstrap/config-labels.js';

vi.mock('../../../src/github/process.js', () => ({ githubExec: vi.fn() }));
vi.mock('../../../src/capacity/native.js', () => ({ builtinCapacity: vi.fn() }));
vi.mock('../../../src/capacity/codex-account.js', () => ({ observeCodexAccount: vi.fn() }));

const sha = 'a'.repeat(40);
const trunk = { name: 'trunk', target: { oid: sha } };
const dev = { name: 'dev', target: { oid: sha } };
const priority = { id: 'priority', options: [{ id: 'urgent', name: 'Urgent' }] };
let directory: ReturnType<typeof temporaryDirectory>;
let exitCode: typeof process.exitCode;

beforeEach(() => {
  directory = temporaryDirectory('config-bindings-');
  exitCode = process.exitCode;
  process.exitCode = 0;
  vi.mocked(observeCodexAccount).mockResolvedValue({ status: 'confirmed', reason: 'profile_available', models: ['model'], catalogComplete: true });
  providerQuotas(failedQuota('timeout'), failedQuota('credential_changed'));
  vi.spyOn(taskFieldsDriver(), 'catalog').mockReturnValue({ field: priority, types: [] });
});

afterEach(() => {
  process.exitCode = exitCode;
  directory.remove();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

function providerQuotas(codex: ReturnType<typeof failedQuota>, claude: ReturnType<typeof failedQuota>) {
  vi.mocked(builtinCapacity).mockImplementation(async () => {
    expect(isReadOnlyCapacity()).toBe(true);
    return {
    status: 'available', source: 'builtin', reason: null, observed_at: null, freshness: 'fresh', cached: false,
    products: [{ product: 'codex', quota: codex }, { product: 'claude', quota: claude }],
    };
  });
}

function fixture(provider = 'codex') {
  const config = configuration();
  config.profiles = { chosen: { provider, model: 'model' } };
  Object.values(config.roles).forEach(role => {
    role.profile = 'chosen';
    delete role.candidates;
  });
  config.priorities = [{ name: 'critical', option: 'Urgent' }];
  return config;
}

function github(config: ReturnType<typeof fixture>, branch: typeof dev | null = dev, labels = [...configuredLabels(config).keys()], fallback: typeof trunk | null = trunk) {
  vi.mocked(githubExec).mockImplementation((_command, args) => {
    if (args[1] === 'graphql') return JSON.stringify({ data: { repository: { defaultBranchRef: branch, fallback } } });
    expect(args).toEqual(['api', expect.stringMatching(/\/labels\?per_page=100&page=1$/)]);
    return JSON.stringify(labels.map(name => ({ name })));
  });
}

async function check(config: ReturnType<typeof fixture> | string, format = 'json') {
  const path = join(directory.path, 'config.yaml');
  writeFileSync(path, typeof config === 'string' ? config : JSON.stringify(config));
  const output: string[] = [];
  await runCli(['config', 'check', '--bindings', '--config', path, '--format', format], chunk => output.push(chunk));
  return output.join('');
}

it.each(['delivery: [', 'delivery:\n  targetBranch: [dev]'])('stops before external calls for invalid local input', async source => {
  const input = source.endsWith('[dev]') ? JSON.stringify({ ...fixture(), delivery: { targetBranch: ['dev'] } }) : source;
  const result: unknown = JSON.parse(await check(input));
  expect(result).toMatchObject({ valid: false, problems: [{ path: source.endsWith('[dev]') ? 'delivery.targetBranch' : '$' }] });
  expect(result).not.toHaveProperty('bindings');
  expect(process.exitCode).toBe(2);
  expect(githubExec).not.toHaveBeenCalled();
  expect(builtinCapacity).not.toHaveBeenCalled();
});

it('confirms configured branch, labels and Priority while Codex quota is unknown', async () => {
  const config = fixture();
  config.delivery.targetBranch = 'dev';
  github(config);
  const result: unknown = JSON.parse(await check(config));
  expect(result).toMatchObject({ valid: true, problems: [], bindings: expect.arrayContaining([
    expect.objectContaining({ kind: 'branch', status: 'confirmed', resolvedBranch: 'dev', source: 'configured' }),
    expect.objectContaining({ kind: 'label', status: 'confirmed' }),
    expect.objectContaining({ kind: 'priority', status: 'confirmed', options: ['Urgent'] }),
    expect.objectContaining({ kind: 'profile', status: 'confirmed' }),
    expect.objectContaining({ kind: 'quota', status: 'unknown', reason: 'quota_unavailable', detail: 'timeout' }),
  ]) as unknown });
  expect(process.exitCode).toBe(0);
  const text = await check(config, 'text');
  expect(text.match(/delivery\.targetBranch/g)).toEqual(['delivery.targetBranch']);
  expect(text).toContain('delivery.targetBranch (dev, configured): confirmed · branch_confirmed\n');
  expect(text).toContain(`Labels confirmed: ${configuredLabels(config).size}\n`);
  expect(text).toContain('Priority options confirmed: 1\n');
  expect(text).not.toMatch(/label_confirmed|priority_confirmed/);
  expect(text).toContain('  Provider: codex. Model: model. Model catalog: confirmed.\n');
  expect(text.match(/roles\.supervisor\.profile/g)).toEqual(['roles.supervisor.profile']);
  expect(text).toContain('  Quota unknown: timeout.\n');
  expect(text).not.toContain('%');
  expect(text).not.toMatch(/[{}]/);
});

it('includes available Priority options, missing labels and branch proposal with disabled Claude', async () => {
  const config = fixture('claude');
  config.delivery.targetBranch = 'dev';
  config.priorities = [{ name: 'critical', option: 'Critical' }];
  github(config, null, [...configuredLabels(config).keys()].slice(0, 1));
  providerQuotas(failedQuota('timeout'), failedQuota('account_disabled'));
  const result: unknown = JSON.parse(await check(config));
  expect(result).toHaveProperty('bindings', expect.arrayContaining([{
    kind: 'quota', path: 'roles.supervisor.profile', value: 'chosen',
    status: 'unknown', reason: 'quota_unavailable', detail: 'account_disabled',
  }]));
  expect(result).toMatchObject({ valid: false, bindings: expect.arrayContaining([
    expect.objectContaining({ kind: 'branch', status: 'missing', reason: 'branch_missing', suggestedBase: { branch: 'trunk', sha } }),
    expect.objectContaining({ kind: 'label', status: 'missing' }),
    expect.objectContaining({ kind: 'priority', status: 'missing', options: ['Urgent'] }),
    expect.objectContaining({ kind: 'profile', status: 'incompatible', reason: 'account_disabled' }),
  ]) as unknown });
  expect(process.exitCode).toBe(2);
  const text = await check(config, 'text');
  expect(text).toContain(`delivery.targetBranch (dev, configured): missing · branch_missing\n  Create from trunk at ${sha}.\n`);
  expect(text).toContain('Labels confirmed: 1\n');
  expect(text).toMatch(/^.+ \(.+\): missing · label_missing$/m);
  expect(text.match(/\bCritical\b/g)).toEqual(['Critical']);
  expect(text.match(/Available options: Urgent/g)).toEqual(['Available options: Urgent']);
  expect(text).toContain([
    'roles.supervisor.profile (chosen): incompatible · account_disabled',
    '  Provider: claude. Model: model. Model catalog: unknown.',
    '  Quota unknown.',
    '',
  ].join('\n'));
  expect(text).not.toContain('Quota unknown: account_disabled');
  expect(text).not.toMatch(/[{}]/);
  expect(process.exitCode).toBe(2);
});

it('distinguishes a disabled role with an allowed replacement from one that still needs a decision', async () => {
  const config = fixture('claude');
  config.profiles.replacement = { provider: 'codex', model: 'model' };
  config.roles.supervisor.candidates = ['replacement'];
  github(config);
  providerQuotas(failedQuota('timeout'), failedQuota('account_disabled'));
  const result: unknown = JSON.parse(await check(config));
  expect(result).toMatchObject({ valid: false, bindings: expect.arrayContaining([
    expect.objectContaining({ path: 'roles.supervisor.profile', reason: 'account_disabled' }),
    expect.objectContaining({ path: 'roles.supervisor.candidates[0]', kind: 'profile', status: 'confirmed', required: false }),
    expect.objectContaining({ path: 'roles.supervisor.candidates[0]', kind: 'quota', status: 'unknown', detail: 'timeout' }),
    expect.objectContaining({ path: 'roles.coordinator.profile', reason: 'account_disabled' }),
  ]) as unknown });
  expect(result).not.toMatchObject({ bindings: expect.arrayContaining([
    expect.objectContaining({ path: 'roles.coordinator.candidates[0]' }),
  ]) as unknown });
  config.roles.supervisor.profile = 'replacement';
  const revised: unknown = JSON.parse(await check(config));
  expect(revised).toMatchObject({ valid: false, bindings: expect.arrayContaining([
    expect.objectContaining({ path: 'roles.supervisor.profile', kind: 'profile', status: 'confirmed' }),
    expect.objectContaining({ path: 'roles.coordinator.profile', reason: 'account_disabled' }),
  ]) as unknown });
});

it('reports timeouts as unknown and keeps confirmed exhausted quota', async () => {
  const config = fixture();
  config.tasks.driver = 'labels';
  vi.mocked(githubExec).mockImplementation(() => { throw new Error('timeout'); });
  const quota = observedQuota('codex.app_server.account_rate_limits_read', [{ windows: [quotaWindow(60, 100, null)] }], false);
  providerQuotas(quota, failedQuota('timeout'));
  const result: unknown = JSON.parse(await check(config));
  expect(result).toMatchObject({ valid: false, bindings: expect.arrayContaining([
    expect.objectContaining({ kind: 'branch', status: 'unknown', reason: 'github_unavailable' }),
    expect.objectContaining({ kind: 'label', status: 'unknown' }),
    expect.objectContaining({ kind: 'quota', status: 'confirmed', remainingPercent: 0, reason: 'quota_exhausted' }),
  ]) as unknown });
  expect(process.exitCode).toBe(3);
  expect(taskFieldsDriver().catalog).not.toHaveBeenCalled();
  expect(await check(config, 'text')).toContain('  Quota: 0% remaining.\n');
  expect(process.exitCode).toBe(3);
});

it('reports an unborn default and still observes profiles in a draft without Git metadata', async () => {
  const config = fixture();
  github(config, null);
  const result: unknown = JSON.parse(await check(config));
  expect(result).toMatchObject({ valid: false, bindings: expect.arrayContaining([
    expect.objectContaining({ kind: 'branch', status: 'missing', reason: 'first_commit_required', source: 'github-default' }),
    expect.objectContaining({ kind: 'profile', status: 'confirmed' }),
  ]) as unknown });
  expect(process.exitCode).toBe(2);
  expect(() => runCli(['config', 'check', '--native'], () => {})).toThrow("Unknown option '--native'");
});

it('keeps an absent named branch distinct from an unavailable fallback and an ambiguous Priority value', async () => {
  const config = fixture();
  config.delivery.targetBranch = 'dev';
  github(config, null, [], null);
  vi.mocked(taskFieldsDriver().catalog).mockReturnValue({
    field: { id: 'priority', options: [priority.options[0], { id: 'other', name: 'Urgent' }] }, types: [],
  });
  const result: unknown = JSON.parse(await check(config));
  expect(result).toHaveProperty('bindings.0', {
    kind: 'branch', path: 'delivery.targetBranch', value: 'dev', source: 'configured', status: 'missing',
    reason: 'branch_missing', resolvedBranch: 'dev',
  });
  expect(JSON.stringify(result)).toContain('priority_ambiguous');
});

it.each([
  ['Native single-select Priority field missing or ambiguous; ask the organization admin', 'priority_field_missing_or_ambiguous', 2],
  ['timeout', 'github_unavailable', 3],
])('retains independent observations when the Priority catalog fails (%s)', async (message, reason, code) => {
  const config = fixture();
  github(config, trunk);
  vi.mocked(taskFieldsDriver().catalog).mockImplementation(() => { throw new Error(message); });
  const result = await check(config);
  expect(result).toContain(reason);
  expect(result).toContain('branch_confirmed');
  expect(result).toContain('profile_available');
  expect(process.exitCode).toBe(code);
});

it('reports an invalid native Priority mapping alongside other checks', async () => {
  const config = fixture();
  config.priorities = ['custom'];
  github(config, trunk);
  const result = await check(config);
  expect(result).toContain('priority_mapping_invalid');
  expect(result).toContain('profile_available');
  expect(process.exitCode).toBe(2);
});

it.each([
  [true, 'model_missing', 2],
  [false, 'profile_available', 0],
])('distinguishes an absent model from an incomplete catalog (%s)', async (catalogComplete, reason, code) => {
  const config = fixture();
  github(config, trunk);
  vi.mocked(observeCodexAccount).mockResolvedValue({ status: 'confirmed', reason: 'profile_available', models: [], catalogComplete });
  expect(await check(config)).toContain(reason);
  expect(process.exitCode).toBe(code);
  const text = await check(config, 'text');
  expect(text).toContain('delivery.targetBranch (trunk, github-default): confirmed · branch_confirmed\n');
  expect(text).toContain(`Model catalog: ${catalogComplete ? 'missing' : 'unknown'}.`);
});

it('observes configured roles without repository readiness and lists proposed profiles as advisory', async () => {
  const config = fixture();
  delete config.githubReadiness;
  config.profiles.proposed = { provider: 'unobserved', model: 'custom' };
  config.roles.implementer.candidates = ['proposed'];
  vi.mocked(observeCodexAccount).mockResolvedValue({ status: 'confirmed', reason: 'profile_available',
    models: undefined, catalogComplete: false });
  const quota = observedQuota('codex.app_server.account_rate_limits_read', [{ windows: [quotaWindow(60, 20, null)] }], true);
  providerQuotas(quota, failedQuota('timeout'));
  const result: unknown = JSON.parse(await check(config));
  expect(result).toMatchObject({ valid: true, bindings: expect.arrayContaining([
    expect.objectContaining({ kind: 'profile', value: 'proposed', required: false, status: 'unknown' }),
    expect.objectContaining({ kind: 'quota', value: 'chosen', reason: 'quota_observed', remainingPercent: 80 }),
  ]) as unknown });
  expect(githubExec).not.toHaveBeenCalled();
  const text = await check(config, 'text');
  expect(text).toContain('  Quota: 80% remaining.\n');
  expect(text).toContain('  Quota unknown: quota_unavailable.\n');
});

it.each([
  { quota: failedQuota('provider_unauthorized'), reason: 'account_inaccessible', code: 2 },
  { quota: failedQuota('cli_not_found'), reason: 'provider_missing', code: 2 },
  { quota: observedQuota('claude.oauth_usage', [{ windows: [quotaWindow(60, 20, '2000-01-01T00:00:00Z')] }], true),
    reason: 'profile_available', code: 0 },
])('reports $reason from Claude account evidence independently of current quota', async ({ quota, reason, code }) => {
  const config = fixture('claude');
  github(config, trunk);
  providerQuotas(failedQuota('timeout'), quota);
  const result = await check(config);
  expect(result).toContain(reason);
  expect(result).toContain('quota_unavailable');
  expect(process.exitCode).toBe(code);
});
