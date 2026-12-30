import { orcaCheckoutSchema, sessionSchema } from '../model/session.js';
import { taskMetadataText as text } from '../model/task-metadata-text.js';
import { sha256DigestSchema } from '../model/sha256-digest.js';
import { githubNumberSchema } from '../model/github-number.js';
import { commitShaSchema } from '../model/commit-sha.js';
import { acEvidence } from '../pr/body-input.js';
import { snapshotHash } from './github-requirements.js';
import type { Actor } from '../config/authorization.js';
import { refuseUnfinishedCommand, requireSameGithubWriter } from '../cli/command-receipt.js';
import { historyLimits } from './github-history.js';
import { AdmissionBusy } from '../model/verb-refusal.js';
import { decisionNotesSchema } from '../config/decision-notes.js';
import { z } from 'zod';

const publicationLimits = {
  outcomeLimit: 30,
  progressSliceLimit: 5,
  assignmentScopeLimit: 30,
  resourceLimit: 30,
};


const sha = commitShaSchema;
const reference = z.url();
const evidenceLinks = z.array(reference).max(historyLimits.evidenceLimit);
const assignmentScope = z.array(text).min(1).max(publicationLimits.assignmentScopeLimit);
const checkpointResources = z.array(text).max(publicationLimits.resourceLimit);
export const requirementsSchema = z.looseObject({ algorithm: z.literal('sha256'), hash: sha256DigestSchema, snapshot: z.string().optional(), editId: z.string().min(1).optional() })
  .refine(value => value.snapshot === undefined || snapshotHash(value.snapshot) === value.hash, 'Invalid requirements snapshot hash');
export const sliceSchema = z.looseObject({ issue: githubNumberSchema, phase: z.enum(['not-started', 'implementing', 'blocked', 'reported-complete']),
  reason: text, next: text, trigger: text });
const storedResultSchema = z.looseObject({ id: text, verdict: z.enum(['passed', 'failed', 'pending', 'blocked', 'unknown']), summary: text.optional(),
  evidence: evidenceLinks }).refine(result => result.verdict !== 'passed' || result.evidence.length > 0, 'Passed result requires evidence');
const resultSchema = storedResultSchema.safeExtend({ summary: text });
export const progressSchema = z.strictObject({ notes: z.string().optional(), acEvidence: acEvidence.optional(), sha, reason: text, next: text, trigger: text, evidence: evidenceLinks,
  requirementsHash: sha256DigestSchema.optional(), substantiveHash: sha256DigestSchema.optional(), role: text.optional(), sessionId: text.optional(), assignmentId: text.optional(), operationId: text.optional(), workCycle: z.int().positive().optional(), outcomes: z.array(resultSchema).max(publicationLimits.outcomeLimit).optional(),
  slices: z.array(sliceSchema).max(publicationLimits.progressSliceLimit).refine(values => new Set(values.map(v => v.issue)).size === values.length, 'Duplicate progress slice'), at: z.iso.datetime() });
const storedProgressSchema = progressSchema.loose().extend({
  outcomes: z.array(storedResultSchema).max(publicationLimits.outcomeLimit).optional(),
});
const bindingSchema = z.union([
  z.looseObject({ threadId: text, link: z.string().startsWith('t3-thread://'), reference }),
  z.looseObject({ session: sessionSchema, link: z.string().startsWith('orca-session://'), reference }),
]);
const assignmentSchema = z.looseObject({ id: text, owner: text, role: text, sessionId: text, session: sessionSchema.optional(), orcaCheckout: orcaCheckoutSchema.optional(), workCycle: z.int().positive(),
  scope: assignmentScope, reference, at: z.iso.datetime(), active: z.boolean() });
export const checkpointFactsSchema = z.strictObject({ input: text, output: text, resources: checkpointResources,
  checkpointDue: z.iso.datetime().nullable(), wait: text.nullable(), next: text.nullable() });
const executionSchema = checkpointFactsSchema.loose().extend({ input: text.nullable(), output: text.nullable(), resources: checkpointResources.nullable(), assignmentId: text, workCycle: z.int().positive(),
  startedAt: z.iso.datetime().nullable(), progressedAt: z.iso.datetime().nullable(), progress: text.nullable() });
const decisionSchema = z.looseObject({ id: text, pr: githubNumberSchema, assignmentId: text, purpose: z.string().regex(/^[a-z][a-z0-9_-]*$/), role: text, sessionId: text,
  sha, requirementsHash: sha256DigestSchema, workCycle: z.int().positive(), scope: assignmentScope, verdict: z.enum(['passed', 'failed', 'blocked']),
  evidence: evidenceLinks.min(1), reason: decisionNotesSchema, at: z.iso.datetime(), revokedAt: z.iso.datetime().nullable() });
export const triageAction = z.enum(['reprioritize', 'restart', 'split', 'keep']);
const countsSchema = z.strictObject({ ownReturns: z.int().nonnegative(), externalReturns: z.int().nonnegative(), ageHours: z.number().nonnegative() });
export const triageSchema = z.looseObject({ requestId: z.string(), assignmentId: z.string(), at: z.iso.datetime(),
  action: triageAction, reason: z.string(), role: z.string(), sessionId: z.string(), counts: countsSchema });

export const bodyStateSchema = z.looseObject({ schemaVersion: z.int().positive(), version: z.int().positive(), issue: reference, updatedAt: z.iso.datetime(),
  requirements: requirementsSchema, assignment: assignmentSchema.nullable(), decisionAssignments: z.array(assignmentSchema).max(historyLimits.activeDecisionAssignmentLimit),
  assignmentHistory: z.array(z.looseObject({ assignment: assignmentSchema,
    binding: bindingSchema.nullable().optional(),
    progress: storedProgressSchema.nullable().optional(), execution: executionSchema.nullable().optional(), checkoutReleasedAt: z.iso.datetime().optional(), disposition: z.enum(['stopped', 'completed']), reason: text, reference, at: z.iso.datetime() })).max(historyLimits.assignmentHistoryLimit).optional(),
  binding: bindingSchema.nullable(), progress: storedProgressSchema.nullable(),
  execution: executionSchema.nullable().optional(), triage: triageSchema.optional(),
  deliveryVerification: z.looseObject({ ci: z.object({ run: z.int().positive(), attempt: z.int().positive() }).optional(), pr: githubNumberSchema, head: sha, expectedBase: sha.nullable(), testedMerge: sha.nullable(),
    testedTree: sha.nullable().optional(), actualTree: sha.nullable().optional(), mergeCommit: sha.nullable(), actualParent: sha.nullable(), status: z.enum(['pending', 'matched', 'mismatch', 'unknown']), warning: text.nullable(), at: z.iso.datetime() }).optional(),
  delivery: z.looseObject({ pr: githubNumberSchema, sha, at: z.iso.datetime() }).optional(),
  executionHistory: z.array(executionSchema).max(historyLimits.executionHistoryLimit).optional(),
  decisions: z.array(decisionSchema).max(historyLimits.decisionHistoryLimit), requirementsHistory: z.array(z.looseObject({ requirements: requirementsSchema })).max(historyLimits.requirementsHistoryLimit),
  legacy: z.looseObject({ disposition: z.literal('historical-provenance-only'), references: z.array(reference).max(historyLimits.legacyReferenceLimit) }),
  requests: z.array(z.looseObject({ id: text, digest: sha256DigestSchema, tool: z.enum(['github.update', 'github.decision']).optional(), mutation: z.strictObject({ action: text, purpose: text.optional(), targetId: text.optional(), assignmentId: text.optional() }).optional(), command: z.looseObject({ verb: text, issue: z.int().nonnegative(), pr: githubNumberSchema.nullable().optional(), head: sha.nullable().optional(), alias: text, role: text, githubWriter: text.optional(), sessionId: text.optional(), assignmentId: text.optional(), startedAt: z.iso.datetime(), finishedAt: z.iso.datetime().nullable(), exit: z.int().nullable(), recovery: text.optional() }).optional(), publication: z.looseObject({ pr: githubNumberSchema, sha, workCycle: z.int().positive(), status: z.enum(['pending', 'published', 'superseded']), error: text.nullable() }).nullable() })).max(historyLimits.requestHistoryLimit),
});
export type BodyState = z.infer<typeof bodyStateSchema>;

type DecisionScope = Pick<BodyState['decisionAssignments'][number], 'role' | 'scope'>;

export function decisionScopesOverlap(first: DecisionScope, second: DecisionScope) {
  return first.role === second.role && first.scope.some(scope => second.scope.includes(scope));
}

/** Old operations remain history; only the active work cycle can require recovery. */
export function pendingPublications(state: BodyState | null) {
  const assignment = state?.assignment;
  return assignment?.active ? state!.requests.filter(request => request.publication?.status === 'pending' && request.publication.workCycle === assignment.workCycle) : [];
}

/** Exact SHA/cycle/scope and active independent assignment are mandatory for a current decision. */
export function currentDecision(state: BodyState | null, purpose: string, scope: string, revision: string, roles: readonly string[] | undefined) {
  if (!state?.assignment?.active || !roles) return null;
  return state.decisions.findLast(decision => {
    const assigned = state.decisionAssignments.find(assignment => assignment.id === decision.assignmentId);
    return state.requests.some(r => r.id === decision.id && r.publication?.status === 'published' && r.publication.error === null && r.publication.sha === decision.sha && r.publication.workCycle === decision.workCycle) && decision.requirementsHash === state.requirements.hash && decision.purpose === purpose && decision.sha === revision && decision.workCycle === state.assignment!.workCycle
      && decision.scope.includes(scope) && decision.revokedAt === null && roles.includes(decision.role)
      && assigned?.active === true && assigned.role === decision.role && assigned.sessionId === decision.sessionId
      && assigned.workCycle === decision.workCycle && assigned.scope.includes(scope)
      && decision.sessionId !== state.assignment!.sessionId;
  }) ?? null;
}

/** Worker results are scoped declarations, distinct from independent reviewer/acceptor decisions. */
export function currentResult(state: BodyState | null, scope: string, revision: string) {
  const assignment = state?.assignment;
  const result = state?.progress;
  if (!assignment?.active || !result || result.requirementsHash !== state!.requirements.hash || result.sha !== revision || !resultOwner(result, assignment, scope)
    || !state!.requests.some(r => r.id === result.operationId && r.publication?.status === 'published' && r.publication.error === null && r.publication.sha === revision && r.publication.workCycle === assignment.workCycle)) return null;
  return result.outcomes?.find(outcome => outcome.id === scope) ?? null;
}

/** Persisted request order is admission order: only the oldest pending request may retry. */
export function refusePendingPublication(state: BodyState | null, requestId?: string, actor?: Actor) {
  const pending = state?.requests.find(r => r.publication?.status === 'pending');
  if (pending && pending.id === requestId) {
    requireSameGithubWriter(pending);
    return;
  }
  if (actor) refuseUnfinishedCommand(state, actor);
  if (!pending) return;
  const owner = publicationOwner(state!, pending.id);
  throw new AdmissionBusy(`Publication pending: requestId=${pending.id}; owner=${owner.role}/${owner.owner} (${owner.sessionId}) must retry the same command; wait for ${pending.id}`);
}

/** Comment evidence receipts belong to the same specialist as their decision. */
export function publicationOwner(state: BodyState, requestId: string) {
  const decision = state.decisions.find(d => d.id === requestId || `comment-${d.id}` === requestId);
  return decision ? state.decisionAssignments.find(a => a.id === decision.assignmentId)! : state.assignment!;
}

function resultOwner(result: NonNullable<BodyState['progress']>, assignment: NonNullable<BodyState['assignment']>, scope: string) {
  return result.workCycle === assignment.workCycle && result.assignmentId === assignment.id
    && result.role === assignment.role && result.sessionId === assignment.sessionId && assignment.scope.includes(scope);
}
