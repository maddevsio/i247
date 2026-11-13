import { repositoryAlias, closesIssue } from './repository-alias.js';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { taskLabelEqual } from './policy.js';

import type { FactoryConfig } from './config.js';
import { prIntegration } from './pr-integration.js';
import { pullSchema, readinessForIssue, observePull as readPull } from './pr-observation.js';
import { observeCi, prStatus } from './pr-status.js';
import { supersedePublications } from './publication-state.js';
import { nativeDependencies, nativePriority } from './native-read.js';
import { boardIssue } from './board-graphql-schema.js';
import { issueSchema, taskFromIssue } from './task-observation.js';
import { deliveryBlocker, taskPriority, priorityPolicy } from './native-policy.js';
import { projectTaskFacts } from './task-status.js';

type Task = ReturnType<typeof projectTaskFacts>;
type BoardContext = {
  project: FactoryConfig['projects'][string];
  settings: NonNullable<FactoryConfig['projects'][string]['githubReadiness']> & { policy: FactoryConfig['projects'][string]['policy'] };
  issues: z.infer<typeof boardIssue>[];
  pulls: (z.infer<typeof pullSchema> & { merged: boolean })[];
  fieldId: string;
  ciByHead: Map<string, ReturnType<typeof observeCi>>;
  now: number;
};

export function boardRow(issue: z.infer<typeof boardIssue>, context: BoardContext) {
  const { project, issues, fieldId } = context;
  const option = nativePriority(issue.native, fieldId);
  const facts = observeRow(issue, context);
  const { task, pull, readiness, contract } = facts;
  const marks = Object.fromEntries(contract.outcomes.map(outcome => [outcome.id, readiness?.rows.find(row => row.id === outcome.id)?.verdict ?? 'unknown']));
  const action = rowAction(facts, marks, project);
  const gate = pull ? deliveryBlocker(project.priorities, option, issues.map(issue => issue.native), fieldId) : null;
  if (gate) {
    readiness!.wait = gate;
    readiness!.next = gate;
    readiness!.readiness = '⏳ incomplete — priority delivery gate';
    readiness!.blockers.unshift({ criterion: 'Priority delivery gate', owner: 'coordinator', next: gate });
    action.next = gate + '; implementation, review and acceptance may continue';
  }
  return { issue: task.issue, title: task.title, priority: taskPriority(project.priorities, option), priorityPolicy: priorityPolicy(project.priorities, option)?.name ?? null, native: { parent: issue.native.parent, type: issue.native.issueType, priority: option, blocking: issue.native.blocking.nodes, subIssues: issue.native.subIssues.nodes }, labels: task.labels, owner: task.owner, phase: task.phase, startedAt: task.execution?.startedAt ?? null,
    pr: pull ? { number: pull.number, url: pull.html_url, head: pull.head.sha } : null, marks, next: { actor: action.actor, action: action.next }, actionable: action.actionable,
    dependencies: task.dependencies, readiness, source: task.source };
}

function observeRow(issue: z.infer<typeof boardIssue>, context: BoardContext) {
  const { settings, pulls, now, ciByHead } = context;
  const contract = readinessForIssue(settings, issue.number);
  const observation = taskFromIssue(issue);
  const observePull = (number: number) => pulls.find(pull => pull.number === number) ?? null;
  supersedePublications(contract, observation.metadata, observePull, issue.body ?? '');
  const task = projectTaskFacts(contract, observation, nativeDependencies(issue.native), now, observePull, issue.native.issueType);
  const candidates = pulls.filter(pull => task.progress?.refs.some(ref => repositoryAlias(ref) === repositoryAlias(pull.html_url))
    || closesIssue(pull.body ?? '', settings.repository, issue.number));
  const listed = candidates.length === 1 ? candidates[0] : null;
  const pull = listed;
  const integration = pull ? prIntegration(pull, null, task.owner) : null;
  const readiness = rowReadiness(contract, task, observation, pull, issue, ciByHead);
  return { task, candidates, pull, integration, readiness, contract };
}

function rowReadiness(contract: ReturnType<typeof readinessForIssue>, task: Task, observation: ReturnType<typeof taskFromIssue>, pull: ReturnType<typeof readPull> | null, issue: z.infer<typeof issueSchema>, ciByHead: BoardContext['ciByHead']) {
  if (!pull) return null;
  const facts = { pull, behind: null, checks: [], reviews: [], metadata: task.requirementsCurrent ? observation.metadata : null,
    issueBodyHash: createHash('sha256').update(issue.body ?? '').digest('hex') };
  return prStatus(contract, facts, ciByHead.get(pull.head.sha));

}

function readinessAction(task: Task, pull: NonNullable<ReturnType<typeof readPull>>, readiness: NonNullable<ReturnType<typeof prStatus>>, integration: ReturnType<typeof prIntegration>, marks: Record<string, string>, contract: ReturnType<typeof readinessForIssue>) {
  const passed = (source: string) => contract.outcomes.filter(row => row.source === source && readiness!.rows.find(mark => mark.id === row.id)!.requiredForDelivery).every(row => marks[row.id] === 'passed');

  const actionable = true;
  if (integration) return { actor: integration.owner, next: `${integration.criterion}: ${integration.next}`, actionable };
  if (!passed('result')) return { actor: task.owner, next: passed('ci') ? 'Publish task-result (CI green)' : 'Complete candidate and publish task-result after CI', actionable };
  if (!passed('ci')) return { actor: 'implementer', next: 'Inspect current-head CI', actionable };
  if (!passed('review')) return { actor: 'coordinator', next: 'Obtain independent review', actionable };
  if (!passed('decision')) return { actor: 'coordinator', next: 'Obtain independent acceptance', actionable };
  return { actor: 'coordinator', next: pull.draft ? 'Resolve draft PR before guarded deliver' : 'Run guarded deliver', actionable };
}

function rowAction(facts: ReturnType<typeof observeRow>, marks: Record<string, string>, project: BoardContext['project']) {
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
