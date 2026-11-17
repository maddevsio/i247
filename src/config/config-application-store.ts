import type { FactoryConfig } from './config.js';
import type { ApplicationState } from './config-application.js';
import { coreStore } from './state/core-store.js';
import { VerbRefusal } from '../model/verb-refusal.js';

/** Application evidence shares the serialized installation record. */
export function applicationStore(config: FactoryConfig) {
  const store = coreStore(config);
  return {
    read: () => store.read()?.application,
    update<T>(operation: (state: ApplicationState | undefined, save: (state: ApplicationState) => void) => T): T {
      return store.update((core, persist) => {
        if (!core) throw new VerbRefusal('Managed state missing; explicitly initialize/import or restore before config apply');
        return operation(core.application, application => { core.application = application; persist(core); });
      });
    },
  };
}
