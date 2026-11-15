import type { FactoryConfig } from '../config/config.js';

/** Visible communication label; authority still comes from trusted identity. */
export function senderTag(config: FactoryConfig, projectId: string, roleId: string, alias?: string) {
  const role = config.roles[roleId];
  const defaults: Record<string, string> = { supervisor: 'SUPER', implementer: 'IMP-{N}', reviewer: 'REV-{N}', acceptor: 'ACC-{N}' };
  const template = role.senderTag ?? (roleId === config.topology.coordinator ? 'CRD-{N}' : defaults[roleId] ?? `${roleId.toUpperCase()}-{N}`);
  if (!alias) return template.replaceAll('-{N}', '').replaceAll('{N}', '');
  return config.projects[projectId].senderNames?.[alias] ?? template.replaceAll('{N}', alias.slice(roleId.length + 1));
}
