import type { Caller } from '../ade/caller.js';
import { z } from 'zod';
import type { FactoryConfig } from '../config/config.js';
import { roleCommands, commandHelp } from '../cli/command-catalog.js';
import { readWorkflow, workflowStages, deliveryStageRoles } from '../config/workflow.js';
import { startupContext } from '../bootstrap/bootstrap.js';

const contactSchema = z.object({ humanContact: z.enum(['none', 'inform', 'ask']) });

/** Resolve intent from the same graph, permissions and context as startup. */
export function preflightExpectations(config: FactoryConfig, role: string, project: string, configPath: string, caller?: Caller) {
  const context = contactSchema.parse(JSON.parse(startupContext(config, role, project, configPath, undefined, true, caller)));
  const model = readWorkflow(config, config);
  const stages = model ? workflowStages(model).filter(stage => stage.roles.includes(role)) : [];
  const allowed = roleCommands(config, role).map(row => row.command.slice('i247 '.length));
  const verbs = new Set(['briefing', 'task-status']);
  for (const stage of stages) {
    if (stage.criteria.some(row => row.source === 'result')) { verbs.add('task-start'); verbs.add('task-impl'); }
    if (stage.criteria.some(row => row.source === 'ci')) verbs.add('ci-status');
    if ('decision' in stage.owner) verbs.add(stage.owner.decision === 'review' && allowed.includes('review') ? 'review' : 'decide');
  }
  if (model && deliveryStageRoles(model).includes(role)) verbs.add('deliver');
  if (config.roles[role].permissions.includes('task.assign')) { verbs.add('board'); verbs.add('task-assign'); }
  const expected = [...verbs].filter(verb => allowed.includes(verb));
  return {
    allowed, expected,
    files: [...new Set<string>([...Object.values(config.context).filter(path => path !== config.context.directory), ...(config.roles[role].context ?? []).map(row => row.path)])],
    human: context.humanContact,
    contact: questionRoute(config, role),
    stages,
    help: expected.map(verb => commandHelp(config, role, verb, project, configPath, caller?.backend)),
  };
}

function questionRoute(config: FactoryConfig, role: string) {
  if (config.roles[role].permissions.includes('task.assign')) {
    const supervisors = Object.keys(config.topology.actors).filter(id =>
      config.topology.actors[id].placement === 'standalone' && config.roles[id].permissions.includes('supervision.read'));
    return supervisors.length === 1 ? supervisors[0] : 'configured supervision route';
  }
  return config.workflow?.entry?.roles.join(', ') ?? 'Missing workflow.entry.roles; configure explicit planning actors';
}
