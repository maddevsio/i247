import type { FactoryConfig } from '../config/config.js';
import { coreStore } from '../config/state/core-store.js';
import { VerbRefusal } from '../model/verb-refusal.js';

/** Operator-selected guard inventory is observed, never inferred from absent receipts. */
export function registerGuard(config: FactoryConfig, name: string, value: string, source: string) {
  const pid = Number(value);
  if (!name || !source || !Number.isSafeInteger(pid) || pid <= 0) throw new VerbRefusal('Guard registration requires name, positive PID and source provenance');
  try { process.kill(pid, 0); }
  catch { throw new VerbRefusal('Guard registration requires an observed live process before its controlled stop; missing evidence remains unknown'); }
  return coreStore(config).update((state, save) => {
    if (!state) throw new VerbRefusal('Initialize or restore managed state before guard registration');
    state.guards[name] = { pid, source, observedAt: new Date().toISOString() };
    save(state);
    return { name, registered: state.guards[name], authority: 'No authority, liveness guarantee or permission to restart granted' };
  });
}
