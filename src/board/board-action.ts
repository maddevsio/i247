import { awaitingDecision, decisionAssignees } from '../task/task-decision-assignees.js';
import { firstIncompleteWorkflowStage, workflowStages } from '../config/workflow.js';
import type { FactoryConfig } from '../config/config.js';
import type { Task, BoardFacts } from './board-row.js';
import type { prIntegration } from '../pr/pr-integration.js';
import type { readinessForIssue, observePull as readPull } from '../pr/pr-observation.js';
import type { prStatus } from '../pr/pr-status.js';
import { submissionRoles, planningRoles, deliveryRoles } from './action-roles.js';
import { decisionsFor } from '../publication/decisions.js';
import { taskLabelEqual } from '../config/policy.js';

function readinessAction(task: Task, pull: NonNullable<ReturnType<typeof readPull>>, readiness: NonNullable<ReturnType<typeof prStatus>>, integration: ReturnType<typeof prIntegration>, marks: Record<string, string>, contract: ReturnType<typeof readinessForIssue>, config: FactoryConfig) {
  const passed = (source: string) => contract.outcomes.filter(row => row.source === source && readiness!.rows.find(mark => mark.id === row.id)!.requiredForDelivery).every(row => marks[row.id] === 'passed');

  const actionable = true;
  if (integration) return { actor: integration.owner, next: `${integration.criterion}: ${integration.next}`, actionable };
  const implementer = submissionRoles(config);
  for (const row of actionableOutcomes(contract, marks)) {
    if (!readiness.rows.find(mark => mark.id === row.id)!.requiredForDelivery || marks[row.id] === 'passed') continue;
    if (row.source === 'result') return { actor: task.owner, next: contract.workflow ? row.next : passed('ci') ? 'Publish task-impl (CI green)' : 'Complete candidate and publish task-impl after CI', actionable };
    if (row.source === 'ci') return contract.delivery.freshness === 'head-contains-base'
      ? { actor: implementer, next: 'Inspect current-head CI', actionable }
      : { actor: 'CI operator', next: readiness.next, actionable };
    const purpose = Object.entries(decisionsFor(contract)).find(([purpose, policy]) => policy.criterion === row.id || !policy.criterion && purpose === (row.source === 'review' ? 'review' : 'acceptance'));
    if (!purpose) return { actor: planningRoles(config), next: `Missing decision route for ${row.id}; configure githubReadiness.decisions for this criterion`, actionable: false };
    const awaiting = awaitingDecision(task, row.id);
    if (awaiting) return { actor: decisionAssignees(task, row.id).join(', '), next: awaiting, actionable: false };
    const [name, policy] = purpose;
    return { actor: policy.kind === 'human' ? 'human' : planningRoles(config), next: `Obtain independent ${name} (${policy.kind === 'human' ? 'human' : policy.roles.join(', ')})`, actionable };
  }
  return { actor: deliveryRoles(config), next: pull.draft ? 'Resolve draft PR before guarded deliver' : 'Run guarded deliver', actionable };
}

function actionableOutcomes(contract: ReturnType<typeof readinessForIssue>, marks: Record<string, string>) {
  if (!contract.workflow) return contract.outcomes;
  const incomplete = firstIncompleteWorkflowStage(workflowStages(contract.workflow), row => marks[row.id] === 'passed');
  return incomplete ? [incomplete.criterion] : [];
}

export function rowAction(facts: BoardFacts, marks: Record<string, string>, project: FactoryConfig, config: FactoryConfig) {
  const { task, candidates, pull, readiness, integration, contract } = facts;
  const fallback = { actor: task.owner, next: task.execution?.next ?? task.next, actionable: false };
  if (task.advisory.admission.reason === 'invalid_factory_task') return { ...fallback, actor: planningRoles(config),
    next: `${task.advisory.admission.next}; adopt with i247 task-edit --project <project> --role <configured-task-editor> --session <bound-session> --issue ${task.issue} --type <native-type> --priority <configured-priority> --state auto; reconcile task text to the template` };
  if (task.advisory.admission.reason === 'state_label_blocks_assignment') return { ...fallback, actor: planningRoles(config), next: task.advisory.admission.next };
  if (!task.dependencies.complete || task.dependencies.items.some(item => !item.satisfied)) return { ...fallback, actor: planningRoles(config), next: 'Wait for dependencies; inspect task-status' };
  if (candidates.length > 1) return { ...fallback, actor: planningRoles(config), next: 'Reconcile multiple candidate PRs' };
  if (!task.assignment?.active) return { ...fallback, actor: planningRoles(config), next: `Verify admission and assign ${submissionRoles(config)}`, actionable: task.labels.some(name => taskLabelEqual(name, project.policy.taskReadyLabel)) };
  if (!task.requirementsCurrent || task.publication.some(item => item.status === 'pending')) return { ...fallback, next: task.next, actionable: true };
  if (readiness) return readinessAction(task, pull!, readiness, integration, marks, contract, config);
  return fallback;
}
