import { verifyOrcaWorkerWrite } from './orca-assignment.js';
import { bindTaskCheckout } from './checkout.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { z } from 'zod';
import { authorize, type Actor } from '../config/authorization.js';
import type { FactoryConfig } from '../config/config.js';
import { type BodyState } from '../publication/github-body.js';
import { github, type ReadinessConfig } from '../pr/observation.js';
import { observeTask } from './observation.js';

function owned(state: BodyState, actor: Actor) {
  if (!state.assignment?.active || state.assignment.role !== actor.role || state.assignment.sessionId !== actor.sessionId) throw new VerbRefusal('Active GitHub assignment ownership required; next: Read task-status and reconcile the current assignment and PR head before retrying');
  return state.assignment;
}

import { digest, refreshRequirements } from '../publication/github-requirements.js';
import type { Update } from './github-update-input.js';
import { sha } from './github-update-input.js';

export function applyWorkerUpdate(config: FactoryConfig, actor: Actor, input: Update, state: BodyState, settings: ReadinessConfig, now: string, checkout?: string) {

  authorize(config, actor, 'work.submit');

  const assignment = owned(state, actor);
  if (input.action === 'start') verifyOrcaWorkerWrite(config, actor, input.issue, assignment, checkout, settings.repository);
  bindTaskCheckout(settings.repository, input.issue, assignment.id, actor, checkout, undefined);
  if (input.action === 'checkpoint' || input.action === 'start') checkpointUpdate(actor, input, state, now);
  else if (input.action === 'progress') resultUpdate(actor, input, state, settings, now);
  else {

        const current = observeTask(settings, input.issue).issue;

        refreshRequirements(state, current.body ?? '', settings.taskSections);
  }
}

function checkpointUpdate(actor: Actor, input: Extract<Update, { action: 'checkpoint' | 'start' }>, state: BodyState, now: string) {

  const assignment = owned(state, actor);

  if (assignment.id !== input.assignmentId || assignment.workCycle !== input.workCycle) throw new VerbRefusal('Current primary assignment ID/cycle required; next: Read task-status and reconcile the current assignment and PR head before retrying');

  const previous = state.execution;

  if (input.action === 'start' && previous) throw new VerbRefusal('Execution already recorded; cannot backdate start; next: Read task-status and reconcile the current assignment and PR head before retrying');

  state.execution = { ...previous, ...input.facts, assignmentId: assignment.id, workCycle: assignment.workCycle,
    startedAt: input.action === 'start' ? now : previous?.startedAt ?? null,
    ...checkpointProgress(input, previous, now) };
}

function resultUpdate(actor: Actor, input: Extract<Update, { action: 'progress' }>, state: BodyState, settings: ReadinessConfig, now: string) {

  const assignment = owned(state, actor);

  if (assignment.workCycle !== input.workCycle) throw new VerbRefusal('Stale work cycle; next: Read task-status and reconcile the current assignment and PR head before retrying');

  const head = progressHeadSchema.parse(github(`repos/${settings.repository}/pulls/${input.pr}`));

  if (head.head.sha !== input.progress.sha) throw new VerbRefusal('Result SHA differs from actual PR head; next: Read task-status and reconcile the current assignment and PR head before retrying');

  if (input.progress.outcomes?.some(result => !assignment.scope.includes(result.id) || !settings.outcomes.some(row => row.id === result.id && row.source === 'result'))) throw new VerbRefusal('Result outside owned configured criterion scope; next: Read task-status and reconcile the current assignment and PR head before retrying');

  const previous = state.progress;

  const substantive = (value: Pick<NonNullable<BodyState['progress']>, 'sha' | 'evidence' | 'outcomes' | 'slices'>) =>
    digest({ sha: value.sha, evidence: value.evidence, outcomes: value.outcomes, slices: value.slices });

  const substantiveHash = substantive(input.progress);
  if (!previous || (previous.substantiveHash ?? substantive(previous)) !== substantiveHash) {
    state.execution ??= { assignmentId: assignment.id, workCycle: assignment.workCycle, input: null, output: null, resources: null, checkpointDue: null, wait: null, next: null, startedAt: null, progressedAt: null, progress: null };
    state.execution.progressedAt = now;
  }

  state.progress = { ...previous, ...input.progress, substantiveHash,
    outcomes: input.progress.outcomes?.map(outcome => ({ ...previous?.outcomes?.find(old => old.id === outcome.id), ...outcome })),
    slices: input.progress.slices.map(slice => ({ ...previous?.slices.find(old => old.issue === slice.issue), ...slice })), at: now, role: actor.role, sessionId: actor.sessionId, assignmentId: assignment.id, workCycle: assignment.workCycle, operationId: input.requestId, requirementsHash: state.requirements.hash };
}

function checkpointProgress(input: Extract<Update, { action: 'checkpoint' | 'start' }>, previous: BodyState['execution'], now: string) {
  return {
          progressedAt: input.action === 'checkpoint' && input.progress !== null && input.progress !== previous?.progress ? now : previous?.progressedAt ?? null,
          progress: input.action === 'checkpoint' ? input.progress ?? previous?.progress ?? null : null
  };
}

const progressHeadSchema = z.object({ head: z.object({ sha }) });
