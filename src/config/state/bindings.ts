import type { FactoryConfig } from '../config.js';
import { coreStore } from './core-store.js';
import { VerbRefusal } from '../../model/verb-refusal.js';
import { bindingPlacementSchema, type BindingPlacement, type CoreState } from './schema.js';
import type { Actor } from '../authorization.js';
import { normalizeSession, type Session } from '../../model/session.js';

/** Routing is observation, never trusted role/session authorization. */
export function resolveBinding(config: FactoryConfig, key: string) {
  const pin = configuredPin(config, key);
  let registered;
  let stateStatus = 'available';
  try {
    const bindings = coreStore(config).read()?.bindings;
    registered = bindings && Object.hasOwn(bindings, key) ? bindings[key] : undefined;
  }
  catch { stateStatus = 'unavailable; preserve originals and restore/import explicitly'; }
  const observation = registered && normalizeSession(registered);
  const session = resolvedSession(pin, registered);
  const mismatch = pinMismatch(pin, observation);
  const threadId = session?.backend === 't3' ? session.sessionId : undefined;
  const runtimeProvenance = session ? 'runtime-registered' : 'unresolved';
  return { key, session, threadId, link: bindingLink(config.t3?.environmentId, threadId), stateStatus, provenance: pin ? 'config-pin' : runtimeProvenance,
    mismatch, registered: registered ?? null,
    liveness: 'unknown', recovery: session ? null : `Observe an existing thread, then state bind --key ${key} --value <actual-thread-id>; no thread was created` };
}

function resolvedSession(pin: string | undefined, record: CoreState['bindings'][string] | undefined): Session | undefined {
  if (pin) return { backend: 't3', sessionId: pin };
  if (record?.status === 'registered') return normalizeSession(record);
}

function pinMismatch(pin: string | undefined, observation: Session | undefined) {
  return Boolean(pin && observation && (observation.backend !== 't3' || pin !== observation.sessionId));
}

function bindingLink(environment: string | undefined, threadId: string | undefined) {
  return environment && threadId ? `t3-thread://v2/${environment}/${encodeURIComponent(threadId)}` : null;
}

export function registerBinding(config: FactoryConfig, key: string, threadId: string, source: string, placement?: BindingPlacement, session?: Session) {
  key = key.trim(); threadId = threadId.trim(); source = source.trim();
  if (!key || key === '__proto__' || !threadId || !source) throw new VerbRefusal('Binding requires key, observed actual thread ID and source provenance');
  if (session && session.sessionId !== threadId) throw new VerbRefusal('Observed session ID must match --value');
  const store = coreStore(config);
  return store.update((state, save) => {
    if (!state) throw new VerbRefusal('State uninitialized; initialize/import explicitly before registering bindings');
    const configured = Object.hasOwn(config.topology.actors, key) ? config.topology.actors[key] : undefined;
    if (configured?.placement === 'delegate') throw new VerbRefusal('Delegate bindings require a task-scoped instance key and actual parent/thread/task receipt; never bind a global worker role ID');
    const metadata = placement ?? (configured ? { kind: 'standalone' as const, role: key } : undefined);
    validateRegistration(config, state.bindings, key, threadId, metadata, session);
    state.bindings[key] = { ...(session ? { session } : { threadId }), source, observedAt: new Date().toISOString(), status: 'registered', ...(metadata ? { placement: metadata } : {}) };
    save(state);
    return { key, registered: state.bindings[key], pinned: resolveBinding(config, key).provenance === 'config-pin' };
  });
}

function validateRegistration(config: FactoryConfig, bindings: CoreState['bindings'], key: string, threadId: string,
  metadata: BindingPlacement | undefined, session: Session | undefined) {
  if (!metadata) {
    if (session?.backend === 'orca') throw new VerbRefusal('Orca binding requires explicit role placement');
    return;
  }
  bindingPlacementSchema.parse(metadata);
  validatePlacement(config, metadata, bindings, session?.backend);
  const expected = metadata.kind === 'delegate' ? sessionBindingKey(metadata.role, threadId, metadata.task) : metadata.role;
  if (key !== expected) throw new VerbRefusal(`Placement binding key must be ${expected}; preserve the actual host receipt`);
}

export function sessionBindingKey(role: string, thread: string, task: string) {
  return `role-session:${role}:${thread}:${task}`;
}

/** New starts require host receipts; existing writes validate observed placement without making routing an authority gate. */
export function requireSessionPlacement(config: FactoryConfig, actor: Actor, task?: string, requireReceipt = true) {
  const expected = Object.hasOwn(config.topology.actors, actor.role) ? config.topology.actors[actor.role] : undefined;
  if (!expected) return;
  const bindings = coreStore(config).read()?.bindings ?? {};
  const key = placementKey(expected.placement, actor, task, requireReceipt);
  if (key === undefined) return;
  const record = admissionRecord(bindings, key, actor, requireReceipt);
  if (record && normalizeSession(record).sessionId !== actor.sessionId) throw new VerbRefusal(`Recorded session for ${actor.role} differs; reconcile the actual host receipt before writing`);
  if (expected.placement === 'delegate' && requireReceipt) requireDelegateReceipt(record, actor, task!, key);
  if (record?.placement) validatePlacement(config, record.placement, bindings, normalizeSession(record).backend);
  return record;
}

function placementKey(placement: 'standalone' | 'delegate', actor: Actor, task: string | undefined, requireReceipt: boolean) {
  if (placement === 'standalone') return actor.role;
  if (task) return sessionBindingKey(actor.role, actor.sessionId, task);
  if (requireReceipt) throw new VerbRefusal('Delegate placement requires the actual task and host parent/thread receipt');
}

function admissionRecord(bindings: CoreState['bindings'], key: string, actor: Actor, requireReceipt: boolean) {
  const record = observedSession(bindings, key, actor);
  if (!requireReceipt && (!record?.placement || normalizeSession(record).sessionId !== actor.sessionId)) return undefined;
  return record;
}

function observedSession(bindings: CoreState['bindings'], key: string, actor: Actor) {
  return bindings[key] ?? Object.values(bindings).find(record => normalizeSession(record).sessionId === actor.sessionId && record.placement?.role === actor.role);
}

function requireDelegateReceipt(record: CoreState['bindings'][string] | undefined, actor: Actor, task: string, key: string) {
  const placement = record?.placement;
  if (!placement || record!.status !== 'registered') throw new VerbRefusal(`Missing current delegate placement receipt for ${key}; observe/register the actual parent thread and task before admission`);
  if (placement.kind !== 'delegate' || placement.role !== actor.role || placement.task !== task) throw new VerbRefusal('Recorded placement belongs to another role or task; reconcile the actual host receipt before admission');
}

/** Check the parent of an observed delegate before suggesting an explicit bind. */
export function checkBindingPlacement(config: FactoryConfig, placement: BindingPlacement) {
  validatePlacement(config, placement, coreStore(config).read()?.bindings ?? {});
}

function validatePlacement(config: FactoryConfig, placement: BindingPlacement, bindings: CoreState['bindings'], backend = 't3' as Session['backend']) {
  const expected = Object.hasOwn(config.topology.actors, placement.role) ? config.topology.actors[placement.role] : undefined;
  if (!expected || expected.placement !== placement.kind) throw new VerbRefusal(`Placement for ${placement.role} conflicts with the configured graph; reconcile this session explicitly, preserving active work`);
  if (placement.kind !== 'delegate') return;
  if (expected.parent !== placement.parentRole) throw new VerbRefusal(`Parent for ${placement.role} must be ${expected.parent}; reconcile the actual host parent before continuing`);
  const parent = Object.entries(bindings).find(([key, record]) => normalizeSession(record).backend === backend && normalizeSession(record).sessionId === placement.parentThreadId && record.status === 'registered'
    && (record.placement?.role === placement.parentRole || key === placement.parentRole));
  if (!parent) throw new VerbRefusal(`Parent thread ${placement.parentThreadId} is unobserved for ${placement.parentRole}; register the actual parent receipt first`);
  const pin = configuredPin(config, placement.parentRole);
  if (pin && (backend !== 't3' || pin !== placement.parentThreadId)) throw new VerbRefusal('Actual parent thread conflicts with its explicit configuration pin; reconcile the mismatch before continuing');
}

export function configuredPin(config: FactoryConfig, key: string) {
  if (key === 'supervision') return config.supervisor?.threadId;
  if (key === 'delivery-authority') return config.deliveryAuthority?.threadId;
  const threads = config.scheduling?.threads;
  return threads && Object.hasOwn(threads, key) ? threads[key] : undefined;
}
