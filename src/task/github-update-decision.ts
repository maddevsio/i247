import { verifyOrcaWorkerWrite } from './orca-assignment.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { sha } from './github-update-input.js';
import { z } from 'zod';
import { authorize, type Actor } from '../config/authorization.js';
import type { FactoryConfig } from '../config/config.js';
import { decisionPermission, decisionsFor, requireEarlierDecisions } from '../publication/decisions.js';
import { currentDecision, type BodyState } from '../publication/github-body.js';
import type { Decision } from './github-update-input.js';
import { github, type ReadinessConfig } from '../pr/observation.js';
import type { PublicationObservations } from '../pr/status.js';

export function decisionOperation(config: FactoryConfig, actor: Actor, observations?: PublicationObservations) {
  return (input: Decision, state: BodyState, settings: ReadinessConfig, now: string) => {
    if (input.action === 'revoke' || input.action === 'link-comment') {
      changeDecision(config, actor, input, state, settings, now, observations);
      return;
    }
    recordDecision(config, actor, input, state, settings, now, observations);
  };
}

function changeDecision(config: FactoryConfig, actor: Actor, input: Extract<Decision, { action: 'revoke' | 'link-comment' }>, state: BodyState, settings: ReadinessConfig, now: string, observations?: PublicationObservations) {
  const decision = state.decisions.find(d => d.id === input.decisionId);
  if (!decision || decision.role !== actor.role || decision.sessionId !== actor.sessionId) throw new VerbRefusal('Own decision required for revocation; next: Read task-status and reconcile the owned decision assignment and PR head before retrying');
  authorize(config, actor, decisionPermission(settings, decision.purpose));
  if (input.action === 'link-comment') {
    const head = observations?.candidate?.pull ?? reviewHeadSchema.parse(github(`repos/${settings.repository}/pulls/${decision.pr}`));
    if (currentDecision(state, decision.purpose, decision.scope[0], head.head.sha, decisionsFor(settings)[decision.purpose]?.roles.filter(role => role === actor.role))?.id !== decision.id) throw new VerbRefusal('Current owned decision required for comment evidence; next: Read task-status and reconcile the owned decision assignment and PR head before retrying');
    decision.evidence = [...new Set([...decision.evidence, input.reference])];
  } else decision.revokedAt = now;
  return;
}

function independentDecisionAssignment(settings: ReadinessConfig, state: BodyState, input: Extract<Decision, { action: 'record' }>, actor: Actor) {
  const assigned = state.decisionAssignments.find(a => a.id === input.assignmentId);
  if (!decisionsFor(settings)[input.purpose]?.roles.includes(actor.role) || !assigned?.active || assigned.role !== actor.role || assigned.sessionId !== actor.sessionId
    || assigned.workCycle !== input.workCycle || state.assignment?.workCycle !== input.workCycle || !state.assignment.active
    || state.assignment.sessionId === actor.sessionId || input.scope.some(s => !assigned.scope.includes(s))) throw new VerbRefusal('Current independent decision assignment/cycle/scope required; next: Read task-status and reconcile the owned decision assignment and PR head before retrying');
  return assigned;
}

function recordDecision(config: FactoryConfig, actor: Actor, input: Extract<Decision, { action: 'record' }>, state: BodyState, settings: ReadinessConfig, now: string, observations?: PublicationObservations) {

  if (decisionsFor(settings)[input.purpose]?.kind === 'human') throw new VerbRefusal('Human decisions are reserved; next: Read task-status and reconcile the owned decision assignment and PR head before retrying');
  authorize(config, actor, decisionPermission(settings, input.purpose));
  const assigned = independentDecisionAssignment(settings, state, input, actor);
  const head = observations?.candidate?.pull ?? decisionPullSchema.parse(github(`repos/${settings.repository}/pulls/${input.pr}`));
  if (head.head.sha !== input.sha) throw new VerbRefusal('Decision SHA differs from actual PR head; next: Read task-status and reconcile the owned decision assignment and PR head before retrying');
  verifyOrcaWorkerWrite(config, actor, input.issue, assigned, process.cwd(), settings.repository, input.sha);
  requireEarlierDecisions(settings, state, input.purpose, input.sha, head.base?.sha);
  if (settings.allowSharedDecisionAgent === false && state.decisions.some(d => d.sessionId === actor.sessionId && d.purpose !== input.purpose && d.sha === input.sha)) throw new VerbRefusal('Project requires separate agents for different decision purposes on the same candidate');
  state.decisions.push({ id: input.requestId, assignmentId: assigned.id, purpose: input.purpose, role: actor.role, sessionId: actor.sessionId,
    pr: input.pr, sha: input.sha, requirementsHash: state.requirements.hash, workCycle: input.workCycle, scope: input.scope, verdict: input.verdict, evidence: input.evidence, reason: input.reason, at: now, revokedAt: null });
}

const reviewHeadSchema = z.object({ head: z.object({ sha }) });
const decisionPullSchema = z.object({ head: z.object({ sha }), base: z.object({ sha }).optional() });
