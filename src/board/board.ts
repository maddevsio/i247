import { observeQueueAssignments } from '../runtime/management-queue-observation.js';
import { selectedConfigSource } from '../config/config-source.js';
import { taskFieldsDriver } from '../task-fields/task-fields-driver.js';
import { readWorkflow, workflowStages } from '../config/workflow.js';
import { observeBoard } from './board-observation.js';
import { boardRow } from './board-row.js';

import type { FactoryConfig } from '../config/config.js';
import { localInventory } from '../findings/local-service.js';
import { rankedPriorities } from '../config/task-priority.js';

/** One shared stage count over the already classified board rows; every renderer and sensor consumes this result. */
export function boardStageCounts(tasks: { stage?: string }[], stages: string[]) {
  return Object.fromEntries(stages.map(stage => [stage, tasks.filter(task => task.stage === stage).length]));
}

/** One bounded issue list and PR list plus one detail per linked PR; CI is scoped to each candidate identity. No writes. */
export function projectBoard(config: FactoryConfig, projectId: string, now = Date.now()) {
  const project = (config.id === projectId) ? config : undefined;
  if (!project?.githubReadiness) throw new Error('Project has no configured GitHub readiness contract');
  const settings = { ...project.githubReadiness, invocationConfigPath: selectedConfigSource(config, 'invocation'), policy: project.policy, stalled: project.tasks.stall, workflow: readWorkflow(config, project) };
  const { issues, pulls, ciByHead, catalog } = observeBoard(project);
  taskFieldsDriver(project).validatePriorityCatalog(project.priorities, catalog);
  const assignments = observeQueueAssignments(config);
  const tasks = issues.filter(issue => issue.state === 'open' && !issue.labels.some(label => label.name === 'finding')).sort((a, b) => a.number - b.number).map(issue => {
    return boardRow(issue, { config, project, settings, issues, pulls, fieldId: catalog.field.id, ciByHead, now, assignments });
  });
  const priorities = rankedPriorities(project.priorities).map(priority => priority.name);
  const rank = (task: typeof tasks[number]) => {
    const index = task.priorityPolicy ? priorities.indexOf(task.priorityPolicy) : -1;
    return index < 0 ? priorities.length : index;
  };
  const blocked = (task: typeof tasks[number]) => !task.dependencies.complete || task.dependencies.items.some(item => !item.satisfied);
  const ordered = tasks.sort((a, b) => rank(a) - rank(b) || Number(blocked(a)) - Number(blocked(b)) || a.issue - b.issue);
  const findingState = localInventory(config, now);
  return { version: 1, kind: 'board', openPrs: pulls.length, project: projectId, repository: settings.repository, ...(settings.workflow ? { workflowStages: workflowStages(settings.workflow).map(stage => stage.id) } : {}), tasks: ordered, ...(assignments !== undefined ? { workflowAssignments: assignments ? [...assignments.keys()] : null } : {}), findings: findingState.items, findingState,
    actionable: ordered.filter(task => task.actionable).map(task => ({ issue: task.issue, ...task.next })) };
}
