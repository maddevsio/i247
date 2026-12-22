import type { FactoryConfig } from '../config/config.js';
import type { Actor } from '../config/authorization.js';
import { coreStore } from '../config/state/core-store.js';
import { requireSessionPlacement, sessionBindingKey } from '../config/state/bindings.js';

/** Called after verified task-start readback; the GitHub assignment remains authority. */
export function recordStartedSession(config: FactoryConfig, actor: Actor, issue: string, requestId: string) {
  const observed = requireSessionPlacement(config, actor, issue);
  return coreStore(config).update((state, save) => {
    if (!state) return { status: 'unknown', recovery: 'Initialize/restore installation state, then explicitly register the observed session' };
    const key = config.topology.actors?.[actor.role]?.placement === 'delegate'
      ? sessionBindingKey(actor.role, actor.sessionId, issue) : `role-session:${actor.role}:${actor.sessionId}`;
    state.recovery = { hold: state.recovery.hold, status: 'unknown', source: `Verified new task-start ${issue}:${requestId}; external work requires fresh reconciliation`, at: null };
    state.bindings[key] = { ...(observed ?? { threadId: actor.sessionId }), source: `task-start:${issue}:${requestId}`, observedAt: new Date().toISOString(), status: 'registered' };
    save(state);
    return { status: 'registered', key, authority: 'External verified assignment; routing registry grants no authority' };
  });
}
