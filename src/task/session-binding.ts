import type { FactoryConfig } from '../config/config.js';
import type { Actor } from '../config/authorization.js';
import { coreStore } from '../config/state/core-store.js';
import { registerBinding } from '../config/state/bindings.js';

/** Called after verified task-start readback; the GitHub assignment remains authority. */
export function recordStartedSession(config: FactoryConfig, actor: Actor, issue: string, requestId: string) {
  if (!coreStore(config).read()) return { status: 'unknown', recovery: 'Initialize/restore installation state, then explicitly register the observed session' };
  coreStore(config).update((state, save) => {
    if (!state) return;
    state.recovery = { hold: state.recovery.hold, status: 'unknown', source: `Verified new task-start ${issue}:${requestId}; external work requires fresh reconciliation`, at: null };
    save(state);
  });
  const key = `role-session:${actor.role}:${actor.sessionId}`;
  registerBinding(config, key, actor.sessionId, `task-start:${issue}:${requestId}`);
  return { status: 'registered', key, authority: 'External verified assignment; routing registry grants no authority' };
}
