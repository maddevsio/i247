import { asymmetric } from '../../fixtures/assertions/asymmetric.js';
import { expect, it } from 'vitest';
import { t3LaunchProjection, t3Profile } from '../../../src/ade/t3/profile-settings.js';
import type { T3Inventory } from '../../../src/ade/t3/profile-catalog.js';
import { parseConfig } from '../../../src/config/config.js';

type Provider = T3Inventory['providers'][number];
const role = 'supervisor';
const model = 'claude-opus-5-6';
const profile = { provider: 'claude', model, effort: 'medium' };
const config = parseConfig({ id: 'fixture', version: 1, root: '.', context: {}, t3: { environmentId: 'local' },
  profiles: { control: profile }, roles: { [role]: { profile: 'control', permissions: [] } },
  topology: { entrypoint: role, actors: { [role]: { placement: 'standalone' } } },
});

function choices(id: string, values: string[], role?: string) {
  return { id, role, type: 'select' as const, options: values.map(value => ({ id: value })) };
}

function account(instanceId: string, overrides?: Partial<Provider>): Provider {
  return { instanceId, driver: 'claudeAgent', enabled: true, installed: true, auth: { status: 'authenticated' },
    models: [{ slug: model, capabilities: { optionDescriptors: [choices('effort', ['medium', 'low'])] } }], ...overrides };
}

function resolve(desired: typeof profile & { options?: Record<string, unknown> } = profile, providers = [account('team-a')], state: Partial<T3Inventory> = {}) {
  return t3Profile(config, role, desired, { environmentId: 'local', complete: true, providers, ...state });
}

it('projects alias and exact selections identically and keeps a healthy sibling out of an exact selection', () => {
  const alias = resolve();
  const expected = { instanceId: 'team-a', model, options: { effort: 'medium' } };
  expect(alias.selection).toEqual(expected);
  expect(resolve({ ...profile, provider: 'team-a' }, [account('team-a'), account('team-b')]).selection).toEqual(expected);
  expect(t3LaunchProjection(alias.selection!, 'standalone')).toEqual({ modelSelection: expected });
  expect(t3LaunchProjection(alias.selection!, 'delegate')).toEqual({ target: { providerInstanceId: 'team-a', model, options: expected.options } });
  expect(resolve(profile, [account('team-a'), account('team-b')]).account).toMatchObject({ verdict: 'ambiguous', candidates: ['team-a', 'team-b'] });
  const signedOut = account('team-a', { auth: { status: 'unauthenticated' } });
  expect(resolve({ ...profile, provider: 'team-a' }, [signedOut, account('team-b')])).toMatchObject({
    account: { provider: { instanceId: 'team-a' } }, problems: [{ field: 'auth', source: 'account_signed_out' }],
  });
});

it('distinguishes incomplete inventory, absent instances, exact disabled and unverified auth', () => {
  expect(resolve(profile, [], { complete: false }).account.verdict).toBe('unknown');
  expect(resolve(profile, [], { environmentId: 'elsewhere' }).account.verdict).toBe('unknown');
  expect(resolve(profile, []).account.verdict).toBe('missing');
  expect(resolve(profile, [account('team-a')], { complete: false }).account.verdict).toBe('unknown');
  expect(resolve({ ...profile, provider: 'team-a' }, [account('team-a')], { complete: false }).selection?.instanceId).toBe('team-a');
  expect(resolve(profile, [account('team-a', { enabled: false })]).problems[0].source).toBe('account_disabled');
  expect(resolve(profile, [account('team-a', { installed: false })]).problems[0].source).toBe('provider_not_installed');
  expect(resolve(profile, [account('team-a', { availability: 'unavailable' })]).problems[0].source).toBe('account_unavailable');
  expect(resolve(profile, [account('team-a', { auth: undefined })]).problems[0].source).toBe('account_unverified');
  expect(resolve(profile, [account('team-a'), account('team-a')]).account.verdict).toBe('unknown');
});

it('maps per-model Codex, Kimi and explicit boolean options, and rejects an unsupported Kimi value', () => {
  const astra = { provider: 'codex', model: 'gpt-6.3-astra', effort: 'medium', options: { serviceTier: 'default', toggle: true } };
  const codex = account('codex', { driver: 'codex', models: [{ slug: astra.model, capabilities: { optionDescriptors: [
    choices('reasoningEffort', ['medium']), choices('serviceTier', ['default']), { id: 'toggle', type: 'boolean' },
  ] } }] });
  expect(resolve(astra, [codex]).selection?.options).toEqual({ reasoningEffort: 'medium', serviceTier: 'default', toggle: true });

  const kimi = { provider: 'kimi', model: 'kimi-code/kimi-for-coding', effort: 'high' };
  const acp = account('acpRegistry_kimi_code', { driver: 'acpRegistry', models: [{ slug: kimi.model,
    capabilities: { optionDescriptors: [choices('thinking', ['low', 'high', 'max'], 'reasoning')] } }] });
  expect(resolve(kimi, [acp]).selection?.options).toEqual({ thinking: 'high' });
  expect(resolve({ ...kimi, effort: 'medium' }, [acp]).problems).toMatchObject([{ verdict: 'unsupported',
    next: asymmetric.stringContaining('low, high, max') }]);
});

it('keeps incomplete model evidence unknown and refuses unproven variant semantics and conflicting settings', () => {
  const variant = account('team-a', { models: [{ slug: model, capabilities: { optionDescriptors: [choices('variant', ['medium'])] } }] });
  expect(resolve(profile, [variant]).problems).toMatchObject([{ field: 'effort', verdict: 'unsupported' }]);
  expect(resolve({ ...profile, options: { effort: 'low' } }).problems).toMatchObject([{ field: 'effort', verdict: 'mismatch' }]);
  expect(resolve({ ...profile, options: { nonnative: true } }).problems).toMatchObject([{ field: 'nonnative', verdict: 'unsupported' }]);
  expect(resolve(profile, [account('team-a', { models: [{ slug: model }] })]).problems).toMatchObject([{ field: 'options', verdict: 'unknown' }]);
  expect(resolve({ ...profile, effort: 'medium', model: 'missing' }).problems).toMatchObject([{ field: 'model', verdict: 'missing' }]);
  expect(resolve(profile, [account('team-a', { models: undefined })]).problems).toMatchObject([{ field: 'model', verdict: 'unknown' }]);
});

it('treats duplicate option descriptors as unknown', () => {
  const duplicate = choices('effort', ['medium']);
  const provider = account('team-a', { models: [{ slug: model,
    capabilities: { optionDescriptors: [duplicate, duplicate] } }] });
  expect(resolve(profile, [provider]).problems).toMatchObject([{ field: 'options', verdict: 'unknown' }]);
});

it('accepts a custom ACP instance with explicit catalog evidence and no quota product', () => {
  const provider = account('custom-acp', { driver: 'acpRegistry' });
  expect(resolve({ ...profile, provider: 'custom-acp' }, [provider]).selection?.options).toEqual({ effort: 'medium' });
});
