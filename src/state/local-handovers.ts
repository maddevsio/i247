import type { FactoryConfig } from '../config/config.js';
import type { HandoverDriver } from '../bootstrap/handover-records.js';
import { coreStore } from '../config/state/core-store.js';
import { VerbRefusal } from '../model/verb-refusal.js';

/** Latest checkpoint per role/session; never evict an obligation to meet the bound. */
export function localHandovers(config: FactoryConfig): HandoverDriver {
  const store = coreStore(config);
  return {
    read: () => {
      const state = store.read();
      if (!state || state.lifecycle !== 'initialized') throw new VerbRefusal('Local handover checkpoints unknown: managed installation missing or uninitialized');
      if ([state.maintenance, state.relocation, state.restoration].some(Boolean)) throw new VerbRefusal('Local handover checkpoints unknown: installation maintenance pending; finish the recorded operation before reading checkpoints');
      return Object.values(state.handovers);
    },
    append(record) {
      store.update((state, save) => {
        if (!state || state.lifecycle !== 'initialized') throw new VerbRefusal('Managed state missing or uninitialized; reconcile sources before recording a handover');
        const key = JSON.stringify([record.role, record.session]);
        if (state.handovers[key] && Date.parse(state.handovers[key].recordedAt) > Date.parse(record.recordedAt)) return;
        if (!Object.hasOwn(state.handovers, key) && Object.keys(state.handovers).length >= config.state.maxHandovers) throw new VerbRefusal('Handover bound reached; explicitly reconcile old checkpoints and obligations before removal');
        state.handovers[key] = { ...record, source: `handover record:${record.session}` };
        save(state);
      });
    },
  };
}
