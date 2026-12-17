import type { FactoryConfig } from '../config.js';
import { coreStore } from './core-store.js';

/** Operational facts are visible to returning roles; absence/corruption never becomes safety evidence. */
export function stateContext(config: FactoryConfig) {
  try {
    const state = coreStore(config).read();
    if (!state) return { status: 'unknown', next: 'Inspect state status; restore/import or explicitly initialize with loss acknowledgement' };
    return { status: 'observed', lifecycle: state.lifecycle, installation: state.installation, stop: state.stop, pending: state.pending,
      recovery: state.recovery, guards: state.guards, maintenance: state.maintenance ?? state.relocation ?? state.restoration ?? null,
      roleSessions: Object.entries(state.bindings).filter(([key]) => key.startsWith('role-session:')),
      handovers: Object.keys(state.handovers).length };
  } catch { return { status: 'unavailable', next: 'Preserve originals; state check and explicit snapshot restore/import are required' }; }
}
