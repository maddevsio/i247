import './mocks.js';
import { expect, it, vi } from 'vitest';
import * as bindings from '../../../src/config/state/bindings.js';
import * as orcaInventory from '../../../src/ade/orca/agent-inventory.js';
import { asymmetric } from '../../fixtures/assertions/asymmetric.js';
import { adeCapacity, t3CapacityInventory } from '../../../src/capacity/ade-snapshot.js';
import { failedQuota, observedQuota, quotaWindow } from '../../../src/capacity/quota.js';
import { check, fixture, github } from './fixture.js';

it('reports distinct T3 instance quota, source, and observation age in both binding formats', async () => {
  const config = fixture('work-instance');
  config.profiles.backup = { provider: 'backup-instance', model: 'model' };
  config.profiles.unavailable = { provider: 'unavailable-instance', model: 'model' };
  config.roles.implementer.candidates = ['backup', 'unavailable'];
  github(config);
  delete config.capacitySource;
  const observedAt = '2026-11-10T12:00:00.000Z';
  const product = (account: string, used: number) => ({
    product: 'codex' as const, scope: { host: 'fixture-environment', account },
    quota: { ...observedQuota('t3.provider_snapshot', [{ windows: [quotaWindow(300, used, null)] }], null),
      observed_at: observedAt, age_seconds: 12 },
  });
  vi.mocked(t3CapacityInventory).mockReturnValue({ environmentId: 'fixture-environment', complete: true,
    providers: ['work-instance', 'backup-instance', 'unavailable-instance'].map(instanceId => ({
      instanceId, driver: 'codex', enabled: true, installed: true, auth: { status: 'authenticated' }, models: [{ slug: 'model' }],
    })) });
  vi.mocked(adeCapacity).mockResolvedValue({
    source: 'ade', ade: 't3', status: 'available', reason: null, observed_at: observedAt, freshness: 'fresh',
    cached: false, products: [product('work-instance', 100), product('backup-instance', 15), {
      product: 'codex', scope: { host: 'fixture-environment', account: 'unavailable-instance' }, quota: failedQuota('timeout'),
    }],
  });
  const result: unknown = JSON.parse(await check(config));
  expect(result).toHaveProperty('bindings', expect.arrayContaining([
    expect.objectContaining({ kind: 'quota', path: 'roles.implementer.profile', remainingPercent: 0, reason: 'quota_exhausted' }),
    expect.objectContaining({ kind: 'quota', path: 'roles.implementer.candidates[0]', remainingPercent: 85,
      source: 't3.provider_snapshot', observedAt, ageSeconds: 12 }),
    expect.objectContaining({ kind: 'quota', path: 'roles.implementer.candidates[1]', status: 'unknown', detail: 'timeout' }),
  ]));
  expect(await check(config, 'text')).toContain('Quota: 5h 85% left · snapshot 12 s ago');
});

it('shows only native applicable Antigravity quota for a matching prospective Orca profile', async () => {
  const config = fixture('antigravity');
  config.profiles.chosen.model = 'gemini-pro';
  config.profiles.other = { provider: 'antigravity', model: 'unclassified' };
  config.roles.implementer.candidates = ['other'];
  github(config);
  const sessionId = 'native-parent';
  const original = bindings.resolveBinding;
  vi.spyOn(bindings, 'resolveBinding').mockImplementation((project, role) => {
    const bound = original(project, role);
    return role === 'coordinator' ? { ...bound, session: { backend: 'orca', surface: 'chat', sessionId } } : bound;
  });
  const quota = observedQuota('orca.account_list', [{ windows: [
    quotaWindow(10080, 100, null), { ...quotaWindow(300, 25, null), group: 'Gemini' },
  ] }], null);
  vi.mocked(adeCapacity).mockResolvedValue({
    source: 'ade', ade: 'orca', caller_session: sessionId, status: 'available', reason: null,
    observed_at: quota.observed_at, freshness: 'fresh', cached: false,
    products: [{ product: 'antigravity', scope: { host: 'local', account: 'agy-account', selected_for_launch: true }, quota }],
  });
  const result: unknown = JSON.parse(await check(config));
  expect(result).toHaveProperty('bindings', expect.arrayContaining([
    expect.objectContaining({ kind: 'quota', path: 'roles.implementer.profile', remainingPercent: 75 }),
    expect.objectContaining({ kind: 'quota', path: 'roles.implementer.candidates[0]', status: 'unknown' }),
  ]));
});

it.each([
  { auth: 'authenticated' as const, models: ['other'], complete: true, status: 'incompatible', reason: 'model_missing', catalogStatus: 'missing' },
  { auth: 'unauthenticated' as const, models: ['model'], complete: true, status: 'incompatible', reason: 'account_inaccessible', catalogStatus: 'confirmed' },
  { auth: 'authenticated' as const, models: ['other'], complete: false, status: 'unknown', reason: 'profile_available', catalogStatus: 'unknown' },
  { auth: 'authenticated' as const, models: ['model'], complete: true, status: 'confirmed', reason: 'profile_available', catalogStatus: 'confirmed' },
])('reports Orca profile status $status with $reason and a $catalogStatus catalog', async ({ auth, models, complete, ...expected }) => {
  const config = fixture('codex');
  github(config);
  const catalog = vi.spyOn(orcaInventory, 'observeOrcaModelCatalog').mockReturnValue({ models, complete });
  vi.mocked(adeCapacity).mockResolvedValue({
    source: 'ade', ade: 'orca', status: 'unknown', reason: null,
    observed_at: null, freshness: 'unknown', cached: false,
    products: [{ product: 'codex', scope: { host: 'fixture', account: 'work', selected_for_launch: true },
      account_status: auth, quota: failedQuota('quota_unavailable_for_account') }],
  });
  const result: unknown = JSON.parse(await check(config, 'json', ['--ade', 'orca']));
  expect(result).toHaveProperty('bindings', asymmetric.arrayContaining([
    asymmetric.objectContaining({ kind: 'profile', path: 'roles.implementer.profile', account: 'work', accountStatus: auth, ...expected }),
    asymmetric.objectContaining({ kind: 'quota', path: 'roles.implementer.profile', status: 'unknown' }),
  ]));
  expect(catalog).toHaveBeenCalledExactlyOnceWith('codex');
});

it('confirms four Claude alias bindings and keeps quota unknown for a signed-in instance without telemetry', async () => {
  const config = fixture('claude');
  config.profiles.chosen.effort = 'medium';
  github(config);
  const provider = { instanceId: 'team-a', driver: 'claudeAgent', enabled: true, installed: true, auth: { status: 'authenticated' as const },
    models: [{ slug: 'model', capabilities: { optionDescriptors: [
      { id: 'effort', type: 'select' as const, options: [{ id: 'medium' }] },
    ] } }] };
  const inventory = { environmentId: 'fixture', complete: true, providers: [provider] };
  vi.mocked(t3CapacityInventory).mockReturnValue(inventory);
  vi.mocked(adeCapacity).mockResolvedValue({
    ade: 't3', source: 'ade', status: 'unknown', reason: null,
    freshness: 'unknown', cached: false, observed_at: null, products: [],
  });
  const result = JSON.parse(await check(config, 'json', ['--ade', 't3'])) as { valid: boolean; bindings: { kind: string; status: string }[] };
  const profiles = result.bindings.filter(row => row.kind === 'profile');
  expect(profiles).toHaveLength(Object.keys(config.roles).length);
  for (const row of profiles) expect(row).toMatchObject({ status: 'confirmed', account: 'team-a' });
  expect(result.bindings.filter(row => row.kind === 'quota').every(row => row.status === 'unknown')).toBe(true);

  vi.mocked(t3CapacityInventory).mockReturnValue({ ...inventory, providers: [provider, { ...provider, instanceId: 'team-b' }] });
  expect(await check(config, 'text', ['--ade', 't3'])).toContain('Observed IDs: team-a, team-b.');
  config.profiles.chosen.provider = 'team-a';
  expect(await check(config, 'text', ['--ade', 't3'])).toContain('Account: team-a · signed in');

  config.profiles.chosen.effort = 'max';
  expect(await check(config, 'text', ['--ade', 't3'])).toContain('Select a supported value (medium)');
  vi.mocked(t3CapacityInventory).mockReturnValue({ ...inventory, providers: [{ ...provider, models: [{ slug: 'model' }] }] });
  expect(await check(config, 'text', ['--ade', 't3'])).toContain('Inspect the complete option catalog');
  vi.mocked(t3CapacityInventory).mockReturnValue({ ...inventory, providers: [{ ...provider, models: [] }] });
  expect(await check(config, 'text', ['--ade', 't3'])).toContain('Inspect model model on T3 instance team-a');
});

it('distinguishes signed-out, unknown auth and a missing model in T3 binding diagnostics', async () => {
  const config = fixture('team-a');
  github(config);
  vi.mocked(adeCapacity).mockResolvedValue({ ade: 't3', source: 'ade', status: 'unknown', reason: null,
    freshness: 'unknown', cached: false, observed_at: null, products: [] });
  const provider = { instanceId: 'team-a', driver: 'claudeAgent', enabled: true, installed: true, models: [{ slug: 'other' }] };
  const checkAccount = (authStatus: 'authenticated' | 'unknown' | 'unauthenticated') => {
    vi.mocked(t3CapacityInventory).mockReturnValue({ environmentId: 'fixture', complete: true, providers: [
      { ...provider, auth: { status: authStatus } }, { ...provider, instanceId: 'team-b', auth: { status: 'authenticated' } },
    ] });
    return check(config, 'text', ['--ade', 't3']);
  };
  expect(await checkAccount('unauthenticated')).toContain('Sign in to T3 instance team-a and retry');
  expect(await checkAccount('unknown')).toContain('unknown · account_unverified');
  expect(await checkAccount('authenticated')).toContain('incompatible · model_missing');
});
