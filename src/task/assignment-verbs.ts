import { activeRoutePresent } from './cooperative-ownership.js';
import { resolveBinding, sessionBindingKey } from '../config/state/bindings.js';
import { isoHourMinute } from '../model/time-units.js';
import { taskFieldsDriver } from '../task-fields/driver.js';
import { releaseTaskCheckouts } from './checkout.js';
import { requireWorkflowRole } from '../publication/workflow-admission.js';
import { requireDecisionAssignment } from './github-decision-assignment.js';
import type { VerbContext } from './verb-context.js';
import { githubGraphqlQuota } from '../github/graphql.js';
import { currentTaskExecution, delegateStart } from './delegate-start.js';
import type { BodyState } from '../publication/github-body.js';

import { nextAssignmentAlias } from '../bootstrap/agent-alias.js';
import type { FactoryConfig } from '../config/config.js';
import * as githubProcess from '../github/process.js';
import { GithubReserve, VerbRefusal } from '../model/verb-refusal.js';

import type { OwnedVerbInput } from './verb-input.js';
import type { ReceiptContext } from './verb-receipt.js';

type AssignmentInput = Extract<OwnedVerbInput, { command: 'task-assign' }>;

function checkAssignmentReserve(context: ReceiptContext, input: AssignmentInput) {
  const { config, settings } = context;
  const native = taskFieldsDriver(config).readIssue(settings.repository, input.issue);
  if (!Object.values(context.policies).some(policy => policy.roles.includes(input.targetRole))) taskFieldsDriver(config).requireDependencies(native);
  const catalog = taskFieldsDriver(config).catalog(settings.repository);
  taskFieldsDriver(config).validatePriorityCatalog(config.priorities, catalog);
  const core = githubProcess.githubCore();
  const { reserve, graphqlReserve } = config.capacity.github;
  const graphql = githubGraphqlQuota();
  const privileged = taskFieldsDriver(config).priorityPolicy(config.priorities, taskFieldsDriver(config).priority(native, catalog.field.id))?.useCapacityReserve;
  if (graphql && graphql.remaining < graphqlReserve && !privileged) throw new GithubReserve(`GitHub GraphQL reserve: ${graphql.remaining} left < ${graphqlReserve}, resets ${isoHourMinute(graphql.resets_at)}`);
  if (core && core.remaining < reserve && !privileged) throw new GithubReserve(`GitHub reserve: ${core.remaining} left < ${reserve}, resets ${isoHourMinute(core.resets_at)}`);
}

function assignmentOwner(context: ReceiptContext, input: AssignmentInput, purpose: string | undefined) {
  const { state } = context;
  return nextAssignmentAlias(input.issue, input.targetRole, state, Boolean(purpose), context.config.roles[input.targetRole]?.alias);
}

function threadReference(config: FactoryConfig, session: string) {
  return `t3-thread://${config.t3?.environmentId ? `v2/${encodeURIComponent(config.t3.environmentId)}/` : 'thread/'}${encodeURIComponent(session)}`;
}

function assignmentScope(context: VerbContext, purpose: string | undefined, role: string, selected?: string) {
  const { settings, policies } = context;
  const purposes = Object.keys(policies).filter(p => policies[p].roles.includes(role) && (!selected || p === selected));
  return settings.outcomes.filter(row => !purpose || purposes.some(p => policies[p].criterion ? row.id === policies[p].criterion : row.source === (p === 'review' ? 'review' : 'decision'))).map(row => row.id);
}

export function assignOperation(context: ReceiptContext, input: AssignmentInput) {
  const { config, policies, state, common, requestId } = context;
  checkAssignmentReserve(context, input);
  const purpose = assignmentPurpose(policies, input);
  if (purpose && !state?.assignment?.active) throw new VerbRefusal('Active primary assignment required before decision assignment');
  const key = sessionBindingKey(input.targetRole, input.targetSession, String(input.issue));
  const session = resolveBinding(config, key).session ?? resolveBinding(config, input.targetRole).session;
  const reference = session?.backend === 'orca' && session.sessionId === input.targetSession
    ? `orca-session://session/${encodeURIComponent(input.targetSession)}` : threadReference(config, input.targetSession);
  return { ...common, action: purpose ? 'assign-decision' : 'assign', ...(purpose ? { purpose } : {}), targetId: requestId,
    targetOwner: assignmentOwner(context, input, purpose), targetRole: input.targetRole, targetSession: input.targetSession, targetReference: reference,
    scope: assignmentScope(context, purpose, input.targetRole, input.purpose) };
}

export function releaseOperation(context: ReceiptContext, input: Extract<OwnedVerbInput, { command: 'task-release' }>) {
  const { state, common, issue } = context;
  const matches = [state?.assignment, ...state?.decisionAssignments ?? []].filter(a => a?.active && a.role === input.targetRole);
  if (matches.length !== 1) throw new VerbRefusal('Exactly one active assignment of the requested role required');
  return { ...common, action: 'release', assignmentId: matches[0]!.id, workCycle: matches[0]!.workCycle, disposition: 'stopped', reason: 'Coordinator released current role assignment', reference: issue.html_url };
}


/** Completed identical assignments need neither a new receipt nor publication. */
export function alreadyAssigned(context: VerbContext) {
  const { config, input, state, policies, settings } = context;
  if (input.command !== 'task-assign' || !state?.assignment?.active) return;
  const purpose = assignmentPurpose(policies, input);
  if (!purpose) requireWorkflowRole(settings, input.targetRole);
  const scope = assignmentScope(context, purpose, input.targetRole, input.purpose);
  const assignment = (purpose ? state.decisionAssignments : [state.assignment]).find(a =>
    a.active && a.workCycle === state.assignment!.workCycle && a.role === input.targetRole
    && a.sessionId === input.targetSession && a.scope.length === scope.length && scope.every(id => a.scope.includes(id)));
  if (!assignment && [state.assignment, ...state.decisionAssignments].some(a => a.active && a.role === input.targetRole && (!input.purpose || a.scope.some(id => scope.includes(id))))) throw new VerbRefusal('Decision scope already assigned or primary ownership conflicts; next: coordinator releases the current assignment before assigning a different session or scope');
  if (!assignment || state.requests.some(r => r.publication?.status === 'pending' || r.command?.finishedAt === null)) return;
  if (assignmentLabelDrift(context, purpose)) return;
  if (purpose) requireDecisionAssignment(settings, state, purpose);
  releaseTaskCheckouts(settings.repository, input.issue, state);
  const alias = assignment.owner;
  return { command: input.command, requestId: assignment.id, alias,
    result: { status: 'already assigned', changed: false, assignment },
    ...assignmentHandoff(config, state, input, alias, true) };
}

export function assignmentHandoff(config: FactoryConfig, state: BodyState, input: AssignmentInput, alias: string, existing = false) {
  const primary = state.assignment;
  const title = `${existing ? 'already assigned; ' : ''}Title the assigned thread: ${alias}`;
  const start = primary?.active && primary.owner === alias ? delegateStart(config, primary, input.issue, currentTaskExecution(state)) : undefined;
  if (start) return { start, next: `${start.phase} · ${start.reason} ${start.next}` };
  const progress = state.progress;
  const publication = state.requests.find(receipt => receipt.id === progress?.operationId)?.publication;
  if (!progress || progress.requirementsHash !== state.requirements.hash || publication?.status !== 'published') return { next: title };
  const candidate = { pr: publication.pr, sha: progress.sha, requirements: state.requirements };
  return { candidate, next: `${title}. Pass the reconciled requirements (${candidate.requirements.hash}) and PR #${candidate.pr} published head ${candidate.sha} to the independent decision owner` };
}

function assignmentLabelDrift(context: VerbContext, purpose: string | undefined) {
  if (!purpose && context.config.policy.labelPrefix && !activeRoutePresent(context.config.policy, context.labels)) return true;
  const label = context.settings.issueStateLabels?.['in-progress'].name;
  return !purpose && label && context.labels.some(row => row.name === label) !== (context.nativeState !== 'closed');
}

function assignmentPurpose(policies: VerbContext['policies'], input: AssignmentInput) {
  const purposes = Object.keys(policies).filter(p => policies[p].roles.includes(input.targetRole));
  if (input.purpose && !purposes.includes(input.purpose)) throw new VerbRefusal('Assignment purpose must be configured for the target role');
  return input.purpose ?? purposes[0];
}
