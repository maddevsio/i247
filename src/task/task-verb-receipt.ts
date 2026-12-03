import { invocationConfigFlag } from '../config/config-source.js';
import { stalledSignal } from './task-stalled.js';
import { createHash } from 'node:crypto';
import { retirePublications } from '../publication/publication-state.js';
import { issueRequirements } from './task-observation.js';
import { VerbRefusal } from '../model/verb-refusal.js';

const receiptDigestLength = 12;

import type { CandidateContext } from './task-verb-candidate.js';
import { hash } from './task-verb-input.js';

type Request = NonNullable<CandidateContext['state']>['requests'][number];

function triageRequest(context: CandidateContext, candidate: Request | undefined) {
  const { state, settings } = context;
  if (candidate?.command?.finishedAt === null) return candidate;
  if (state?.triage?.requestId !== candidate?.id || stalledSignal(state, settings.stalled, Date.now())?.line) return undefined;
  return candidate;
}

function retainedRequest(context: CandidateContext, candidate: Request | undefined) {
  const { input, state } = context;
  if (input.command === 'task-triage') return triageRequest(context, candidate);
  const target = 'targetRole' in input ? [state?.assignment, ...state?.decisionAssignments ?? []].find(a => a?.active && a.role === input.targetRole) : null;
  if (input.command === 'task-assign' && (!target || target.id !== candidate?.id)) return undefined;
  if (state && completedForPreviousRequirements(state, candidate)) return undefined;
  return input.command === 'task-release' && target ? undefined : candidate;
}

function completedForPreviousRequirements(state: NonNullable<CandidateContext['state']>, candidate: Request | undefined) {
  if (candidate?.publication?.status !== 'published' || !candidate.command?.finishedAt) return false;
  const progress = state.progress;
  const evidence = progress?.operationId === candidate.id ? progress : state.decisions.find(decision => decision.id === candidate.id);
  return Boolean(evidence && evidence.requirementsHash !== state.requirements.hash);
}

export function verbReceipt(context: CandidateContext) {
  const { actor, input, decision, purpose, pull, issue, coordinator, assignment, state } = context;
  const semantic = hash({ actor, input: { ...input, command: decision && purpose === 'review' ? 'review' : input.command }, head: pull?.head.sha, ...(input.command === 'task-reconcile' ? { requirements: createHash('sha256').update(issueRequirements(issue.body, context.settings.taskSections)).digest('hex') } : {}), generation: coordinator ? null : assignment!.id });
  const prefix = `verb-${semantic}-`;
  const candidate = state?.requests.findLast(r => r.id.startsWith(prefix));
  const retained = retainedRequest(context, candidate);
  refuseSupersededRequest(context, retained);
  const requestId = retained?.id ?? prefix + hash(state?.version ?? 0).slice(0, receiptDigestLength);
  const common = { projectId: input.projectId, issue: input.issue, requestId, expectedVersion: state?.version ?? 0 };
  return { ...context, retained, requestId, common };
}
export type ReceiptContext = ReturnType<typeof verbReceipt>;

function refuseSupersededRequest(context: CandidateContext, retained: ReturnType<typeof retainedRequest>) {
  const { state, settings, input } = context;
  if (!(retained && (retained.publication?.status === 'superseded' || state!.requests.some(r => r.id === `comment-${retained.id}` && r.publication?.status === 'superseded')))) {
    return;
  }

  retirePublications(settings, input.issue);
  throw new VerbRefusal(`Publication superseded; re-check current requirements and run i247 task-reconcile${invocationConfigFlag(context.config)} --role <owner-role> --session <assigned-thread> --issue ${input.issue}`);
}
