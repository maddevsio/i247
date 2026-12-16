import { verifyOrcaAssignment } from './orca-assignment.js';
import { requireWorkflowRole } from '../publication/workflow-admission.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { authorize, type Actor } from '../config/authorization.js';
import { withOwnershipThrottle } from '../throttle/assignment.js';
import type { FactoryConfig } from '../config/config.js';
import { decisionPermission, decisionsFor } from '../publication/decisions.js';
import { decisionScopesOverlap, type BodyState } from '../publication/github-body.js';
import { requireDecisionAssignment } from './github-decision-assignment.js';
import type { Update } from './github-update-input.js';
import { type ReadinessConfig } from '../pr/observation.js';

export function applyOwnership(config: FactoryConfig, actor: Actor, input: Update, state: BodyState, settings: ReadinessConfig, now: string): boolean {
  return withOwnershipThrottle(config, input, () => ownershipOperation(config, actor, input, state, settings, now), state.assignment?.role);
}

function ownershipOperation(config: FactoryConfig, actor: Actor, input: Update, state: BodyState, settings: ReadinessConfig, now: string): boolean {
  if (input.action === 'release') { releaseOwnership(config, actor, input, state, now); return true; }
  if (input.action === 'assign') { assignOwnership(config, actor, input, state, settings, now); return true; }
  if (input.action === 'assign-decision' || input.action === 'rework') {
    independentOwnership(config, actor, input, state, settings, now); return true;
  }
  return false;
}

function releaseOwnership(config: FactoryConfig, actor: Actor, input: Extract<Update, { action: 'release' }>, state: BodyState, now: string) {

  authorize(config, actor, 'task.release');

  const decisionAssignment = state.decisionAssignments.find(a => a.id === input.assignmentId);

  if (decisionAssignment) {
    if (!decisionAssignment.active || decisionAssignment.workCycle !== input.workCycle || state.assignment?.workCycle !== input.workCycle) throw new VerbRefusal('Current decision assignment ID/cycle required; no foreign, stale or duplicate release; next: Read task-status and ask the coordinator to reconcile ownership before retrying');
    decisionAssignment.active = false;
    return;
  }

  const assignment = state.assignment;

  if (!assignment?.active || assignment.id !== input.assignmentId || assignment.workCycle !== input.workCycle) throw new VerbRefusal('Current primary assignment ID/cycle required; no foreign, stale or duplicate release; next: Read task-status and ask the coordinator to reconcile ownership before retrying');

  state.assignmentHistory ??= [];

  state.assignmentHistory.push({ assignment: structuredClone(assignment), binding: state.binding, progress: state.progress, execution: state.execution,
    disposition: input.disposition, reason: input.reason, reference: input.reference, at: now });

  assignment.active = false;

  resetExecution(state);

  state.binding = null;
}

function assignOwnership(config: FactoryConfig, actor: Actor, input: Extract<Update, { action: 'assign' }>, state: BodyState, settings: ReadinessConfig, now: string) {

  authorize(config, actor, 'task.assign');
  if (state.assignment?.active) throw new VerbRefusal('Cannot assign an already assigned issue; no duplicate ownership; next: Read task-status and reconcile ownership before retrying');

  authorize(config, { role: input.targetRole, sessionId: input.targetSession }, 'work.submit');
  requireWorkflowRole(settings, input.targetRole);

  if (input.scope.some(id => !settings.outcomes.some(row => row.id === id))) throw new VerbRefusal('Assignment outside configured scoped criteria; next: Read task-status and ask the coordinator to reconcile ownership before retrying');

  if (state.assignment?.id === input.targetId || state.assignmentHistory?.some(entry => entry.assignment.id === input.targetId)) throw new VerbRefusal('Primary assignment ID already used; next: Read task-status and ask the coordinator to reconcile ownership before retrying');

  state.assignmentHistory?.forEach(entry => { entry.checkoutReleasedAt ??= now; });

  const workCycle = (state.assignment?.workCycle ?? 0) + 1;
  const placement = verifyOrcaAssignment(config, actor, input, workCycle, settings.repository);
  state.assignment = { ...assignmentFields(input, workCycle, now, placement), reference: state.issue };

  state.binding = { ...(placement ? { session: placement.session } : { threadId: input.targetSession }), link: input.targetReference, reference: input.targetReference };

  resetExecution(state);
}

function independentOwnership(config: FactoryConfig, actor: Actor, input: Extract<Update, { action: 'assign-decision' | 'rework' }>, state: BodyState, settings: ReadinessConfig, now: string) {

  authorize(config, actor, 'task.assign');

  if (!state.assignment?.active) throw new VerbRefusal('Active primary assignment required; next: Read task-status and ask the coordinator to reconcile ownership before retrying');
  if (input.action === 'rework') reworkOwnership(input, state);
  else assignDecision(config, actor, input, state, settings, now);
}

function reworkOwnership(input: Extract<Update, { action: 'rework' }>, state: BodyState) {

  if (input.workCycle !== state.assignment!.workCycle) throw new VerbRefusal('Stale work cycle; next: Read task-status and ask the coordinator to reconcile ownership before retrying');

  if (state.execution) {
    state.executionHistory ??= [];
    state.executionHistory.push(state.execution);
  }

  state.assignment!.workCycle++;

  resetExecution(state);
}

function assignDecision(config: FactoryConfig, actor: Actor, input: Extract<Update, { action: 'assign-decision' }>, state: BodyState, settings: ReadinessConfig, now: string) {

  const roles = decisionsFor(settings)[input.purpose]?.roles;

  if (!roles?.includes(input.targetRole) || input.targetSession === state.assignment!.sessionId) throw new VerbRefusal('Unknown or non-independent decision role/session; next: Read task-status and ask the coordinator to reconcile ownership before retrying');

  authorize(config, { role: input.targetRole, sessionId: input.targetSession }, decisionPermission(settings, input.purpose));

  const target = { role: input.targetRole, scope: input.scope };
  if (state.decisionAssignments.some(a => a.id === input.targetId || (a.active && decisionScopesOverlap(a, target)))) throw new VerbRefusal('Decision scope already assigned; no duplicate assignment; next: Read task-status and ask the coordinator to reconcile ownership before retrying');

  const head = requireDecisionAssignment(settings, state, input.purpose, input.targetReference.startsWith('orca-session://'));
  const placement = verifyOrcaAssignment(config, actor, input, state.assignment!.workCycle, settings.repository, head);

  state.decisionAssignments.push({ ...assignmentFields(input, state.assignment!.workCycle, now, placement), reference: input.targetReference });
}


function assignmentFields(input: Extract<Update, { action: 'assign' | 'assign-decision' }>, workCycle: number,
  at: string, placement: ReturnType<typeof verifyOrcaAssignment>) {
  return { ...placement, id: input.targetId, owner: input.targetOwner,
    role: input.targetRole, sessionId: input.targetSession, workCycle, scope: input.scope, at, active: true };
}


function resetExecution(state: BodyState) {
  state.progress = null;
  state.execution = null;
  for (const assignment of state.decisionAssignments) assignment.active = false;
}
