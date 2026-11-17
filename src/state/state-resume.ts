import type { FactoryConfig } from '../config/config.js';
import { coreStore } from '../config/state/core-store.js';
import { VerbRefusal } from '../model/verb-refusal.js';

/** Records an explicit OWNER instruction through the trusted local operator boundary; starts nothing. */
export function resumeOwnerStop(config: FactoryConfig, acknowledgement: string, source: string) {
  if (acknowledgement !== `owner-resume:${config.id}` || !source.trim()) throw new VerbRefusal('Resume requires owner-resume:<id> and the explicit OWNER instruction provenance in --text');
  return coreStore(config).update((state, save) => {
    if (!state) throw new VerbRefusal('State absent; restore/import first. OWNER resume cannot reconstruct unknown obligations');
    state.stop = { active: false, source };
    state.recovery.hold = false;
    save(state);
    return { recorded: state.stop, processesRestarted: false, sessionsCreated: false, obligations: state.pending };
  });
}
