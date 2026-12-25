import { VerbRefusal } from '../model/verb-refusal.js';
import { selectAde } from './ade-selection.js';
import type { CapacityOptions } from './source-selection.js';
import { readOrcaLaunchSettings } from '../ade/orca/launch-settings.js';
import { readOrcaProviderUsage } from '../ade/orca/provider-usage.js';
import { readT3ProviderUsage } from '../ade/t3/provider-usage.js';
import type { FactoryConfig } from '../config/config.js';
import { current } from './freshness.js';
import { failedQuota, fullQuotaPercent } from './quota.js';
import { quotaResetExpiryLimit, type CapacitySnapshot } from './schema.js';

type Product = CapacitySnapshot['products'][number];
type Window = Product['quota']['pools'][number]['windows'][number];
const products = ['codex', 'claude', 'cursor', 'antigravity', 'opencode', 'kimi'] as const;
const durations = { session: 300, weekly: 10080, monthly: null, other: null };

function window(used: number, minutes: number | null, reset: string | null, label: string, models?: string[]): Window {
  return {
    used_percent: used, remaining_percent: fullQuotaPercent - used, window_minutes: minutes, resets_at: reset,
    state: used === fullQuotaPercent ? 'exhausted' : 'open',
    label, ...(models !== undefined && { model_ids: models }),
  };
}

function quota(source: Product['quota']['source'], observed_at: string | null, windows: Window[], usable: boolean, recovery?: Pick<Product['quota'], 'resets'> & {
  credits?: Product['quota']['pools'][number]['credits'];
}): Product['quota'] {
  const { credits, resets } = recovery ?? {};
  const available = usable && (windows.length > 0 || !!credits || !!resets);
  return {
    ...failedQuota('provider_error'), source, observed_at,
    status: available ? 'available' : 'unknown',
    reason: available ? null : 'provider_error',
    freshness: usable ? 'live' : 'last_known',
    pools: windows.length || credits ? [{ windows, ...(credits && { credits }) }] : [],
    ...(resets && { resets }),
  };
}

async function orcaProducts(usage: Awaited<ReturnType<typeof readOrcaProviderUsage>>,
  runtimeId?: string, host?: string): Promise<Product[]> {
  const { rateLimits: readings, antigravity } = usage;
  const settings = await readOrcaLaunchSettings(runtimeId);
  const inactive = { codex: readings.inactiveCodexAccounts ?? usage.inactiveCodexAccounts,
    claude: readings.inactiveClaudeAccounts ?? usage.inactiveClaudeAccounts, opencode: undefined };
  return products.flatMap(product => {
    const reading = readings[product === 'opencode' ? 'opencodeGo' : product];
    const standard = standardOrcaLaunch(settings, product);
    const inventory = product === 'codex' || product === 'claude' || product === 'opencode' ? usage[product] : undefined;
    if (product in inactive && inventory) return orcaAccounts(product, inventory, reading ?? undefined,
      inactive[product as keyof typeof inactive], standard, host ?? 'local');
    if (!reading) return [{ product, quota: failedQuota('credentials_unavailable') }];
    const scope = orcaScope(product, reading.usageMetadata, antigravity, standard, host);
    return [{ product, ...(scope && { scope }),
      ...(reading.status === 'ok' && { account_status: 'authenticated' as const }), quota: orcaQuota(reading, scope ? product : undefined) }];
  });
}

type OrcaUsage = Awaited<ReturnType<typeof readOrcaProviderUsage>>;

function orcaAccounts(product: Product['product'], inventory: NonNullable<OrcaUsage['codex']>,
  activeReading: OrcaReading | undefined, inactive: OrcaUsage['inactiveCodexAccounts'], standard: boolean, host: string): Product[] {
  const active = inventory.activeAccountIdsByRuntime ? inventory.activeAccountIdsByRuntime.host : inventory.activeAccountId;
  const accounts = inventory.accounts.filter(row => row.managedHomeRuntime !== 'wsl' && row.managedAuthRuntime !== 'wsl');
  const readingAccount = orcaReadingAccount(activeReading?.usageMetadata);
  const rows: Product[] = accounts.map(account => {
    const candidate = account.id === readingAccount ? activeReading : inactive?.find(row => row.accountId === account.id)?.rateLimits;
    const evidence = orcaReadingAccount(candidate?.usageMetadata);
    const reading = evidence && evidence !== account.id ? undefined : candidate;
    const label = account.displayName ?? account.label;
    return {
      product, scope: { host, account: account.id, ...(label && { label }), selected_for_launch: standard && active === account.id && !account.runsOnSystemDefault },
      account_status: orcaAccountStatus(account),
      quota: reading ? orcaQuota(reading, product) : failedQuota('quota_unavailable_for_account'),
    };
  });
  const defaultRow = orcaDefault(product, inventory, readingAccount === 'system-default' ? activeReading : undefined,
    host, standard && active === null);
  if (defaultRow) rows.push(defaultRow);
  return rows.length ? rows : [orcaUnattributed(product, inventory, activeReading, active)];
}

function orcaUnattributed(product: Product['product'], inventory: NonNullable<OrcaUsage['codex']>,
  reading: OrcaReading | undefined, active: string | null): Product {
  if (product === 'opencode' && !inventory.accounts.length && inventory.activeAccountId === null && active === null
    && reading?.status === 'ok' && !reading.usageMetadata?.readingAccount && !reading.usageMetadata?.account?.id) {
    const quota = orcaQuota(reading);
    if (quota.status === 'available') return { product, quota: { ...quota, reason: 'account_unattributed' } };
  }
  return { product, quota: failedQuota('provider_error') };
}

function orcaAccountStatus(account: NonNullable<OrcaUsage['codex']>['accounts'][number]) {
  return account.signedOutAt !== undefined || account.needsSignIn || account.mismatchedLogin ? 'unauthenticated' : 'authenticated';
}

function orcaDefault(product: Product['product'], inventory: NonNullable<OrcaUsage['codex']>, reading: OrcaReading | undefined,
  host: string, selected: boolean): Product | undefined {
  if (!reading && !inventory.systemDefault && !inventory.systemDefaultNeedsSignIn) return;
  const unavailable = inventory.systemDefaultNeedsSignIn || inventory.systemDefault?.hasAuth === false;
  const authenticated = inventory.systemDefault?.hasAuth || reading?.status === 'ok';
  const account = authenticated ? 'authenticated' : 'unknown';
  return {
    product, scope: { host, account: 'system-default', selected_for_launch: selected }, account_status: unavailable ? 'unauthenticated' : account,
    quota: reading ? orcaQuota(reading, product) : failedQuota('quota_unavailable_for_account'),
  };
}

function orcaReadingAccount(meta: OrcaReading['usageMetadata']) {
  if (!meta?.readingAccount) return meta?.account?.id;
  return meta.readingAccount.runtime === 'host' ? meta.readingAccount.accountId ?? 'system-default' : undefined;
}

function orcaQuota(reading: OrcaReading, attributed?: Product['product']) {
  const windows = orcaPools(reading).map(entry => ({
    ...window(entry.usedPercent, entry.windowMinutes || null, iso(entry.resetsAt), entry.name),
    ...(entry.group !== undefined && { group: entry.group }),
  }));
  const meta = reading.usageMetadata;
  const usable = reading.status === 'ok' && meta?.readingAccount?.runtime !== 'wsl' && !meta?.unverifiableOwner && !meta?.apiKeyBilling;
  const observed = iso(reading.updatedAt ?? null);
  return quota('orca.account_list', observed, windows, usable, usable && observed ? orcaRecovery(reading, attributed) : undefined);
}

type OrcaReading = NonNullable<Awaited<ReturnType<typeof readOrcaProviderUsage>>['rateLimits']['codex']>;

function orcaRecovery(reading: OrcaReading, product: Product['product'] | undefined) {
  const extra = product === 'codex' ? reading.extraUsage : undefined;
  const bank = product === 'codex' || product === 'claude' ? reading.rateLimitResetCredits : undefined;
  const expiries = bank?.credits?.flatMap(credit => credit.status === 'available' && credit.expiresAt != null
    ? [new Date(credit.expiresAt).toISOString()] : []) ?? [];
  return {
    credits: extra && { has_credits: extra.enabled, unlimited: extra.unlimited ?? null,
      balance: extra.unlimited ? null : extra.balance ?? null },
    resets: bank && { available_count: bank.availableCount, expires_at: resetExpiries(expiries, iso(bank.nextExpiresAt ?? null)) },
  };
}

function resetExpiries(expiries: string[], next?: string | null) {
  if (!next || expiries.includes(next)) return expiries.sort();
  return [next, ...expiries].sort().slice(0, quotaResetExpiryLimit);
}

function orcaPools(reading: OrcaReading) {
  return [
      ...Object.entries({ session: reading.session, weekly: reading.weekly, monthly: reading.monthly, Fable: reading.fableWeekly })
        .flatMap(([label, entry]) => entry ? [{ ...entry, name: label, group: undefined }] : []),
      ...reading.buckets ?? [],
    ];
}

type OrcaAntigravity = Awaited<ReturnType<typeof readOrcaProviderUsage>>['antigravity'];

function orcaScope(product: Product['product'], meta: OrcaReading['usageMetadata'], antigravity: OrcaAntigravity, standard: boolean, executionHost = 'local') {
  const account = meta?.readingAccount;
  const host = account?.runtime === 'wsl' ? undefined : executionHost;
  const cursorCli = product === 'cursor' && cursorLaunchAuthority(meta);
  const readingAccount = orcaReadingAccount(meta);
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

function t3Products({ environmentId, providers }: Awaited<ReturnType<typeof readT3ProviderUsage>>): Product[] {
  return products.flatMap(product => {
    const matching = providers.filter(provider => t3ProductName(provider) === product);
    return matching.length ? matching.map(provider => t3Product(product, environmentId, provider))
      : [{ product, quota: failedQuota('cli_not_found') }];
  });
}

type T3Provider = Awaited<ReturnType<typeof readT3ProviderUsage>>['providers'][number];

function t3ProductName(provider: T3Provider) {
  if (provider.driver === 'claudeAgent') return 'claude';
  if (provider.driver === 'acpRegistry' || provider.driver === 'acp') return provider.instanceId === 'acpRegistry_kimi_code' ? 'kimi' : undefined;
  return provider.driver;
}

function t3Product(product: Product['product'], host: string, provider: T3Provider): Product {
  const account = t3AccountStatus(provider);
  const row = { product, scope: { host, account: provider.instanceId },
    ...(account && { account_status: account }),
    ...(provider.models && { catalog: { models: provider.models.map(model => model.slug), complete: provider.models.length > 0 && !provider.catalogDigest } }),
  };
  const limits = provider.usageLimits;
  const unavailable = t3QuotaUnavailable(provider);
  if (unavailable || !limits) return { ...row, quota: failedQuota(unavailable ?? 'credentials_unavailable') };
  const windows = limits.windows.map(entry => ({
    ...window(entry.usedPercent, entry.windowDurationMins || durations[entry.kind], entry.resetsAt ?? null, entry.label, entry.modelIds),
    ...(entry.providerIds && { provider_ids: entry.providerIds }),
  }));
  const usable = !limits.unavailable && !limits.needsUsageAccess;
  const bank = usable && limits.checkedAt && account === 'authenticated' ? limits.resetCredits : undefined;
  const resets = bank ? { available_count: bank.availableCount,
    expires_at: resetExpiries(bank.options?.flatMap(option => option.availableCount > 0 && option.expiresAt ? [option.expiresAt] : []) ?? [], bank.nextExpiresAt) } : undefined;
  return { ...row, quota: quota('t3.provider_snapshot', limits.checkedAt ?? null, windows, usable, { resets }) };
}

function t3QuotaUnavailable(provider: T3Provider) {
  if (!provider.enabled) return 'account_disabled';
  if (!provider.installed) return 'cli_not_found';
  if (provider.auth?.status === 'unauthenticated') return 'not_logged_in';
  if (provider.availability === 'unavailable') return 'credentials_unavailable';
  if (provider.auth?.status === 'authenticated' && (!provider.usageLimits || provider.usageLimits.unavailable?.reason === 'unsupported')) {
    return 'quota_unavailable_from_ade';
  }
}

function t3AccountStatus(provider: T3Provider) {
  if (!provider.enabled || !provider.installed || provider.availability === 'unavailable') return 'unauthenticated';
  return provider.auth?.status;
}

function sourceReason(ambiguous: boolean | undefined, ade: CapacitySnapshot['ade']): CapacitySnapshot['reason'] {
  if (ambiguous) return 'ambiguous';
  return ade ? 'command_failed' : 'unconnected';
}

export async function adeCapacity(config: FactoryConfig, options: CapacityOptions = {}): Promise<CapacitySnapshot> {
  const { reading, ambiguous } = await selectAde(config, options);
  const ade = reading?.ade ?? options.ade;
  const snapshot: CapacitySnapshot = { ...(ade && { ade, source_selection: options.ade ? 'explicit' : 'auto' }),
    source: 'ade', status: 'unknown', reason: sourceReason(ambiguous, ade),
    observed_at: null, freshness: 'unknown', cached: false, products: [] };
  if (options.instanceId && reading?.ade !== 't3') throw new VerbRefusal('An instance-scoped refresh requires a verified T3 caller');
  if (!reading?.usage) return snapshot;
  if (reading.context.session) snapshot.caller_session = reading.context.session;
  try {
    snapshot.products = reading.ade === 'orca'
      ? await orcaProducts(reading.usage, reading.context.runtimeId, reading.context.host)
      : t3Products(reading.usage);
    finalizeSnapshot(config, snapshot, reading.ade);
    if (options.refresh) {
      await refreshSnapshot(config, snapshot, reading, options.instanceId);
      finalizeSnapshot(config, snapshot, reading.ade);
    }
  } catch {
    snapshot.reason = 'command_failed';
  }
  return snapshot;
}

function finalizeSnapshot(config: FactoryConfig, snapshot: CapacitySnapshot, ade: NonNullable<CapacitySnapshot['ade']>) {
  snapshot.reason = null;
  const now = Date.now();
  const times = snapshot.products.flatMap(row => {
    const value = row.quota.observed_at;
    return value && Date.parse(value) <= now ? [value] : [];
  });
  snapshot.observed_at = times.toSorted((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null;
  snapshot.freshness = snapshot.observed_at ? 'fresh' : 'unknown';
  current(snapshot, now, config.policy.capacityFreshMs);
  snapshot.status = snapshot.products.some(entry => entry.quota.status === 'available') ? 'available' : 'unknown';
  if (snapshot.products.some(row => row.quota.pools.length && row.quota.freshness === 'last_known')) {
    snapshot.refresh_command = `i247 sense --sensor capacity --ade ${ade} --refresh`;
  } else delete snapshot.refresh_command;
}

async function refreshSnapshot(config: FactoryConfig, snapshot: CapacitySnapshot,
  reading: NonNullable<Awaited<ReturnType<typeof selectAde>>['reading']>, instanceId?: string) {
  const products = reading.ade === 't3'
    ? t3Products(await readT3ProviderUsage(reading.context.session, config.t3?.environmentId, { instanceId }))
    : await orcaProducts(await readOrcaProviderUsage(reading.context.runtimeId), reading.context.runtimeId, reading.context.host);
  snapshot.refresh = products.map(row => {
    const before = snapshot.products.find(previous => previous.product === row.product && previous.scope?.account === row.scope?.account);
    const prior = before?.quota.observed_at;
    const after = row.quota.observed_at;
    return { product: row.product, account: row.scope?.account ?? null, advanced: after !== null && (!prior || Date.parse(after) > Date.parse(prior)) };
  });
  snapshot.products = products;
}
