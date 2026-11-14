import type { FactoryConfig } from '../../src/config/config.js';

/** Rename every built-in actor while retaining explicit capabilities and decision scopes. */
export function renameRoles(config: FactoryConfig) {
  const names: Record<string, string> = { supervisor: 'steward', coordinator: 'dispatcher', implementer: 'builder', reviewer: 'auditor', acceptor: 'validator', observer: 'watcher' };
  config.roles = Object.fromEntries(Object.entries(config.roles).map(([name, value]) => [names[name], value]));
  config.topology = { coordinator: names[config.topology.coordinator], observers: config.topology.observers.map(name => names[name]) };
  for (const project of Object.values(config.projects)) {
    const settings = project.githubReadiness!;
    if (settings.decisionRoles) settings.decisionRoles = { review: settings.decisionRoles.review.map(name => names[name]), acceptance: settings.decisionRoles.acceptance.map(name => names[name]) };
    for (const policy of Object.values(settings.decisions ?? {})) policy.roles = policy.roles.map(name => names[name]);
  }
  return names;
}
