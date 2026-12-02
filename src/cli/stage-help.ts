import { loadConfig } from '../config/file.js';
import * as githubContext from './github-cli-context.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import * as taskStatus from '../task/status.js';
import * as candidate from '../task/candidate.js';
import type { FactoryConfig } from '../config/config.js';
import { deliveryStages, type Workflow } from '../config/workflow.js';
import { roleCommands } from './command-catalog.js';

/** Map resolved evidence sources and ownership to existing verbs, never stage names. */
export function stageCommands(config: FactoryConfig, role: string, model: Workflow, stageId: string | undefined) {
  if (!stageId) return [];
  const available = roleCommands(config, role);
  const stage = model.stages[stageId];
  if (!stage || !stage.roles.includes(role)) return [];
  const commands = new Map<string, string>();
  const delivery = deliveryStages(model);
  const add = (names: string[], why: string) => names.forEach(name => commands.set(`i247 ${name}`, why));
  if (stage.terminal) add(['task-status', 'task-cleanup'], stage.output ?? stageId);
  else if (delivery.length === 1 && stageId === delivery[0].id && stage.criteria.length === 0) add(['pr-status', 'deliver'], stage.output ?? stageId);
  else {
    for (const row of stage.criteria) {
      const statusCommands = row.source === 'ci' ? ['pr-status', 'ci-status'] : ['pr-status', 'decide'];
      add(row.source === 'result' ? ['task-start', 'task-impl'] : statusCommands, row.meaning);
    }
  }
  return available.filter(entry => commands.has(entry.command)).map(entry => ({ ...entry, description: commands.get(entry.command)! }));
}

/** Legacy projects retain role help; configured workflows use the live stage projection. */
export function focusedCommands(values: Record<string, string | boolean | undefined>) {
  if (!values.config) throw new VerbRefusal('Role-scoped help requires --config');
  const config = loadConfig(String(values.config));
  let entries = roleCommands(config, String(values.role));
  if (values.issue) {
    if (!/^[1-9][0-9]*$/.test(String(values.issue))) throw new VerbRefusal('Stage help requires a positive --issue');
    const { settings } = githubContext.githubCommandContext({ ...values, project: config.id } as Record<string, string | undefined>, false);
    if (settings.workflow) {
      const status = candidate.taskCandidate(settings, taskStatus.projectTaskStatus(settings, Number(values.issue)), config);
      entries = stageCommands(config, String(values.role), settings.workflow, status.stage);
    }
  }
  return entries;
}
