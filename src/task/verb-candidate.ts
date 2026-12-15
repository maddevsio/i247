import { commitShaSchema } from '../model/commit-sha.js';
import { bindTaskCheckout } from './checkout.js';

import { z } from 'zod';
import { validateDecisionNotes } from '../publication/decisions.js';
import { github } from '../pr/observation.js';
import { VerbRefusal } from '../model/verb-refusal.js';

import type { VerbContext } from './verb-context.js';
import { hash, positive, type OwnedVerbInput } from './verb-input.js';

export function prepareVerbCandidate(context: VerbContext, input: OwnedVerbInput, checkout?: string, progress?: (message: string) => void) {
  const { decision, actor, settings, candidateFacts } = context;
  const assignment = ownedAssignment(context, input);
  const pull = candidatePull(context, input);
  if (decision) progress?.(`${input.command}: recording decision and observing candidate readiness...\n`);
  const candidate = { ...context, input, assignment, pull, checkout };
  rejectChangedHead(candidate);
  if (['task-start', 'task-impl', 'review', 'decide'].includes(input.command)) {
    const released = decision ? releasedDecisionAssignments(context, assignment!) : [];
    bindTaskCheckout(settings.repository, input.issue, assignment!.id, actor, checkout, candidateFacts?.pull.head.sha, ...(released.length ? [released] as const : []));
  }
  requireWorkerResult(candidate);
  return candidate;
}

function releasedDecisionAssignments({ state, actor }: VerbContext, current: NonNullable<VerbContext['state']>['decisionAssignments'][number]) {
  return state!.decisionAssignments.filter(a => !a.active && a.role === actor.role && a.sessionId === actor.sessionId
    && a.scope.some(id => current.scope.includes(id))).map(a => a.id);
}

export type CandidateContext = ReturnType<typeof prepareVerbCandidate>;

function rejectChangedHead(context: CandidateContext) {
  const { pull, state, actor, input, decision, purpose, assignment } = context;
  // Assignment receipts keep their derived target ID; find retries by the semantic fingerprint.
  if (pull) {
    for (const receipt of state!.requests) {
      if (!receipt.publication) continue;
      const originalHead = receipt.publication.sha;
      const originalSemantic = hash({ actor, input: { ...input, command: decision && purpose === 'review' ? 'review' : input.command }, head: originalHead, generation: assignment!.id });
      if ((receipt.id.startsWith(`verb-${originalSemantic}-`) || receipt.id.startsWith(`comment-verb-${originalSemantic}-`)) && originalHead !== pull.head.sha) {
        throw new VerbRefusal(`head changed since the original request (${originalHead} → ${pull.head.sha}); ${decision ? 'wait for task-impl on it (task-status), then review that SHA' : 're-check the new head'}`);
      }
    }
  }
}

function requireWorkerResult(context: CandidateContext) {
  const { decision, state, pull } = context;
  if (decision && (!state?.progress || state.progress.sha !== pull!.head.sha || state.progress.requirementsHash !== state.requirements.hash)) throw new VerbRefusal(`no task-impl for ${pull!.head.sha}; wait for the implementer`);
}

function ownedAssignment(context: VerbContext, input: OwnedVerbInput) {
  const { decision, state, actor, coordinator, policy, purpose } = context;
  const assignment = decision ? decisionAssignment(context) : state?.assignment;
  if (!coordinator && (!assignment?.active || assignment.role !== actor.role || assignment.sessionId !== actor.sessionId)) throw new VerbRefusal('Current owned assignment required');
  if (input.command === 'review' || input.command === 'decide') {
    if (!policy || (input.command === 'review' && purpose !== 'review')) throw new VerbRefusal('Decision recorded no current-cycle review criterion or configured purpose for this role');
    validateDecisionNotes(policy, input.verdict, input.notes);
  }
  return assignment;
}

function candidatePull(context: VerbContext, input: OwnedVerbInput) {
  const { candidateFacts, settings } = context;
  const pull = candidateFacts?.pull ?? ('pr' in input ? verbPullSchema.parse(github(`repos/${settings.repository}/pulls/${input.pr}`)) : null);
  if (pull && 'pr' in input && pull.number !== input.pr) throw new Error('GitHub returned another PR');
  return pull;
}

function decisionAssignment({ state, actor, policy, purpose, settings }: VerbContext) {
  const owned = state?.decisionAssignments.filter(a => a.active && a.role === actor.role && a.sessionId === actor.sessionId);
  const scope = policy?.criterion || settings.outcomes.find(row => row.source === (purpose === 'review' ? 'review' : 'decision'))?.id;
  return owned?.find(a => a.scope.some(id => id === scope)) ?? owned?.[0];
}

const verbPullSchema = z.object({ number: positive, html_url: z.url(), head: z.object({ sha: commitShaSchema }) });
