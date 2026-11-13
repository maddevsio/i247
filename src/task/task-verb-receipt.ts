import { sinkingSignal } from './task-sinking.js';
import { createHash } from 'node:crypto';
import { retirePublications } from '../publication/publication-state.js';
import { issueRequirements } from './task-observation.js';
import { VerbRefusal } from '../cli/verb-refusal.js';

import type { CandidateContext } from './task-verb-candidate.js';
import { hash } from './task-verb-input.js';

type Request = NonNullable<CandidateContext['state']>['requests'][number];

function triageRequest(context: CandidateContext, candidate: Request | undefined) {
  const { state, settings } = context;
  if (candidate?.command?.finishedAt === null) return candidate;
  if (state?.triage?.requestId !== candidate?.id || sinkingSignal(state, settings.sinking, Date.now())?.line) return undefined;
  return candidate;
}

function retainedRequest(context: CandidateContext, candidate: Request | undefined) {
  const { input, state } = context;
  if (input.command === 'task-triage') return triageRequest(context, candidate);
  const target = 'targetRole' in input ? [state?.assignment, ...state?.decisionAssignments ?? []].find(a => a?.active && a.role === input.targetRole) : null;
  return input.command === 'task-assign' && (!target || target.id !== candidate?.id) ? undefined : input.command === 'task-release' && target ? undefined : candidate;
}

export function verbReceipt(context: CandidateContext) {
  const { actor, input, decision, purpose, pull, issue, coordinator, assignment, state } = context;
  // Retain implementation receipt identity across the public verb rename.
  const semantic = hash({ actor, input: { ...input, command: decision && purpose === 'review' ? 'review' : input.command === 'task-impl' ? 'task-result' : input.command }, head: pull?.head.sha, ...(input.command === 'task-reconcile' ? { requirements: createHash('sha256').update(issueRequirements(issue.body)).digest('hex') } : {}), generation: coordinator ? null : assignment!.id });
  const prefix = `verb-${semantic}-`;
  const candidate = state?.requests.findLast(r => r.id.startsWith(prefix));
  const retained = retainedRequest(context, candidate);
  refuseSupersededRequest(context, retained);
  const requestId = retained?.id ?? prefix + hash(state?.version ?? 0).slice(0, 12);
  const common = { projectId: input.projectId, issue: input.issue, requestId, expectedVersion: state?.version ?? 0 };
  return { ...context, retained, requestId, common };
}
export type ReceiptContext = ReturnType<typeof verbReceipt>;

function refuseSupersededRequest(context: CandidateContext, retained: ReturnType<typeof retainedRequest>) {
  const { state, settings, input } = context;
  if (retained && (retained.publication?.status === 'superseded' || state!.requests.some(r => r.id === `comment-${retained.id}` && r.publication?.status === 'superseded'))) {
    retirePublications(settings, input.issue);
    throw new VerbRefusal(`Publication superseded; re-check current requirements and run i247 task-reconcile --project ${input.projectId} --role <owner-role> --session <assigned-thread> --issue ${input.issue}`);
  }
}
