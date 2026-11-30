import { awaitingDecision, decisionAssignees } from '../task/task-decision-assignees.js';
import { deliveryStages, firstIncompleteWorkflowStage, reviewEvidenceRequired, workflowStages } from '../config/workflow.js';
import type { FactoryConfig } from '../config/config.js';
import type { Task, BoardFacts } from './board-row.js';
import type { prIntegration } from '../pr/pr-integration.js';
import type { readinessForIssue, observePull as readPull } from '../pr/pr-observation.js';
import type { prStatus } from '../pr/pr-status.js';
import { submissionRoles, planningRoles, deliveryRoles } from './action-roles.js';
import { decisionsFor } from '../publication/decisions.js';
import { taskLabelEqual } from '../config/policy.js';
import { invocationConfigFlag, selectedConfigSource } from '../config/config-source.js';
import { ciNext } from '../ci/ci.js';

function readinessAction(task: Task, pull: NonNullable<ReturnType<typeof readPull>>, readiness: NonNullable<ReturnType<typeof prStatus>>, integration: ReturnType<typeof prIntegration>, marks: Record<string, string>, contract: ReturnType<typeof readinessForIssue>, config: FactoryConfig, ci: BoardFacts['ci'], retainedReview: boolean) {
  const passed = (source: string) => contract.outcomes.filter(row => row.source === source && readiness!.rows.find(mark => mark.id === row.id)!.requiredForDelivery).every(row => marks[row.id] === 'passed');

  const actionable = true;
  if (integration) return { actor: integration.owner, next: `${integration.criterion}: ${integration.next}`, actionable };
  const implementer = submissionRoles(config);
  for (const row of refreshPrerequisites(actionableOutcomes(contract, marks, task, pull, retainedReview), contract, marks, ci)) {
    if ((!contract.workflow && !readiness.rows.find(mark => mark.id === row.id)!.requiredForDelivery) || marks[row.id] === 'passed') continue;
    if (row.source === 'ci' && contract.delivery.freshness === 'merge-result' && ci) return mergeCiAction(ci, pull, readiness, config);
    const candidate = candidateAction(row, marks[row.id], task, contract, readiness, implementer, passed('ci'));
    if (candidate) return candidate;
    const purpose = Object.entries(decisionsFor(contract)).find(([purpose, policy]) => policy.criterion === row.id || !policy.criterion && purpose === (row.source === 'review' ? 'review' : 'acceptance'));
    if (!purpose) return { actor: planningRoles(config), next: `Missing decision route for ${row.id}; configure githubReadiness.decisions for this criterion; ${row.next}`, actionable: false };
    const awaiting = awaitingDecision(task, row.id);
    const diagnostic = reviewCiDiagnostic(ci, row.source);
    if (awaiting) return { actor: decisionAssignees(task, row.id).join(', '), next: diagnostic + awaiting, actionable: false };
    const [name, policy] = purpose;
    return { actor: policy.kind === 'human' ? 'human' : planningRoles(config), next: `${diagnostic}Obtain independent ${name} (${policy.kind === 'human' ? 'human' : policy.roles.join(', ')})`, actionable };
  }
  return { actor: deliveryRoles(config), next: pull.draft ? 'Resolve draft PR before guarded deliver' : 'Run guarded deliver', actionable };
}

function reviewCiDiagnostic(ci: BoardFacts['ci'], source: string) {
  return source === 'review' && ci?.status === 'failure' ? 'CI operator: inspect current CI failure; ' : '';
}

function refreshPrerequisites(rows: ReturnType<typeof actionableOutcomes>, contract: ReturnType<typeof readinessForIssue>, marks: Record<string, string>, ci: BoardFacts['ci']) {
  if (ci?.reason !== 'merge_result_base_stale' || rows[0]?.source !== 'ci') return rows;
  const unmet = contract.outcomes.filter(row => row.requiredForDelivery && row.source !== 'ci' && marks[row.id] !== 'passed');
  const review = unmet.find(row => row.source === 'review');
  if (review) {
    const prerequisite = reviewEvidenceRequired(contract.workflow, row => marks[row.id] === 'passed');
    if (prerequisite) return [prerequisite];
  }
  return unmet.length ? unmet : rows;
}

function mergeCiAction(ci: NonNullable<BoardFacts['ci']>, pull: NonNullable<ReturnType<typeof readPull>>, readiness: NonNullable<ReturnType<typeof prStatus>>, config: FactoryConfig) {
  const next = ciNext(ci, pull.head.ref ?? '', String(pull.number), selectedConfigSource(config, 'invocation'));
  const decisionsPassed = readiness.rows.filter(row => row.requiredForDelivery && row.source !== 'ci').every(row => row.verdict === 'passed');
  if (next.state === 'stale-merge-base' && decisionsPassed) return { actor: deliveryRoles(config), next: 'Run guarded deliver (refreshes base CI)', actionable: true };
  if (ci.status === 'failure' || ci.status === 'cancelled') return { actor: 'CI operator', next: next.inspect ?? next.next, actionable: true };
  return { actor: 'CI operator', next: next.command ?? next.next, actionable: true };
}

function candidateAction(row: ReturnType<typeof readinessForIssue>['outcomes'][number], mark: string, task: Task, contract: ReturnType<typeof readinessForIssue>, readiness: NonNullable<ReturnType<typeof prStatus>>, implementer: string, ciPassed: boolean) {
  if (row.source === 'result') {
    const next = ciPassed ? 'Publish task-impl (CI green)' : 'Complete candidate and publish task-impl after CI';
    return { actor: task.owner, next: contract.workflow ? row.next : next, actionable: true };
  }
  if (row.source === 'ci') return contract.delivery.freshness === 'head-contains-base'
    ? { actor: implementer, next: 'Inspect current-head CI', actionable: true }
    : { actor: 'CI operator', next: readiness.next, actionable: true };
  if (row.source === 'review' && ['failed', 'blocked'].includes(mark)) return { actor: task.owner, next: 'Correct candidate and publish task-impl for the new head', actionable: true };
}

function actionableOutcomes(contract: ReturnType<typeof readinessForIssue>, marks: Record<string, string>, task: Task, pull: NonNullable<ReturnType<typeof readPull>>, retainedReview: boolean) {
  if (!contract.workflow) return contract.outcomes;
  const stages = workflowStages(contract.workflow);
  const review = eligibleReviewOutcome(stages, marks, task, pull, retainedReview);
  if (review) return [review];
  const incomplete = firstIncompleteWorkflowStage(stages, row => marks[row.id] === 'passed');
  if (incomplete && 'decision' in incomplete.stage.owner) {
    const prerequisite = incomplete.stage.requires.find(row => marks[row.id] !== 'passed');
    if (prerequisite) return [prerequisite];
  }
  return incomplete ? [incomplete.criterion] : deliveryStages(contract.workflow).flatMap(stage => stage.requires);
}

function eligibleReviewOutcome(stages: ReturnType<typeof workflowStages>, marks: Record<string, string>, task: Task, pull: NonNullable<ReturnType<typeof readPull>>, retainedReview: boolean) {
  if (task.progress?.revision !== pull.head.sha) return;
  const index = stages.findIndex(stage => 'decision' in stage.owner && stage.owner.decision === 'review');
  if (index < 0) return;
  const review = stages[index].criteria.find(row => row.source === 'review' && ['unknown', 'failed', 'blocked'].includes(marks[row.id]));
  if (review && ['failed', 'blocked'].includes(marks[review.id])) return review;
  const required = stages[index].requires;
  if (required.some(row => marks[row.id] !== 'passed' && !(row.source === 'ci' && retainedReview))) return;
  return review;
}

export function rowAction(facts: BoardFacts, marks: Record<string, string>, project: FactoryConfig, config: FactoryConfig) {
  const { task, candidates, pull, readiness, integration, contract, ci, retainedReview } = facts;
  const fallback = { actor: task.owner, next: task.execution?.next ?? task.next, actionable: false };
  if (task.advisory.admission.reason === 'invalid_factory_task') return { ...fallback, actor: planningRoles(config),
    next: `${task.advisory.admission.next}; adopt with i247 task-edit${invocationConfigFlag(config) || ' --config <config>'} --role <configured-task-editor> --session <bound-session> --issue ${task.issue} --type <native-type> --priority <configured-priority> --state auto; reconcile task text to the template` };
  if (task.advisory.admission.reason === 'state_label_blocks_assignment') return { ...fallback, actor: planningRoles(config), next: task.advisory.admission.next };
  if (!task.dependencies.complete || task.dependencies.items.some(item => !item.satisfied)) return { ...fallback, actor: planningRoles(config), next: 'Wait for dependencies; inspect task-status' };
  if (candidates.length > 1) return { ...fallback, actor: planningRoles(config), next: 'Reconcile multiple candidate PRs' };
  const assignment = primaryAssignmentAction(facts, project, config);
  if (assignment) return assignment;
  if (!task.requirementsCurrent || task.publication.some(item => item.status === 'pending')) return { ...fallback, next: task.next, actionable: true };
  if (readiness) return readinessAction(task, pull!, readiness, integration, marks, contract, config, ci, retainedReview);
  return fallback;
}

function primaryAssignmentAction({ task, occupancyUnknown }: BoardFacts, project: FactoryConfig, config: FactoryConfig) {
  if (task.workflowAssignment || task.assignment?.active) return;
  const actor = planningRoles(config);
  if (occupancyUnknown) return { actor, next: 'Verify T3 assignment occupancy before assigning work', actionable: false };
  return { actor, next: `Verify admission and assign ${submissionRoles(config)}`,
    actionable: task.labels.some(name => taskLabelEqual(name, project.policy.taskReadyLabel)) };
}
