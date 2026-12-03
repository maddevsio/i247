import { persistedLimits } from '../config/state/state-schema.js';
import type { FactoryConfig } from '../config/config.js';
import { coreStore } from '../config/state/core-store.js';
import { requireStoppedWriters } from '../config/state/state-admission.js';
import { VerbRefusal } from '../model/verb-refusal.js';

/** Resolution records evidence for one obligation; it never performs the external action. */
export function resolveObligation(config: FactoryConfig, id: string, disposition: string, source: string) {
  if (!id.trim() || !['observed-resolved', 'handed-off'].includes(disposition) || !source.trim()) throw new VerbRefusal('Select a pending --key, observed-resolved or handed-off --value, and source evidence in --text');
  return coreStore(config).update((state, save) => {
    if (!state) throw new VerbRefusal('State missing; restore/import before reconciliation');
    const receiptKey = JSON.stringify(id);
    const previous = state.resolutions?.[receiptKey];
    const pending = state.pending.find(record => record.id === id);
    if (!pending) {
      if (previous?.disposition === disposition && previous.evidence === source) return { alreadyRecorded: true, resolution: previous };
      throw new VerbRefusal('Pending obligation not found; no completion invented');
    }
    const resolution = { ...pending, disposition: disposition as 'observed-resolved' | 'handed-off', evidence: source, at: new Date().toISOString() };
    state.resolutions ??= {};
    // Only completed evidence is bounded; unresolved obligations are never evicted.
    const keys = Object.keys(state.resolutions);
    if (!Object.hasOwn(state.resolutions, receiptKey) && keys.length >= persistedLimits.resolutionReceiptLimit) delete state.resolutions[keys[0]];
    state.resolutions[receiptKey] = resolution;
    state.pending = state.pending.filter(record => record.id !== id);
    state.recovery.status = 'unknown';
    save(state);
    return { resolution, basis: 'Operator evidence only; no external task, loan or process changed' };
  });
}

/** A trusted operator declares observed external reconciliation; no task/loan is silently resolved. */
export function reconcileExternal(config: FactoryConfig, acknowledgement: string, source: string) {
  if (acknowledgement !== 'external-obligations-reconciled' || !source.trim()) throw new VerbRefusal('Reconciliation requires explicit external-obligations-reconciled acknowledgement and source evidence in --text');
  return coreStore(config).update((state, save) => {
    if (!state) throw new VerbRefusal('State missing; restore/import before reconciliation');
    requireStoppedWriters(state);
    if (state.pending.length || state.application?.pending.length) throw new VerbRefusal('Known obligations remain pending; reconcile or hand them off explicitly before recording a clean boundary');
    state.recovery = { hold: state.recovery.hold, status: 'operator-reconciled', source, at: new Date().toISOString() };
    save(state);
    return { status: state.recovery, basis: 'Trusted operator declaration; no remote action, loan return or task result invented' };
  });
}
