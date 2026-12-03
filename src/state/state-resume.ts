import type { FactoryConfig } from '../config/config.js';
import { coreStore } from '../config/state/core-store.js';
import { VerbRefusal } from '../model/verb-refusal.js';

/** Records an explicit OWNER instruction through the trusted local operator boundary; starts nothing. */
export function resumeOwnerStop(config: FactoryConfig, acknowledgement: string, source: string) {
  return recordOwnerStop(config, acknowledgement, source, 'resume');
}

export function setOwnerStop(config: FactoryConfig, acknowledgement: string, source: string) {
  return recordOwnerStop(config, acknowledgement, source, 'stop');
}

function recordOwnerStop(config: FactoryConfig, acknowledgement: string, source: string, action: 'stop' | 'resume') {
  if (acknowledgement !== `owner-${action}:${config.id}` || !source.trim()) throw new VerbRefusal(`OWNER ${action} requires owner-${action}:<id> and the explicit OWNER instruction provenance in --text`);
  return coreStore(config).update((state, save) => {
    if (!state) throw new VerbRefusal('State absent; restore/import first. OWNER instruction cannot reconstruct unknown obligations');
    state.stop = { active: action === 'stop', source };
    if (action === 'resume') state.recovery.hold = false;
    save(state);
    return { recorded: state.stop, processesRestarted: false, sessionsCreated: false, obligations: state.pending };
  });
}
