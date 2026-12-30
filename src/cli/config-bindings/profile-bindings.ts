import { resolveCaller } from '../../ade/caller.js';
import { resolveBinding } from '../../config/state/bindings.js';
import { observeOrcaAgentInventory, observeOrcaModelCatalog } from '../../ade/orca/agent-inventory.js';
import { unobservedProvider } from './unobserved-provider.js';
import { orcaStandaloneProfileProblem } from '../../ade/orca/standalone-profile.js';
import { withReadOnlyCapacity } from '../../capacity/observation-mode.js';
import { subscriptionCapacity } from '../../capacity/capacity.js';
import { adeCapacity, t3CapacityInventory } from '../../capacity/ade-snapshot.js';
import { t3ProfileBinding } from './t3-profile.js';
import { t3Profile } from '../../ade/t3/profile-settings.js';
import type { QuotaSelectors } from '../../capacity/source-selection.js';
import { roleProfileObservation } from '../../capacity/profile-quota.js';
import type { CapacitySnapshot } from '../../capacity/schema.js';
import { profileThrottling } from './profile-throttling.js';
import type { ProductQuota } from '../../capacity/quota.js';
import { observeCodexAccount } from '../../capacity/codex-account.js';
import { profileApprovalPlan, readProfileApprovalState } from '../../state/owner-profiles.js';
import type { CoreState } from '../../config/state/schema.js';
import type { Binding } from './bindings.js';
import type { FactoryConfig } from '../../config/config.js';

export async function profileBindings(config: FactoryConfig, options: QuotaSelectors) {
  const roles = Object.entries(config.roles);
  const profiles = roles.flatMap(([, role]) => [role.profile, ...(role.candidates ?? [])]);
  const providers = new Set(profiles.map(profile => config.profiles[profile].provider));
  const snapshot = await withReadOnlyCapacity(() => options.native ? subscriptionCapacity(config, options) : adeCapacity(config, options));
  const codex = providers.has('codex') && !snapshot.ade && snapshot.reason !== 'ambiguous' ? await observeCodexAccount() : undefined;
  const orca = orcaDiagnostics(snapshot, options);
  const observations = providerObservations(snapshot, orca, providers);
  const state = readProfileApprovalState(config);
  const record = state?.ownerProfiles;
  const plan = profileApprovalPlan(config, state);
  const changed = new Set(plan.changes.map(row => row.role));
  const bindings = roles.flatMap(([role, definition]) => [
    ...applyRouteProblem(observeProfile(config, role, `roles.${role}.profile`, definition.profile, snapshot, codex, observations),
      orca ? orcaRouteProblem(config, role) : undefined)
      .map(row => row.kind === 'profile' ? { ...row, ownerApproval: approvalStatus(record, changed.has(role), plan.required) } : row),
    ...(definition.candidates ?? []).flatMap((value, index) =>
      observeProfile(config, role, `roles.${role}.candidates[${index}]`, value, snapshot, codex, observations)
        .map(row => ({ ...row, required: false as const }))),
  ]);
  const { ade, source, source_selection, refresh_command, reason } = snapshot;
  return { bindings, observation: { ade, source, source_selection, refresh_command, reason } };
}

function orcaDiagnostics(snapshot: CapacitySnapshot, options: QuotaSelectors) {
  if (snapshot.ade === 'orca') return true;
  return !options.ade && !options.native && !snapshot.ade && resolveCaller().backend === 'orca';
}

function providerObservations(snapshot: CapacitySnapshot, orca: boolean, providers: ReadonlySet<string>) {
  if (snapshot.ade === 'orca' && !snapshot.reason) {
    for (const row of snapshot.products) {
      if (row.scope?.selected_for_launch && providers.has(row.product)) row.catalog = observeOrcaModelCatalog(row.product);
    }
  }
  const observed = new Set(['codex', ...snapshot.products.map(entry => entry.scope?.account && snapshot.ade === 't3' ? entry.scope.account : entry.product)]);
  const unobserved = [...providers].filter(provider => !observed.has(provider));
  const inventory = orca && unobserved.length ? observeOrcaAgentInventory() : undefined;
  return new Map(unobserved.map(provider => [provider, unobservedProvider(provider, inventory)]));
}

function observeProfile(config: FactoryConfig, role: string, path: string, value: string, snapshot: CapacitySnapshot,
  codex: Awaited<ReturnType<typeof observeCodexAccount>> | undefined,
  observations: ReadonlyMap<string, ReturnType<typeof unobservedProvider>>): Binding[] {
  const desired = config.profiles[value];
  const { provider, model } = desired;
  const resolved = snapshot.ade === 't3' ? t3Profile(config, role, desired, t3CapacityInventory(snapshot)) : undefined;
  const instance = resolved && (resolved.account.verdict === 'verified' ? resolved.account.provider.instanceId : null);
  const observation = roleProfileObservation(config, role, snapshot, desired, true, instance);
  const quota = observation?.quota;
  const row = { kind: 'profile', path, value, provider, model } as const;
  let profile: Binding;
  if (resolved) profile = t3ProfileBinding(row, resolved);
  else if (snapshot.ade === 'orca' && !observations.has(provider)) profile = adeProfile(row, observation);
  else if (provider === 'codex' && codex) profile = codexProfile(row, codex);
  else profile = { ...row, ...(observations.get(provider) ?? accountFromQuota(quota)), catalogStatus: 'unknown' };
  const throttling = profileThrottling(config, role, snapshot, observation, profile);
  return [{ ...profile, throttling }, quotaBinding(path, value, quota, snapshot.source === 'ade')];
}

function adeProfile(row: Pick<Binding, 'kind' | 'path' | 'value' | 'provider' | 'model'>,
  observation: CapacitySnapshot['products'][number] | undefined): Binding {
  const account = observation?.scope?.label ?? observation?.scope?.account ?? undefined;
  const accountStatus = observation?.account_status ?? 'unknown';
  const evidence = { ...row, account, accountStatus, catalogStatus: catalogStatus(observation?.catalog, row.model!) };
  if (evidence.catalogStatus === 'missing') return { ...evidence, status: 'incompatible', reason: 'model_missing' };
  if (accountStatus === 'unauthenticated') return { ...evidence, status: 'incompatible', reason: 'account_inaccessible' };
  if (accountStatus !== 'authenticated') return { ...evidence, status: 'unknown', reason: 'account_unverified' };
  return { ...evidence, status: evidence.catalogStatus === 'confirmed' ? 'confirmed' : 'unknown', reason: 'profile_available' };
}

function catalogStatus(catalog: CapacitySnapshot['products'][number]['catalog'], model: string): Binding['catalogStatus'] {
  if (catalog?.models.includes(model)) return 'confirmed';
  return catalog?.complete ? 'missing' : 'unknown';
}

function codexProfile(row: Pick<Binding, 'kind' | 'path' | 'value' | 'provider' | 'model'>,
  observed: Awaited<ReturnType<typeof observeCodexAccount>>): Binding {
  const { status, reason } = observed;
  if (status === 'confirmed' && observed.models?.includes(row.model!)) {
    return { ...row, status, reason, catalogStatus: 'confirmed' };
  }
  if (status === 'confirmed' && observed.catalogComplete) {
    return { ...row, status: 'incompatible', reason: 'model_missing', catalogStatus: 'missing' };
  }
  return { ...row, status, reason, catalogStatus: 'unknown' };
}

function accountFromQuota(quota: ProductQuota['quota'] | undefined): Pick<Binding, 'status' | 'reason'> {
  const reason = quota?.reason;
  if (reason === 'account_disabled') return { status: 'incompatible', reason };
  if (reason === 'cli_not_found') return { status: 'missing', reason: 'provider_missing' };
  if (reason && ['provider_unauthorized', 'not_logged_in', 'token_expired'].includes(reason)) {
    return { status: 'incompatible', reason: 'account_inaccessible' };
  }
  if (quota?.status === 'available') return { status: 'confirmed', reason: 'profile_available' };
  return { status: 'unknown', reason: 'profile_unverified' };
}

function quotaBinding(path: string, value: string, quota: ProductQuota['quota'] | undefined, ade: boolean): Binding {
  const row = { kind: 'quota', path, value, ...(ade && quota && {
    quota, source: quota.source ?? undefined, observedAt: quota.observed_at ?? undefined, ageSeconds: quota.age_seconds ?? undefined,
  }) } as const;
  const remaining = quota?.pools.flatMap(pool => pool.windows.map(window => window.remaining_percent))
    .filter(remaining => remaining !== null) ?? [];
  if (quota?.status !== 'available' || remaining.length === 0) {
    return { ...row, status: 'unknown', reason: 'quota_unavailable', detail: quota?.reason ?? (ade ? 'No fresh quota matched this profile and route' : undefined) };
  }
  const remainingPercent = Math.min(...remaining);
  return { ...row, status: 'confirmed', reason: remainingPercent === 0 ? 'quota_exhausted' : 'quota_observed', remainingPercent };
}

function applyRouteProblem([profile, quota]: Binding[], detail: string | undefined): Binding[] {
  if (!detail) return [profile, quota];
  return [{ ...profile, status: 'incompatible', reason: 'orca_standalone_route_unsupported',
    detail: profile.detail ? `${detail} ${profile.detail}` : detail }, quota];
}

function orcaRouteProblem(config: FactoryConfig, role: string) {
  if (config.topology.actors[role].placement !== 'standalone') return;
  const problem = orcaStandaloneProfileProblem(config, role);
  if (problem && resolveBinding(config, role).session?.backend !== 't3') return problem;
}

function approvalStatus(record: CoreState['ownerProfiles'], changed: boolean, required: boolean): Binding['ownerApproval'] {
  if (record?.approval) return changed ? 'changed' : 'approved';
  return required ? 'pending' : 'unrecorded';
}
