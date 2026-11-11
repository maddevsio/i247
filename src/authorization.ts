import type { Capability, FactoryConfig } from './config.js';
import type { Actor } from './domain/types.js';

/** Trusted startup identity controls permissions; input cannot select another actor. */
export function authorize(config: FactoryConfig, actor: Actor, capability: Capability): void {
  if (!actor.sessionId.trim() || !Object.hasOwn(config.roles, actor.role) || !config.roles[actor.role].permissions.includes(capability)) throw new Error(`Forbidden: ${capability}`);
}
