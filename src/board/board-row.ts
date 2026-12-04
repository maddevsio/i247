import { MissingConfiguredTaskSections } from '../cli/markdown-source.js';
import { observedRequirements, requirements } from '../publication/github-requirements.js';
import { decisionAssignees } from '../task/task-decision-assignees.js';
import * as aliases from '../github/repository-alias.js';
import { createHash } from 'node:crypto';
import type { z } from 'zod';

import type { FactoryConfig } from '../config/config.js';
import { rowAction } from './board-action.js';
import { prIntegration } from '../pr/pr-integration.js';
import { type pullSchema, readinessForIssue, type observePull as readPull } from '../pr/pr-observation.js';
import { type observeCi, prStatus } from '../pr/pr-status.js';
import { supersedePublications } from '../publication/publication-state.js';
import { epicAction } from './board-epic.js';
import type { boardIssue } from './board-graphql-schema.js';
import * as taskObservation from '../task/task-observation.js';
import { projectTaskFacts } from '../task/task-status.js';
import { taskFieldsDriver } from '../task-fields/task-fields-driver.js';
import { planningRoles, deliveryRoles } from './action-roles.js';
import { ciSnapshot } from '../ci/ci.js';
import { decisionStage } from '../config/workflow.js';

export type Task = ReturnType<typeof projectTaskFacts>;
type BoardContext = {
  config: FactoryConfig;
  project: FactoryConfig;
  settings: NonNullable<FactoryConfig['githubReadiness']> & { policy: FactoryConfig['policy'] };
  issues: z.infer<typeof boardIssue>[];
  pulls: (z.infer<typeof pullSchema> & { merged: boolean })[];
  fieldId: string;
  ciByHead: Map<string, ReturnType<typeof observeCi>>;
  now: number;
};

export function boardRow(issue: z.infer<typeof boardIssue>, context: BoardContext) {
  const { project, issues, fieldId } = context;
  const option = taskFieldsDriver(project).priority(issue.native, fieldId);
  const facts = observeRow(issue, context);
  const { task, pull, readiness, contract } = facts;
  const marks = Object.fromEntries(contract.outcomes.map(outcome => [outcome.id, readiness?.rows.find(row => row.id === outcome.id)?.verdict ?? 'unknown']));
  const epic = epicAction(issue, issues, planningRoles(context.config));
  const action = epic ?? rowAction(facts, marks, project, context.config);
  const gate = pull && !epic ? taskFieldsDriver(project).deliveryBlocker(project.priorities, option, issues.map(issue => issue.native), fieldId) : null;
  if (gate) {
    readiness!.wait = gate;
    readiness!.next = gate;
    readiness!.readiness = '⏳ incomplete — priority delivery gate';
    readiness!.blockers.unshift({ criterion: 'Priority delivery gate', owner: deliveryRoles(context.config), next: gate });
    action.next = gate + '; implementation, review and acceptance may continue';
  }
  return { issue: task.issue, title: task.title, priority: taskFieldsDriver(project).taskPriority(project.priorities, option), priorityPolicy: taskFieldsDriver(project).priorityPolicy(project.priorities, option)?.name ?? null, native: { parent: issue.native.parent, type: issue.native.issueType, priority: option, blocking: issue.native.blocking.nodes, subIssues: issue.native.subIssues.nodes }, labels: task.labels, owner: task.owner, decisionAssignees: decisionAssignees(task), stage: (facts.retainedReview ? decisionStage(contract.workflow, 'review')?.id : undefined) ?? evidencedStage(task, readiness, contract), phase: task.phase, startedAt: task.execution?.startedAt ?? null,
    pr: pull ? { number: pull.number, url: pull.html_url, head: pull.head.sha } : null, marks, next: { actor: action.actor, action: action.next }, actionable: action.actionable,
    assignment: task.assignment, decisionAssignments: task.decisionAssignments, decisions: task.decisions, updatedAt: issue.updated_at, ci: pull ? rowCi(contract, pull, context.ciByHead) : null,
    stalled: task.stalled, dependencies: task.dependencies, readiness, source: task.source, facts: task };
}

/** Readiness labels are a separate dimension: only a recorded start, substantive progress, result or linked candidate proves active work. */
function evidencedStage(task: Task, readiness: ReturnType<typeof rowReadiness>, contract: ReturnType<typeof readinessForIssue>) {
  const execution = task.execution;
  const active = execution?.startedAt || execution?.progressedAt || execution?.progress || task.progress || readiness;
  return active ? readiness?.stage ?? contract.workflow?.initial : undefined;
}

function observeRow(issue: z.infer<typeof boardIssue>, context: BoardContext) {
  const { settings, pulls, now, ciByHead } = context;
  const contract = readinessForIssue(settings, issue.number);
  const body = issue.body ?? '';
  const observed = taskObservation.taskFromIssue(issue, contract);
  const readRequirementsHash = () => observed.source === 'managed-comments'
    ? observedRequirements(body, contract.taskSections)?.hash ?? null : legacyRequirementsHash(body, contract.taskSections);
  const observation = { ...observed, readRequirementsHash };
  const observePull = (number: number) => pulls.find(pull => pull.number === number) ?? null;
  supersedePublications(contract, observation.metadata, observePull, readRequirementsHash);
  const task = projectTaskFacts(contract, observation, taskFieldsDriver(context.project).dependencies(issue.native), now, observePull, issue.native.issueType);
  const candidates = pulls.filter(pull => task.progress?.refs.map(aliases.repositoryAlias).includes(aliases.repositoryAlias(pull.html_url))
    || aliases.closesIssue(pull.body ?? '', settings.repository, issue.number));
  const listed = candidates.length === 1 ? candidates[0] : null;
  const pull = listed;
  const integration = pull ? prIntegration(pull, null, task.owner, contract.delivery.freshness) : null;
  const readiness = rowReadiness(contract, task, observation, pull, issue, ciByHead);
  const ci = pull ? rowCi(contract, pull, ciByHead) : undefined;
  const retainedReview = reviewFromRetainedCi(contract, task, pull, readiness, ci);
  return { task, candidates, pull, integration, readiness, contract, ci, retainedReview };
}

function legacyRequirementsHash(body: string, sections?: string[]) {
  try { return requirements(body, sections).hash; }
  catch (error) {
    if (error instanceof MissingConfiguredTaskSections) return null;
    throw error;
  }
}

function reviewFromRetainedCi(contract: ReturnType<typeof readinessForIssue>, task: Task, pull: ReturnType<typeof readPull> | null, readiness: ReturnType<typeof rowReadiness>, ci: ReturnType<typeof observeCi> | undefined) {
  const stage = decisionStage(contract.workflow, 'review');
  if (!stage || !stage.requires.some(row => row.source === 'ci') || !pull || !readiness || !ci || ci.status === 'success') return false;
  if (task.progress?.revision !== pull.head.sha || !task.decisions.some(row => row.purpose === 'review' && !row.decision)) return false;
  if (stage.requires.some(required => required.source !== 'ci' && readiness.rows.find(row => row.id === required.id)?.verdict !== 'passed')) return false;
  return ciSnapshot(contract, { sha: pull.head.sha, pr: String(pull.number), allowPreviousBase: true }).status === 'success';
}

function rowReadiness(contract: ReturnType<typeof readinessForIssue>, task: Task, observation: ReturnType<typeof taskObservation.taskFromIssue>, pull: ReturnType<typeof readPull> | null, issue: z.infer<typeof taskObservation.issueSchema>, ciByHead: BoardContext['ciByHead']) {
  if (!pull) return null;
  const facts = { pull, behind: null, checks: [], reviews: [], metadata: task.requirementsCurrent ? observation.metadata : null,
    issueBodyHash: createHash('sha256').update(issue.body ?? '').digest('hex') };
  return prStatus(contract, facts, rowCi(contract, pull, ciByHead));

}

export type BoardFacts = ReturnType<typeof observeRow>;

function rowCi(contract: Pick<ReturnType<typeof readinessForIssue>, 'delivery'>, pull: NonNullable<ReturnType<typeof readPull>>, observations: BoardContext['ciByHead']) {
  return observations.get(contract.delivery.freshness === 'head-contains-base' ? pull.head.sha : `${pull.head.sha}:${pull.number}`);
}
