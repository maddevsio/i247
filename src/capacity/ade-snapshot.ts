import { VerbRefusal } from '../model/verb-refusal.js';
import { resolveCaller } from '../ade/caller.js';
import { readOrcaLaunchSettings } from '../ade/orca/launch-settings.js';
import { readOrcaProviderUsage } from '../ade/orca/provider-usage.js';
import { readT3ProviderUsage } from '../ade/t3/provider-usage.js';
import type { FactoryConfig } from '../config/config.js';
import { current } from './freshness.js';
import { failedQuota, fullQuotaPercent } from './quota.js';
import type { CapacitySnapshot } from './schema.js';

type Product = CapacitySnapshot['products'][number];
type Window = Product['quota']['pools'][number]['windows'][number];
const products = ['codex', 'claude', 'cursor', 'antigravity', 'opencode', 'kimi'] as const;
const durations = { session: 300, weekly: 10080, monthly: null, other: null };

function window(used: number, minutes: number | null, reset: string | null, label?: string, models?: string[]): Window {
  return {
    used_percent: used, remaining_percent: fullQuotaPercent - used, window_minutes: minutes, resets_at: reset,
    state: used === fullQuotaPercent ? 'exhausted' : 'open', label, model_ids: models,
  };
}

function quota(source: Product['quota']['source'], observed_at: string, windows: Window[], usable: boolean): Product['quota'] {
  return {
    ...failedQuota('provider_error'), source, observed_at,
    status: usable && windows.length ? 'available' : 'unknown',
    reason: usable && windows.length ? null : 'provider_error',
    freshness: usable ? 'live' : 'last_known',
    pools: windows.length ? [{ windows }] : [],
  };
}

async function orcaProducts(runtimeId: string | undefined): Promise<Product[]> {
  const [{ rateLimits: readings, antigravity }, settings] = await Promise.all([
    readOrcaProviderUsage(), readOrcaLaunchSettings(runtimeId),
  ]);
  return products.map(product => {
    const reading = readings[product === 'opencode' ? 'opencodeGo' : product];
    if (!reading) return { product, quota: failedQuota('provider_error') };
    const pools = orcaPools(reading, product);
    const windows = pools.map(entry => ({
      ...window(entry.usedPercent, entry.windowMinutes || null, iso(entry.resetsAt), entry.name), group: entry.group,
    }));
    const meta = reading.usageMetadata;
    const scope = orcaScope(product, meta, antigravity, standardOrcaLaunch(settings, product));
    return { product, scope, quota: quota('orca.account_list', iso(reading.updatedAt)!, windows,
      reading.status === 'ok' && meta?.readingAccount?.runtime !== 'wsl' && !meta?.unverifiableOwner && !meta?.apiKeyBilling) };
  });
}

type OrcaReading = NonNullable<Awaited<ReturnType<typeof readOrcaProviderUsage>>['rateLimits']['codex']>;

function orcaPools(reading: OrcaReading, product: Product['product']) {
  if (product === 'antigravity' && reading.buckets?.length) return reading.buckets;

  return [
      ...Object.entries({ session: reading.session, weekly: reading.weekly, monthly: reading.monthly, Fable: reading.fableWeekly })
        .flatMap(([label, entry]) => entry ? [{ ...entry, name: label, group: undefined }] : []),
      ...reading.buckets ?? [],
    ];
}

type OrcaAntigravity = Awaited<ReturnType<typeof readOrcaProviderUsage>>['antigravity'];

function orcaScope(product: Product['product'], meta: OrcaReading['usageMetadata'], antigravity: OrcaAntigravity, standard: boolean) {
  const account = meta?.readingAccount;
  const host = account?.runtime === 'wsl' ? undefined : 'local';
  const cursorCli = product === 'cursor' && cursorLaunchAuthority(meta);
  const readingAccount = account ? account.accountId ?? 'system-default' : meta?.account?.id;
  const identity = cursorCli ? 'cursor-host-cli' : readingAccount;
  const selectedForLaunch = standard && (cursorCli || product === 'antigravity' && selectedAntigravity(antigravity, identity));
  return host && identity ? { host, account: identity, selected_for_launch: selectedForLaunch } : undefined;
}

function cursorLaunchAuthority(meta: OrcaReading['usageMetadata']) {
  return !!meta?.authProvenance && (meta.credentialSource === 'cli' || meta.credentialSource === 'keychain');
}

function standardOrcaLaunch(settings: Awaited<ReturnType<typeof readOrcaLaunchSettings>>, product: Product['product']) {
  if (!settings || settings.disabledTuiAgents.includes(product) || settings.agentCmdOverrides[product]) return false;
  const args = settings.agentChoices?.userArgs ?? settings.agentPermission?.userArgs ?? settings.agentDefaultArgs;
  return !args[product]?.trim() && !settings.environmentNames[product]?.length;
}

function selectedAntigravity(route: OrcaAntigravity, identity: string | null | undefined) {
  return route?.chatUsesAgy === true && route.chatGoogleSignInInUse === 'agy' && !route.chatAgySignedOut
    && !route.agyAdcAuth && !route.resolvedWslDistro
    && identity === route.activeAccountId && identity === route.selectedAccountId;
}

function iso(time: number | null) {
  return time === null ? null : new Date(time).toISOString();
}

async function t3Products(thread: string, environment: string | undefined, refresh?: { instanceId?: string }): Promise<Product[]> {
  const { environmentId, providers } = await readT3ProviderUsage(thread, environment, refresh);
  return products.flatMap(product => {
    const matching = providers.filter(provider => provider.driver === product);
    return matching.length ? matching.map(provider => t3Product(product, environmentId, provider))
      : [{ product, quota: failedQuota('provider_error') }];
  });
}

type T3Provider = Awaited<ReturnType<typeof readT3ProviderUsage>>['providers'][number];

function t3Product(product: Product['product'], host: string, provider: T3Provider): Product {
  const scope = { host, account: provider.instanceId };
  const limits = provider.usageLimits;
  if (!limits) return { product, scope, quota: failedQuota('provider_error') };
  const windows = limits.windows.map(entry => window(entry.usedPercent, entry.windowDurationMins || durations[entry.kind],
    entry.resetsAt ?? null, entry.label, entry.modelIds));
  return { product, scope, quota: quota('t3.provider_snapshot', limits.checkedAt, windows,
    provider.enabled && provider.installed && provider.availability !== 'unavailable' && !limits.unavailable && !limits.needsUsageAccess) };
}

export async function adeCapacity(config: FactoryConfig, refresh?: { instanceId?: string }): Promise<CapacitySnapshot> {
  const caller = resolveCaller();
  if (refresh?.instanceId && caller.backend !== 't3') throw new VerbRefusal('An instance-scoped refresh requires a verified T3 caller');
  const snapshot: CapacitySnapshot = { ade: caller.backend ?? undefined, caller_session: caller.sessionId ?? undefined, source: 'ade', status: 'unknown',
    reason: 'unconnected', observed_at: null, freshness: 'unknown', cached: false, products: [] };
  if (!caller.backend) return snapshot;
  try {
    snapshot.products = caller.backend === 'orca' ? await orcaProducts(caller.runtimeId) : await t3Products(caller.sessionId, config.t3?.environmentId, refresh);
    snapshot.reason = null;
    snapshot.freshness = 'fresh';
    current(snapshot, Date.now(), config.policy.capacityFreshMs);
    const hasAvailableQuota = snapshot.products.some(entry => entry.quota.status === 'available');
    snapshot.status = hasAvailableQuota ? 'available' : 'unknown';
  } catch {
    snapshot.reason = 'command_failed';
  }
  return snapshot;
}
