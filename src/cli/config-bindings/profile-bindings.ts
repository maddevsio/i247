import { resolveBinding } from '../../config/state/bindings.js';
import { resolveCaller } from '../../ade/caller.js';
import { observeOrcaAgentInventory } from '../../ade/orca/agent-inventory.js';
import { unobservedProvider } from './unobserved-provider.js';
import { orcaStandaloneProfileProblem } from '../../ade/orca/standalone-profile.js';
import { withReadOnlyCapacity } from '../../capacity/observation-mode.js';
import { adeCapacity } from '../../capacity/ade-snapshot.js';
import { roleProfileQuota } from '../../capacity/profile-quota.js';
import type { CapacitySnapshot } from '../../capacity/schema.js';
import type { ProductQuota } from '../../capacity/quota.js';
import { observeCodexAccount } from '../../capacity/codex-account.js';
import { profileApprovalPlan, readProfileApprovalState } from '../../state/owner-profiles.js';
import type { CoreState } from '../../config/state/schema.js';
import type { Binding } from './bindings.js';
import type { FactoryConfig } from '../../config/config.js';

export async function profileBindings(config: FactoryConfig): Promise<Binding[]> {
  const orca = resolveCaller().backend === 'orca';
  const roles = Object.entries(config.roles);
  const profiles = roles.flatMap(([, role]) => [role.profile, ...(role.candidates ?? [])]);
  const providers = new Set(profiles.map(profile => config.profiles[profile].provider));
  const [snapshot, codex] = await Promise.all([
    withReadOnlyCapacity(() => adeCapacity(config)),
    providers.has('codex') ? observeCodexAccount() : undefined,
  ]);
  const observed = new Set(['codex', ...snapshot.products.map(entry => entry.product)]);
  const unobserved = [...providers].filter(provider => !observed.has(provider));
  const inventory = orca && unobserved.length ? observeOrcaAgentInventory() : undefined;
  const observations = new Map(unobserved.map(provider => [provider, unobservedProvider(provider, inventory)]));
  const state = readProfileApprovalState(config);
  const record = state?.ownerProfiles;
  const plan = profileApprovalPlan(config, state);
  const changed = new Set(plan.changes.map(row => row.role));
  return roles.flatMap(([role, definition]) => [
    ...applyRouteProblem(observeProfile(config, role, `roles.${role}.profile`, definition.profile, snapshot, codex, observations),
      orca ? orcaRouteProblem(config, role) : undefined)
      .map(row => row.kind === 'profile' ? { ...row, ownerApproval: approvalStatus(record, changed.has(role), plan.required) } : row),
    ...(definition.candidates ?? []).flatMap((value, index) =>
      observeProfile(config, role, `roles.${role}.candidates[${index}]`, value, snapshot, codex, observations)
        .map(row => ({ ...row, required: false as const }))),
  ]);
}

function observeProfile(config: FactoryConfig, role: string, path: string, value: string, snapshot: CapacitySnapshot,
  codex: Awaited<ReturnType<typeof observeCodexAccount>> | undefined,
  observations: ReadonlyMap<string, ReturnType<typeof unobservedProvider>>): Binding[] {
  const { provider, model } = config.profiles[value];
  const quota = roleProfileQuota(config, role, snapshot, config.profiles[value])?.quota;
  const row = { kind: 'profile', path, value, provider, model } as const;
  const profile = provider === 'codex' ? codexProfile(row, codex!) : {
    ...row, ...(observations.get(provider) ?? accountFromQuota(quota)), catalogStatus: 'unknown' as const,
  };
  return [profile, quotaBinding(path, value, quota, snapshot.source === 'ade')];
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
    source: quota.source ?? undefined, observedAt: quota.observed_at ?? undefined, ageSeconds: quota.age_seconds ?? undefined,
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
