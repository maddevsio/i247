import { authorize, type Actor } from './authorization.js';
import { withOwnershipThrottle } from './throttle-assignment.js';
import type { FactoryConfig } from './config.js';
import { decisionPermission, decisionsFor } from './decisions.js';
import { type BodyState } from './github-body.js';
import { requireDecisionAssignment } from './github-decision-assignment.js';
import type { Update } from './github-update-input.js';
import { type ReadinessConfig } from './pr-observation.js';

export function applyOwnership(config: FactoryConfig, actor: Actor, input: Update, state: BodyState, settings: ReadinessConfig, now: string): boolean {
  return withOwnershipThrottle(config, input, () => ownershipOperation(config, actor, input, state, settings, now));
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

  if (actor.role !== config.topology.coordinator) throw new Error('Only coordinator may release ownership');

  const decisionAssignment = state.decisionAssignments.find(a => a.id === input.assignmentId);

  if (decisionAssignment) {
    if (!decisionAssignment.active || decisionAssignment.workCycle !== input.workCycle || state.assignment?.workCycle !== input.workCycle) throw new Error('Current decision assignment ID/cycle required; no foreign, stale or duplicate release');
    decisionAssignment.active = false;
    return;
  }

  const assignment = state.assignment;

  if (!assignment?.active || assignment.id !== input.assignmentId || assignment.workCycle !== input.workCycle) throw new Error('Current primary assignment ID/cycle required; no foreign, stale or duplicate release');

  state.assignmentHistory ??= [];

  state.assignmentHistory.push({ assignment: structuredClone(assignment), binding: state.binding, progress: state.progress, execution: state.execution,
    disposition: input.disposition, reason: input.reason, reference: input.reference, at: now });

  assignment.active = false;

  state.progress = null;

  state.execution = null;

  state.decisionAssignments.forEach(a => { a.active = false; });

  state.binding = null;
}

function assignOwnership(config: FactoryConfig, actor: Actor, input: Extract<Update, { action: 'assign' }>, state: BodyState, settings: ReadinessConfig, now: string) {

  if (actor.role !== config.topology.coordinator || state.assignment?.active) throw new Error('Only coordinator may assign an unassigned issue; no duplicate ownership');

  authorize(config, { role: input.targetRole, sessionId: input.targetSession }, 'work.submit');

  if (input.scope.some(id => !settings.outcomes.some(row => row.id === id))) throw new Error('Assignment outside configured scoped criteria');

  if (state.assignment?.id === input.targetId || state.assignmentHistory?.some(entry => entry.assignment.id === input.targetId)) throw new Error('Primary assignment ID already used');

  state.assignment = { id: input.targetId, owner: input.targetOwner, role: input.targetRole, sessionId: input.targetSession, workCycle: (state.assignment?.workCycle ?? 0) + 1, scope: input.scope, reference: state.issue, at: now, active: true };

  state.binding = { threadId: input.targetSession, link: input.targetReference, reference: input.targetReference };

  state.progress = null;

  state.execution = null;

  state.decisionAssignments.forEach(assignment => { assignment.active = false; });
}

function independentOwnership(config: FactoryConfig, actor: Actor, input: Extract<Update, { action: 'assign-decision' | 'rework' }>, state: BodyState, settings: ReadinessConfig, now: string) {

  if (actor.role !== config.topology.coordinator) throw new Error('Only configured coordinator can assign or rework');

  if (!state.assignment?.active) throw new Error('Active primary assignment required');
  if (input.action === 'rework') reworkOwnership(input, state);
  else assignDecision(config, input, state, settings, now);
}

function reworkOwnership(input: Extract<Update, { action: 'rework' }>, state: BodyState) {

  if (input.workCycle !== state.assignment!.workCycle) throw new Error('Stale work cycle');

  if (state.execution) {
    state.executionHistory ??= [];
    state.executionHistory.push(state.execution);
  }

  state.assignment!.workCycle++;

  state.decisionAssignments.forEach(a => { a.active = false; });

  state.progress = null;

  state.execution = null;
}

function assignDecision(config: FactoryConfig, input: Extract<Update, { action: 'assign-decision' }>, state: BodyState, settings: ReadinessConfig, now: string) {

  const roles = decisionsFor(settings)[input.purpose]?.roles;

  if (!roles?.includes(input.targetRole) || input.targetSession === state.assignment!.sessionId) throw new Error('Unknown or non-independent decision role/session');

  authorize(config, { role: input.targetRole, sessionId: input.targetSession }, decisionPermission(settings, input.purpose));

  if (state.decisionAssignments.some(a => a.id === input.targetId || (a.active && a.scope.some(s => input.scope.includes(s)) && a.role === input.targetRole))) throw new Error('Decision scope already assigned; no duplicate assignment');

  requireDecisionAssignment(settings, state, input.purpose);

  state.decisionAssignments.push({ id: input.targetId, owner: input.targetOwner, role: input.targetRole, sessionId: input.targetSession,
    workCycle: state.assignment!.workCycle, scope: input.scope, reference: input.targetReference, at: now, active: true });
}
