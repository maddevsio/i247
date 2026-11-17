import type { FactoryConfig } from '../config.js';
import { coreStore } from './core-store.js';
import { VerbRefusal } from '../../model/verb-refusal.js';
import { bindingPlacementSchema, type BindingPlacement, type CoreState } from './state-schema.js';
import type { Actor } from '../authorization.js';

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
  const threadId = pin ?? (registered?.status === 'registered' ? registered.threadId : undefined);
  return { key, threadId, stateStatus, provenance: pin ? 'config-pin' : threadId ? 'runtime-registered' : 'unresolved',
    mismatch: Boolean(pin && registered && pin !== registered.threadId), registered: registered ?? null,
    liveness: 'unknown', recovery: threadId ? null : `Observe an existing thread, then state bind --key ${key} --value <actual-thread-id>; no thread was created` };
}

export function registerBinding(config: FactoryConfig, key: string, threadId: string, source: string, placement?: BindingPlacement) {
  key = key.trim(); threadId = threadId.trim(); source = source.trim();
  if (!key || key === '__proto__' || !threadId || !source) throw new VerbRefusal('Binding requires key, observed actual thread ID and source provenance');
  const store = coreStore(config);
  return store.update((state, save) => {
    if (!state) throw new VerbRefusal('State uninitialized; initialize/import explicitly before registering bindings');
    const configured = config.topology.roles?.[key];
    if (configured?.placement === 'delegate') throw new VerbRefusal('Delegate bindings require a task-scoped instance key and actual parent/thread/task receipt; never bind a global worker role ID');
    const metadata = placement ?? (configured ? { kind: 'standalone' as const, role: key } : undefined);
    if (metadata) {
      bindingPlacementSchema.parse(metadata);
      validatePlacement(config, metadata, state.bindings);
      const expected = metadata.kind === 'delegate' ? sessionBindingKey(metadata.role, threadId, metadata.task) : metadata.role;
      if (key !== expected) throw new VerbRefusal(`Placement binding key must be ${expected}; preserve the actual host receipt`);
    }
    state.bindings[key] = { threadId, source, observedAt: new Date().toISOString(), status: 'registered', ...(metadata ? { placement: metadata } : {}) };
    save(state);
    return { key, registered: state.bindings[key], pinned: resolveBinding(config, key).provenance === 'config-pin' };
  });
}

export function sessionBindingKey(role: string, thread: string, task: string) {
  return `role-session:${role}:${thread}:${task}`;
}

/** Observed placement never supplies GitHub assignment authority. Missing host facts stay unknown. */
export function requireSessionPlacement(config: FactoryConfig, actor: Actor, task?: string) {
  const expected = config.topology.roles?.[actor.role];
  if (!expected) return;
  const bindings = coreStore(config).read()?.bindings ?? {};
  if (expected.placement === 'delegate' && !task) throw new VerbRefusal('Delegate placement requires the actual task and host parent/thread receipt');
  const key = expected.placement === 'delegate' ? sessionBindingKey(actor.role, actor.sessionId, task!) : actor.role;
  const record = observedSession(bindings, key, actor);
  if (record && record.threadId !== actor.sessionId) throw new VerbRefusal(`Recorded session for ${actor.role} differs; reconcile the actual host receipt before writing`);
  if (expected.placement === 'delegate') requireDelegateReceipt(record, actor, task!, key);
  if (record?.placement) validatePlacement(config, record.placement, bindings);
  return record;
}

function observedSession(bindings: CoreState['bindings'], key: string, actor: Actor) {
  return bindings[key] ?? Object.values(bindings).find(record => record.threadId === actor.sessionId && record.placement?.role === actor.role);
}

function requireDelegateReceipt(record: CoreState['bindings'][string] | undefined, actor: Actor, task: string, key: string) {
  const placement = record?.placement;
  if (!placement || record!.status !== 'registered') throw new VerbRefusal(`Missing current delegate placement receipt for ${key}; observe/register the actual parent thread and task before admission`);
  if (placement.kind !== 'delegate' || placement.role !== actor.role || placement.task !== task) throw new VerbRefusal('Recorded placement belongs to another role or task; reconcile the actual host receipt before admission');
}

function validatePlacement(config: FactoryConfig, placement: BindingPlacement, bindings: CoreState['bindings']) {
  const expected = config.topology.roles?.[placement.role];
  if (!expected || expected.placement !== placement.kind) throw new VerbRefusal(`Placement for ${placement.role} conflicts with the configured graph; reconcile this session explicitly, preserving active work`);
  if (placement.kind !== 'delegate') return;
  if (expected.parent !== placement.parentRole) throw new VerbRefusal(`Parent for ${placement.role} must be ${expected.parent}; reconcile the actual host parent before continuing`);
  const parent = Object.entries(bindings).find(([key, record]) => record.threadId === placement.parentThreadId && record.status === 'registered'
    && (record.placement?.role === placement.parentRole || key === placement.parentRole));
  if (!parent) throw new VerbRefusal(`Parent thread ${placement.parentThreadId} is unobserved for ${placement.parentRole}; register the actual parent receipt first`);
  const pin = configuredPin(config, placement.parentRole);
  if (pin && pin !== placement.parentThreadId) throw new VerbRefusal('Actual parent thread conflicts with its explicit configuration pin; reconcile the mismatch before continuing');
}

function configuredPin(config: FactoryConfig, key: string) {
  if (key === 'supervision') return config.supervisor?.threadId;
  if (key === 'delivery-authority') return config.deliveryAuthority?.threadId;
  const threads = config.scheduling?.threads;
  return threads && Object.hasOwn(threads, key) ? threads[key] : undefined;
}
