import type { FactoryConfig } from '../config/config.js';
import { roleCommands, commandHelp } from '../cli/command-catalog.js';
import { readWorkflow, workflowStages, deliveryStageRoles } from '../config/workflow.js';
import { startupContext } from '../bootstrap/bootstrap.js';

/** Resolve intent from the same graph, permissions and context as startup. */
export function preflightExpectations(config: FactoryConfig, role: string, project: string, configPath: string) {
  const context = JSON.parse(startupContext(config, role, project, configPath));
  const model = readWorkflow(config, config.projects[project]);
  const stages = model ? workflowStages(model).filter(stage => stage.roles.includes(role)) : [];
  const allowed = roleCommands(config, role).map(row => row.command.slice(5));
  const verbs = new Set(['briefing', 'task-status']);
  for (const stage of stages) {
    if (stage.criteria.some(row => row.source === 'result')) { verbs.add('task-start'); verbs.add('task-impl'); }
    if (stage.criteria.some(row => row.source === 'ci')) verbs.add('ci-status');
    if ('decision' in stage.owner) verbs.add(stage.owner.decision === 'review' && allowed.includes('review') ? 'review' : 'decide');
  }
  if (model && deliveryStageRoles(model).includes(role)) verbs.add('deliver');
  if (role === config.topology.coordinator) { verbs.add('board'); verbs.add('task-assign'); }
  const expected = [...verbs].filter(verb => allowed.includes(verb));
  return {
    allowed, expected,
    files: [...new Set<string>([...Object.values(config.projects[project].context).filter(path => path !== config.projects[project].context.directory), ...(config.roles[role].context ?? []).map(row => row.path)])],
    human: context.humanContact as 'none' | 'inform' | 'ask',
    contact: role === config.topology.coordinator ? Object.entries(config.roles).find(([, settings]) => settings.permissions.includes('supervision.read'))?.[0] ?? 'operator' : config.topology.coordinator,
    stages,
    help: expected.map(verb => commandHelp(config, role, verb, project, configPath)),
  };
}
