import type { FactoryConfig } from '../config/config.js';
import type { Task, BoardFacts } from './board-row.js';
import type { prIntegration } from '../pr/pr-integration.js';
import type { readinessForIssue, observePull as readPull } from '../pr/pr-observation.js';
import type { prStatus } from '../pr/pr-status.js';
import { taskLabelEqual } from '../config/policy.js';

function readinessAction(task: Task, pull: NonNullable<ReturnType<typeof readPull>>, readiness: NonNullable<ReturnType<typeof prStatus>>, integration: ReturnType<typeof prIntegration>, marks: Record<string, string>, contract: ReturnType<typeof readinessForIssue>) {
  const passed = (source: string) => contract.outcomes.filter(row => row.source === source && readiness!.rows.find(mark => mark.id === row.id)!.requiredForDelivery).every(row => marks[row.id] === 'passed');

  const actionable = true;
  if (integration) return { actor: integration.owner, next: `${integration.criterion}: ${integration.next}`, actionable };
  if (!passed('result')) return { actor: task.owner, next: passed('ci') ? 'Publish task-result (CI green)' : 'Complete candidate and publish task-result after CI', actionable };
  if (!passed('ci')) return contract.delivery.freshness === 'head-contains-base'
    ? { actor: 'implementer', next: 'Inspect current-head CI', actionable }
    : { actor: 'CI operator', next: readiness.next, actionable };
  if (!passed('review')) return { actor: 'coordinator', next: 'Obtain independent review', actionable };
  if (!passed('decision')) return { actor: 'coordinator', next: 'Obtain independent acceptance', actionable };
  return { actor: 'coordinator', next: pull.draft ? 'Resolve draft PR before guarded deliver' : 'Run guarded deliver', actionable };
}

export function rowAction(facts: BoardFacts, marks: Record<string, string>, project: FactoryConfig['projects'][string]) {
  const { task, candidates, pull, readiness, integration, contract } = facts;
  const fallback = { actor: task.owner, next: task.execution?.next ?? task.next, actionable: false };
  if (['invalid_factory_task', 'state_label_blocks_assignment'].includes(task.advisory.admission.reason)) return { ...fallback, actor: 'coordinator', next: task.advisory.admission.next };
  if (!task.dependencies.complete || task.dependencies.items.some(item => !item.satisfied)) return { ...fallback, actor: 'coordinator', next: 'Wait for dependencies; inspect task-status' };
  if (candidates.length > 1) return { ...fallback, actor: 'coordinator', next: 'Reconcile multiple candidate PRs' };
  if (!task.assignment?.active) return { ...fallback, actor: 'coordinator', next: 'Verify admission and assign implementer', actionable: task.labels.some(name => taskLabelEqual(name, project.policy.taskReadyLabel)) };
  if (!task.requirementsCurrent || task.publication.some(item => item.status === 'pending')) return { ...fallback, next: task.next, actionable: true };
  if (readiness) return readinessAction(task, pull!, readiness, integration, marks, contract);
  return fallback;
}
