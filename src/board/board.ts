import { observeBoard } from './board-observation.js';
import { boardRow } from './board-row.js';

import type { FactoryConfig } from '../config/config.js';
import { findingsProjection } from '../findings/findings-projection.js';
import { readWorkflow, workflowStages } from '../config/workflow.js';
import { rankedPriorities } from '../task/task-priority.js';
import { nativeCatalog } from '../native/native-catalog.js';
import { validatePriorityCatalog } from '../native/native-policy.js';

/** One bounded issue list and PR list plus one detail per linked PR; CI is scoped to each candidate identity. No writes. */
export function projectBoard(config: FactoryConfig, projectId: string, now = Date.now()) {
  const project = Object.hasOwn(config.projects, projectId) ? config.projects[projectId] : undefined;
  if (!project?.githubReadiness) throw new Error('Project has no configured GitHub readiness contract');
  const settings = { ...project.githubReadiness, policy: project.policy, sinking: project.sinking, workflow: readWorkflow(config, project) };
  const { issues, pulls, ciByHead } = observeBoard(project);
  const catalog = nativeCatalog(settings.repository);
  validatePriorityCatalog(project.priorities, catalog);
  const tasks = issues.filter(issue => issue.state === 'open' && !issue.labels.some(label => label.name === 'finding')).sort((a, b) => a.number - b.number).map(issue => {
    return boardRow(issue, { config, project, settings, issues, pulls, fieldId: catalog.field.id, ciByHead, now });
  });
  const priorities = rankedPriorities(project.priorities).map(priority => priority.name);
  const rank = (task: typeof tasks[number]) => {
    const index = task.priorityPolicy ? priorities.indexOf(task.priorityPolicy) : -1;
    return index < 0 ? priorities.length : index;
  };
  const blocked = (task: typeof tasks[number]) => !task.dependencies.complete || task.dependencies.items.some(item => !item.satisfied);
  const ordered = tasks.sort((a, b) => rank(a) - rank(b) || Number(blocked(a)) - Number(blocked(b)) || a.issue - b.issue);
  return { version: 1, kind: 'board', project: projectId, repository: settings.repository, ...(settings.workflow ? { workflowStages: workflowStages(settings.workflow).map(stage => stage.id) } : {}), tasks: ordered, findings: findingsProjection(now, issues),
    actionable: ordered.filter(task => task.actionable).map(task => ({ issue: task.issue, ...task.next })) };
}
