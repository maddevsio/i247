import type { FactoryConfig } from '../../config/config.js';
import { resolveBinding } from '../../config/state/bindings.js';

/** Standalone subjects derive identity from the configured audience. */
export function observationSubjects(config: FactoryConfig) {
  const audience = observationAudience(config, config.sensors?.['thread-observation']?.audience ?? []);
  return [...new Set(audience)].map(role => ({
    role, key: role, placement: config.topology.actors[role],
    recipientRole: null, recipientThreadId: null, binding: resolveBinding(config, role),
  }));
}

export function observationAudience(config: FactoryConfig, audience: string[]) {
  return audience.filter(role => Object.hasOwn(config.topology.actors, role)
    && config.topology.actors[role].placement === 'standalone');
}
