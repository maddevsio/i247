import type { FactoryConfig } from '../config.js';
import { coreStore } from './core-store.js';
import { VerbRefusal } from '../../model/verb-refusal.js';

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

export function registerBinding(config: FactoryConfig, key: string, threadId: string, source: string) {
  key = key.trim(); threadId = threadId.trim(); source = source.trim();
  if (!key || key === '__proto__' || !threadId || !source) throw new VerbRefusal('Binding requires key, observed actual thread ID and source provenance');
  const store = coreStore(config);
  return store.update((state, save) => {
    if (!state) throw new VerbRefusal('State uninitialized; initialize/import explicitly before registering bindings');
    state.bindings[key] = { threadId, source, observedAt: new Date().toISOString(), status: 'registered' };
    save(state);
    return { key, registered: state.bindings[key], pinned: resolveBinding(config, key).provenance === 'config-pin' };
  });
}

function configuredPin(config: FactoryConfig, key: string) {
  if (key === 'supervision') return config.supervisor?.threadId;
  if (key === 'delivery-authority') return config.deliveryAuthority?.threadId;
  const threads = config.scheduling?.threads;
  return threads && Object.hasOwn(threads, key) ? threads[key] : undefined;
}
