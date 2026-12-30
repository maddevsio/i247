import { createHash } from 'node:crypto';
import type { FactoryConfig } from '../config/config.js';
import { resolveBinding } from '../config/state/bindings.js';
import type { CapacitySnapshot } from './schema.js';
import { t3CapacityInventory } from './ade-snapshot.js';
import { resolveT3Account } from '../ade/t3/profile-catalog.js';

type LaunchProfile = Pick<FactoryConfig['profiles'][string], 'provider' | 'model' | 'options'>;

/** T3 profile routing uses the exact provider instance ID as its selector. */
function profileQuota(snapshot: CapacitySnapshot, profile: LaunchProfile, localOrca = false) {
  if (snapshot.source !== 'ade') return snapshot.products.find(row => row.product === profile.provider);
  const matches = snapshot.products.filter(row => snapshot.ade === 't3' ? row.scope?.account === profile.provider
    : localOrca && snapshot.ade === 'orca' && !Object.keys(profile.options ?? {}).length && row.product === profile.provider
      && row.scope?.selected_for_launch === true);
  if (matches.length !== 1) return undefined;
  const [row] = matches;
  const pools = row.quota.pools.map(pool => ({
    ...pool, windows: pool.windows.filter(window => appliesToModel(row, window, profile.model)),
  }));
  return { ...row, quota: { ...row.quota, pools } };
}

type Product = CapacitySnapshot['products'][number];
type Window = Product['quota']['pools'][number]['windows'][number];

function appliesToModel(row: Product, window: Window, model: string) {
  if (window.model_ids) return window.model_ids.includes(model);
  if (window.provider_ids) return window.provider_ids.some(provider => model.startsWith(provider + '/'));
  if (row.product !== 'antigravity') return true;
  if (!window.group) return row.quota.source !== 'orca.account_list';
  const group = window.group.toLowerCase();
  if (group === 'gemini') return /^gemini(?:[-/]|$)/i.test(model);
  if (group === 'claude/gpt') return /^(?:claude|gpt)(?:[-/]|$)/i.test(model);
  return false;
}

export function adeQuotaBinding(snapshot: CapacitySnapshot, row: Product) {
  const applicability = row.quota.pools.flatMap(pool => pool.windows
    .map(({ label, group, model_ids, provider_ids }) => JSON.stringify([label, group, model_ids?.toSorted(), ...(provider_ids ? [provider_ids.toSorted()] : [])]))).toSorted();
  const scope = row.scope && { host: row.scope.host, account: row.scope.account, selected_for_launch: row.scope.selected_for_launch };
  return 'ade:' + createHash('sha256').update(JSON.stringify([snapshot.ade, scope, applicability])).digest('hex');
}

/** Independent route identity used only to recover a previously proven display action. */
export function verifiedThrottleRoute(snapshot: CapacitySnapshot, row: Product, role: string, model: string) {
  if (!snapshot.ade || !row.scope?.account || row.account_status !== 'authenticated') return;
  if (snapshot.ade === 't3' && !row.catalog?.models.includes(model)) return;
  return createHash('sha256').update(JSON.stringify([snapshot.ade, row.scope.host, row.scope.account, role, model])).digest('hex');
}

export function roleProfileObservation(config: FactoryConfig, role: string, snapshot: CapacitySnapshot,
  profile: LaunchProfile, diagnostic = false, resolvedT3?: string | null) {
  if (snapshot.source === 'ade') {
    const bound = resolveBinding(config, role).session;
    if (bound && (bound.backend !== snapshot.ade || bound.backend === 'orca' && !diagnostic)) return;
  }
  if (resolvedT3 !== undefined) return resolvedT3 ? profileQuota(snapshot, { ...profile, provider: resolvedT3 }) : undefined;
  const inventory = snapshot.ade === 't3' ? t3CapacityInventory(snapshot) : undefined;
  if (inventory) {
    const resolved = resolveT3Account(inventory, config.t3?.environmentId, profile.provider, role, config.topology.actors[role].placement);
    if (resolved.verdict !== 'verified') return;
    return profileQuota(snapshot, { ...profile, provider: resolved.provider.instanceId });
  }
  return profileQuota(snapshot, profile, diagnostic || nativeOrcaParent(config, role, snapshot));
}

export function roleProfileQuota(config: FactoryConfig, role: string, snapshot: CapacitySnapshot,
  profile: LaunchProfile, diagnostic = false, resolvedT3?: string) {
  const row = roleProfileObservation(config, role, snapshot, profile, diagnostic, resolvedT3);
  if (row?.account_status === 'unauthenticated') return;
  if (snapshot.ade === 't3' && row?.account_status !== undefined && row.account_status !== 'authenticated') return;
  if (row?.catalog && !row.catalog.models.includes(profile.model)) return;
  return row;
}

function nativeOrcaParent(config: FactoryConfig, role: string, snapshot: CapacitySnapshot | undefined) {
  const placement = config.topology.actors[role];
  if (snapshot?.ade !== 'orca' || !snapshot.caller_session || placement?.placement !== 'delegate' || !placement.parent) return false;
  const parent = resolveBinding(config, placement.parent).session;
  return parent?.backend === 'orca' && parent.surface === 'chat' && parent.sessionId === snapshot.caller_session;
}
