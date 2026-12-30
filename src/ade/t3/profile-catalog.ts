import { resolveProfile, type Evidence } from '../profile.js';
import type { readT3ProviderUsage } from './provider-usage.js';

export type T3Inventory = Awaited<ReturnType<typeof readT3ProviderUsage>>;
type Provider = T3Inventory['providers'][number];

export function t3ProductName({ driver, instanceId }: Provider) {
  if (driver === 'claudeAgent') return 'claude';
  if (driver === 'acpRegistry' || driver === 'acp') return instanceId === 'acpRegistry_kimi_code' ? 'kimi' : undefined;
  return driver;
}

export function t3AccountAccess(provider: Provider) {
  if (!provider.enabled) return { reason: 'account_disabled', status: 'unauthenticated' } as const;
  if (!provider.installed) return { reason: 'provider_not_installed', status: 'unauthenticated' } as const;
  if (provider.auth?.status === 'unauthenticated') return { reason: 'account_signed_out', status: 'unauthenticated' } as const;
  if (provider.availability === 'unavailable') return { reason: 'account_unavailable', status: 'unknown' } as const;
  if (provider.auth?.status === 'authenticated') return { reason: 'account_verified', status: 'authenticated' } as const;
  return { reason: 'account_unverified', status: 'unknown' } as const;
}

function inventoryInstance(provider: Provider, environment: string) {
  const product = t3ProductName(provider);
  const access = t3AccountAccess(provider);
  const statuses = { authenticated: 'verified', unauthenticated: 'mismatch', unknown: 'unknown' } as const;
  const auth: Evidence = { field: 'auth', source: access.reason, verdict: statuses[access.status] };
  return { ade: 't3' as const, environment, instanceId: provider.instanceId, driver: provider.driver,
    aliases: product ? [product, provider.driver] : [provider.driver], auth };
}

export function resolveT3Account(inventory: T3Inventory | undefined, environment: string | undefined,
  selector: string, role: string, placement: 'standalone' | 'delegate') {
  if (!inventory || (environment && inventory.environmentId !== environment)) {
    return { verdict: 'unknown', candidates: [], next: 'Inspect the provider inventory in the selected T3 environment.' } as const;
  }
  const target = { ade: 't3' as const, environment: environment ?? inventory.environmentId, role, placement };
  const result = resolveProfile(target, selector, { complete: inventory.complete,
    instances: inventory.providers.map(provider => inventoryInstance(provider, inventory.environmentId)) });
  if (result.verdict !== 'verified') return result;
  const matches = inventory.providers.filter(provider => provider.instanceId === result.account.instanceId);
  if (matches.length !== 1) {
    return { verdict: 'unknown', candidates: [result.account.instanceId], next: 'Reconcile duplicated inventory entries for this exact T3 instance.' } as const;
  }
  const [provider] = matches;
  return { verdict: result.verdict, provider, access: t3AccountAccess(provider) };
}
