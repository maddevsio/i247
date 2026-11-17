import type { FactoryConfig } from '../config/config.js';
import type { Actor } from '../config/authorization.js';
import { coreStore } from '../config/state/core-store.js';

/** Called after verified task-start readback; the GitHub assignment remains authority. */
export function recordStartedSession(config: FactoryConfig, actor: Actor, issue: string, requestId: string) {
  return coreStore(config).update((state, save) => {
    if (!state) return { status: 'unknown', recovery: 'Initialize/restore installation state, then explicitly register the observed session' };
    const key = `role-session:${actor.role}:${actor.sessionId}`;
    state.recovery = { hold: state.recovery.hold, status: 'unknown', source: `Verified new task-start ${issue}:${requestId}; external work requires fresh reconciliation`, at: null };
    state.bindings[key] = { threadId: actor.sessionId, source: `task-start:${issue}:${requestId}`, observedAt: new Date().toISOString(), status: 'registered' };
    save(state);
    return { status: 'registered', key, authority: 'External verified assignment; routing registry grants no authority' };
  });
}
