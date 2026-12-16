import { normalizeSession } from '../../model/session.js';
import { primaryRoot } from './path.js';
import { createHash } from 'node:crypto';
import type { FactoryConfig } from '../config.js';
import { coreStore } from './core-store.js';
import { requireSessionPlacement } from './bindings.js';
import type { BindingPlacement, CoreState } from './schema.js';
import type { ExecutionRole } from '../execution-topology/validate.js';

export function desiredRevision(config: FactoryConfig) {
  return createHash('sha256').update(JSON.stringify({ ...config, root: primaryRoot(config.root) })).digest('hex');
}

/** Called at the real consumer boundary, never by announcement. */
export function acceptConfiguration(config: FactoryConfig, consumer: 'cli' | 'schedule-loop') {
  const store = coreStore(config);
  if (store.read()?.lifecycle !== 'initialized') return;
  store.update((state, save) => {
    if (!state) return;
    const revision = desiredRevision(config);
    state.configuration.desired = revision;
    state.configuration.accepted[consumer] = revision;
    save(state);
  });
}

export function adoptionReport(config: FactoryConfig) {
  const revision = desiredRevision(config);
  const { state, stateStatus } = adoptionState(config);
  const accepted = state?.configuration.accepted ?? {};
  const sessionTransitions = Object.entries(state?.bindings ?? {})
    .filter(([key, record]) => record.placement || Object.hasOwn(config.roles, key) || key.startsWith('role-session:'))
    .map(([key, record]) => sessionTransition(config, key, record, revision, stateStatus));
  const revisionStatus = (observed: string | undefined) => {
    if (observed === revision) return 'accepted';
    return observed ? 'pending' : 'unknown';
  };
  return { desired: revision, stateStatus, sessionTransitions, consumers: [
    { consumer: 'cli', adoption: 'next-invocation', accepted: accepted.cli ?? null, status: revisionStatus(accepted.cli) },
    { consumer: 'schedule-loop', adoption: 'next-safe-pass', accepted: accepted['schedule-loop'] ?? null, status: revisionStatus(accepted['schedule-loop']) },
    { consumer: 'role-sessions', adoption: 'session-replacement', accepted: null, status: 'unknown' },
  ], hint: 'Announcements do not prove consumption. Active invocations/candidates retain snapshots. No process or session was restarted.' };
}

/** Binding facts describe placement only; CLI/loop revision acceptance never proves session adoption. */
function sessionTransition(config: FactoryConfig, key: string, record: CoreState['bindings'][string], revision: string, stateStatus: string) {
  const base = sessionFacts(config, key, record, revision);
  if (stateStatus !== 'available' || record.status !== 'registered' || !record.placement) return {
    ...base, action: 'observe-session', reason: 'Current placement or installation observation is incomplete; preserve the session and verify its host receipt at a safe boundary',
  };
  const role = base.role;
  if (!Object.hasOwn(config.roles, role!)) return { ...base, action: 'reconcile-placement', reason: 'Recorded role is absent from desired configuration; explicitly hand off active work before replacing or retiring its session' };
  try {
    requireSessionPlacement(config, { role: role!, sessionId: normalizeSession(record).sessionId }, record.placement.kind === 'delegate' ? record.placement.task : undefined);
    return { ...base, action: 'verify-profile', reason: 'Recorded placement matches the desired graph; profile/model consumption remains unobserved. No replacement or restart performed' };
  } catch (error) {
    return { ...base, action: placementChanged(record.placement, base.desiredPlacement!) ? 'reconcile-placement' : 'observe-session', reason: String(error) };
  }
}

/** Report a confirmed graph change separately from an unavailable parent observation. */
function placementChanged(observed: BindingPlacement, desired: ExecutionRole) {
  return desired.placement !== observed.kind || (observed.kind === 'delegate' && desired.parent !== observed.parentRole);
}

function sessionFacts(config: FactoryConfig, key: string, record: CoreState['bindings'][string], revision: string) {
  const role = record.placement?.role ?? (Object.hasOwn(config.roles, key) ? key : null);
  const configured = role !== null && Object.hasOwn(config.roles, role);
  return { key, role, threadId: normalizeSession(record).sessionId, observedPlacement: record.placement ?? null,
    desiredPlacement: role === null ? null : config.topology.actors[role] ?? null,
    profile: configured ? config.roles[role!].profile : null,
    desiredRevision: revision, acceptedRevision: null, profileConsumption: 'unknown', liveness: 'unknown' };
}

function adoptionState(config: FactoryConfig) {
  try {
    const state = coreStore(config).read();
    const pending = state && (state.maintenance || state.relocation || state.restoration);
    const readStatus = state ? 'available' : 'missing';
    return { state, stateStatus: pending ? 'maintenance-pending' : readStatus };
  } catch { return { state: undefined, stateStatus: 'unavailable; preserve originals and use state check/restore/import' }; }
}
