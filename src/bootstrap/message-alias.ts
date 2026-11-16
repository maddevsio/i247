import type { FactoryConfig } from '../config/config.js';
/** The recorded assignment name is the message name; unassigned roles use their prefix. */
export function alias(config: FactoryConfig, roleId: string, assigned?: string) {
  return assigned ?? config.roles[roleId].alias ?? roleId;
}
