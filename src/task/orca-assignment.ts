import type { BindingPlacement } from '../config/state/schema.js';
import { normalizeSession, type Session } from '../model/session.js';
import { verifyOrcaPlacement } from '../ade/orca-placement.js';
import type { BodyState } from '../publication/github-body.js';
import type { FactoryConfig } from '../config/config.js';
import type { Actor } from '../config/authorization.js';
import { requireSessionPlacement, resolveBinding, sessionBindingKey } from '../config/state/bindings.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import type { Update } from './github-update-input.js';

export function verifyOrcaAssignment(config: FactoryConfig, actor: Actor,
  input: Extract<Update, { action: 'assign' | 'assign-decision' }>, workCycle: number, repository: string, head?: string) {
  const task = String(input.issue);
  const target = { role: input.targetRole, sessionId: input.targetSession };
  const key = sessionBindingKey(target.role, target.sessionId, task);
  const observed = resolveBinding(config, key).session ?? resolveBinding(config, target.role).session;
  const parent = resolveBinding(config, actor.role).session;
  if (observed?.backend !== 'orca' && parent?.backend !== 'orca' && !input.targetReference.startsWith('orca-session://')) return;
  if (observed?.backend !== 'orca' || observed.sessionId !== target.sessionId
    || input.targetReference !== `orca-session://session/${encodeURIComponent(target.sessionId)}`) {
    throw new VerbRefusal('Orca assignment requires a registered task-scoped native session and matching reference; reconcile the pending dispatch');
  }
  const placement = requireSessionPlacement(config, target, task)?.placement;
  verifyAssignmentPlacement(actor, placement, workCycle, input.action, head);
  verifyRepository(placement, observed, repository);
  return { session: observed, orcaCheckout: placement.orca };
}

function verifyAssignmentPlacement(actor: Actor, placement: BindingPlacement | undefined, workCycle: number,
  action: 'assign' | 'assign-decision', head?: string): asserts placement is Extract<BindingPlacement, { kind: 'delegate' }> & { orca: NonNullable<Extract<BindingPlacement, { kind: 'delegate' }>['orca']> } {
  if (placement?.kind !== 'delegate' || placement.parentRole !== actor.role || placement.parentThreadId !== actor.sessionId) {
    throw new VerbRefusal('Orca assignment must come from the registered dispatch parent');
  }
  if (placement.orca?.workCycle !== workCycle) throw new VerbRefusal('Orca launch work cycle mismatch; reconcile the current issue attempt');
  if (action === 'assign-decision' && (!head || placement.orca.sha !== head || placement.orca.branch !== null)) {
    throw new VerbRefusal('Orca decision worker requires a separate detached checkout at the exact candidate SHA');
  }
  if (action === 'assign' && !placement.orca.branch) throw new VerbRefusal('Orca implementer requires a feature branch at the launch SHA');
}

function verifyRepository(placement: BindingPlacement, session: Extract<Session, { backend: 'orca' }>, repository: string) {
  const verified = verifyOrcaPlacement(placement, session);
  if (verified?.projectId !== `github:${repository.toLowerCase()}`) throw new VerbRefusal('Orca launch repository mismatch; reconcile the current issue handoff');
  return verified;
}


export function verifyOrcaWorkerWrite(config: FactoryConfig, actor: Actor, issue: number,
  assignment: NonNullable<BodyState['assignment']>, checkout: string | undefined, repository: string, head?: string) {
  const session = assignment.session;
  if (session?.backend !== 'orca') return;
  const record = requireSessionPlacement(config, actor, String(issue));
  const placement = record?.placement;
  if (placement?.kind !== 'delegate' || !placement.orca || placement.orca.workCycle !== assignment.workCycle || placement.orca.checkout !== checkout) {
    throw new VerbRefusal('Orca worker placement, work cycle or checkout mismatch; reconcile the current assignment');
  }
  if (!sameCheckout(placement.orca, assignment.orcaCheckout)) {
    throw new VerbRefusal('Orca checkout binding changed; reconcile the current assignment');
  }
  if (head) requireDecisionCheckout(placement.orca, head);
  const registered = normalizeSession(record!);
  if (!sameLaunch(registered, session)) throw new VerbRefusal('Orca launch binding changed; reconcile the current assignment');
  const verified = verifyRepository(placement, session, repository);
  if (session.surface === 'terminal' && verified.terminalHandle !== process.env.ORCA_TERMINAL_HANDLE) {
    throw new VerbRefusal('Orca caller terminal context mismatch; run from the assigned worker');
  }
}

function sameLaunch(registered: Session, session: Extract<Session, { backend: 'orca' }>) {
  return registered.backend === 'orca' && registered.surface === session.surface
    && registered.launchRef?.id === session.launchRef?.id && registered.launchRef?.lookupId === session.launchRef?.lookupId;
}


type OrcaCheckout = NonNullable<NonNullable<BodyState['assignment']>['orcaCheckout']>;

function sameCheckout(current: OrcaCheckout,
  assigned: NonNullable<BodyState['assignment']>['orcaCheckout']) {
  return assigned !== undefined && current.checkout === assigned.checkout && current.workCycle === assigned.workCycle
    && current.sha === assigned.sha && current.branch === assigned.branch;
}


function requireDecisionCheckout(checkout: OrcaCheckout, head: string) {
  if (checkout.sha !== head || checkout.branch !== null) {
    throw new VerbRefusal('Orca decision checkout must be detached at the exact candidate SHA');
  }
}
