import { VerbRefusal } from '../model/verb-refusal.js';
import type { Capability, FactoryConfig } from './config.js';
export interface Actor { role: string; sessionId: string }

/** Trusted startup identity controls permissions; input cannot select another actor. */
export function authorize(config: FactoryConfig, actor: Actor, capability: Capability): void {
  if (!actor.sessionId.trim() || !Object.hasOwn(config.roles, actor.role) || !config.roles[actor.role].permissions.includes(capability)) throw new VerbRefusal(`Forbidden: ${capability}`);
}
