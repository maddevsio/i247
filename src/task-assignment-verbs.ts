import { githubGraphqlQuota } from './github-graphql.js';
import { priorityPolicy, validatePriorityCatalog } from './native-policy.js';
import { nativePriority, readNativeIssue } from './native-read.js';
import { nativeCatalog } from './native-catalog.js';
import { requireNativeDependencies } from './native-admission.js';

import { agentAlias } from './agent-alias.js';
import type { FactoryConfig } from './config.js';
import * as githubProcess from './github-process.js';
import { GithubReserve, VerbRefusal } from './verb-refusal.js';

import type { OwnedVerbInput } from './task-verb-input.js';
import type { ReceiptContext } from './task-verb-receipt.js';

type AssignmentInput = Extract<OwnedVerbInput, { command: 'task-assign' }>;

function checkAssignmentReserve(context: ReceiptContext, input: AssignmentInput) {
  const { config, settings } = context;
  const native = readNativeIssue(settings.repository, input.issue);
  if (!Object.values(context.policies).some(policy => policy.roles.includes(input.targetRole))) requireNativeDependencies(native);
  const catalog = nativeCatalog(settings.repository);
  validatePriorityCatalog(config.projects[input.projectId].priorities, catalog);
  const core = githubProcess.githubCore();
  const { reserve, graphqlReserve } = config.projects[input.projectId].capacity.github;
  const graphql = githubGraphqlQuota();
  const privileged = priorityPolicy(config.projects[input.projectId].priorities, nativePriority(native, catalog.field.id))?.useCapacityReserve;
  if (graphql && graphql.remaining < graphqlReserve && !privileged) throw new GithubReserve(`GitHub GraphQL reserve: ${graphql.remaining} left < ${graphqlReserve}, resets ${graphql.resets_at.slice(11, 16)}`);
  if (core && core.remaining < reserve && !privileged) throw new GithubReserve(`GitHub reserve: ${core.remaining} left < ${reserve}, resets ${core.resets_at.slice(11, 16)}`);
}

function assignmentOwner(context: ReceiptContext, input: AssignmentInput, purpose: string | undefined) {
  const { state } = context;
  return agentAlias(input.targetRole, input.issue, purpose ? state!.assignment!.workCycle : (state?.assignment?.workCycle ?? 0) + 1, purpose ? state!.decisionAssignments.filter(a => a.role === input.targetRole && a.workCycle === state!.assignment!.workCycle).length + 1 : 1);
}

function threadReference(config: FactoryConfig, session: string) {
  return `t3-thread://${config.t3?.environmentId ? `v2/${encodeURIComponent(config.t3.environmentId)}/` : 'thread/'}${encodeURIComponent(session)}`;
}

function assignmentScope(context: ReceiptContext, purpose: string | undefined) {
  const { settings, policies } = context;
  return settings.outcomes.filter(row => !purpose || (policies[purpose].criterion ? row.id === policies[purpose].criterion : row.source === (purpose === 'review' ? 'review' : 'decision'))).map(row => row.id);
}

export function assignOperation(context: ReceiptContext, input: AssignmentInput) {
  const { config, policies, state, common, requestId } = context;
  checkAssignmentReserve(context, input);
  const purpose = Object.keys(policies).find(p => policies[p].roles.includes(input.targetRole));
  if (purpose && !state?.assignment?.active) throw new VerbRefusal('Active primary assignment required before decision assignment');
  return { ...common, action: purpose ? 'assign-decision' : 'assign', ...(purpose ? { purpose } : {}), targetId: requestId,
    targetOwner: assignmentOwner(context, input, purpose), targetRole: input.targetRole, targetSession: input.targetSession, targetReference: threadReference(config, input.targetSession),
    scope: assignmentScope(context, purpose) };
}

export function releaseOperation(context: ReceiptContext, input: Extract<OwnedVerbInput, { command: 'task-release' }>) {
  const { state, common, issue } = context;
  const matches = [state?.assignment, ...state?.decisionAssignments ?? []].filter(a => a?.active && a.role === input.targetRole);
  if (matches.length !== 1) throw new VerbRefusal('Exactly one active assignment of the requested role required');
  return { ...common, action: 'release', assignmentId: matches[0]!.id, workCycle: matches[0]!.workCycle, disposition: 'stopped', reason: 'Coordinator released current role assignment', reference: issue.html_url };
}

