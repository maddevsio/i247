import type { FactoryConfig } from '../../src/config/config.js';

/** Rename every built-in actor while retaining explicit capabilities and decision scopes. */
export function renameRoles(config: FactoryConfig, names: Record<string, string> = { supervisor: 'steward', coordinator: 'dispatcher', implementer: 'builder', reviewer: 'auditor', acceptor: 'validator' }) {
  const rename = (id: string) => names[id] ?? id;
  config.roles = Object.fromEntries(Object.entries(config.roles).map(([name, value]) => [rename(name), value]));
  config.topology = { entrypoint: rename(config.topology.entrypoint),
    actors: Object.fromEntries(Object.entries(config.topology.actors).map(([id, placement]) => [rename(id), { ...placement, ...(placement.parent ? { parent: rename(placement.parent) } : {}) }])),
  };
  if (config.workflow?.entry) config.workflow.entry.roles = config.workflow.entry.roles.map(rename);
  for (const stage of Object.values(config.workflow?.stages ?? {})) {
    if ('roles' in stage.owner) stage.owner.roles = stage.owner.roles.map(rename);
  }
  for (const project of [config]) {
    const settings = project.githubReadiness!;
    if (settings.decisionRoles) settings.decisionRoles = { review: settings.decisionRoles.review.map(rename), acceptance: settings.decisionRoles.acceptance.map(rename) };
    for (const policy of Object.values(settings.decisions ?? {})) policy.roles = policy.roles.map(rename);
  }
  return names;
}
