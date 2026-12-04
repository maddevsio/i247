import { candidateLaunch } from '../throttle/throttle-runtime.js';
import { alreadyAssigned } from './task-assignment-verbs.js';
import type { Actor } from '../config/authorization.js';
import type { FactoryConfig } from '../config/config.js';
import type { PublicationObservations } from '../pr/pr-status.js';
import * as taskCleanup from './task-cleanup.js';
import { deliverTask, markTaskReady } from './task-delivery-verbs.js';
import { prepareVerbCandidate } from './task-verb-candidate.js';
import { type VerbContext, observeVerb } from './task-verb-context.js';
import { githubProgressCounters } from '../github/github-progress.js';
import * as progressReporter from '../platform/command-progress.js';
import { verbInput, type ActiveVerbInput } from './task-verb-input.js';
import { verbOperation } from './task-verb-operation.js';
import { prepareVerbPublication, publishVerb } from './task-verb-publication.js';
import { verbReceipt } from './task-verb-receipt.js';
import { recoverIssueNotices } from '../publication/github-issue-records.js';

type Result = ReturnType<typeof taskCleanup.cleanupTask> | ReturnType<typeof markTaskReady>
  | ReturnType<typeof deliverTask> | ReturnType<typeof publishVerb> | NonNullable<ReturnType<typeof alreadyAssigned>>;
type ResultKeys<T> = T extends unknown ? keyof T : never;
type CommonResult<T, Whole = T> = T extends unknown
  ? T & { [K in Exclude<ResultKeys<Whole>, keyof T>]?: undefined } : never;
type CandidateLaunch = NonNullable<ReturnType<typeof candidateLaunch>>;
type LaunchHint = CandidateLaunch & { requestedProfile: string; reason: string };

/** Meaning-only operations reuse the canonical publishers and their durable retry receipts. */
export function runTaskVerb(config: FactoryConfig, actor: Actor, raw: unknown, progress?: (message: string) => void, observations: PublicationObservations = { ci: new Map(), briefs: new Map() }, checkout?: string): CommonResult<Result> & { launch?: LaunchHint } {
  const input = verbInput.parse(raw);
  if (input.command === 'task-cleanup') return taskCleanup.cleanupTask(config, actor, input.projectId, input.issue, checkout);
  const execute = () => executeTaskVerb(config, actor, input, progress, observations, checkout);
  return progressReporter.withPhaseProgress(input.command, execute, { reuse: true, counters: githubProgressCounters, owner: `${actor.role}/${actor.sessionId}` });
}

function executeTaskVerb(config: FactoryConfig, actor: Actor, input: ActiveVerbInput, progress: ((message: string) => void) | undefined, observations: PublicationObservations, checkout: string | undefined): CommonResult<Result> & { launch?: LaunchHint } {
  const context = observeVerb(config, actor, input);
  const launch = input.command === 'task-assign' ? assignmentLaunchHint(config, input.projectId, input.targetRole) : undefined;
  const result = executeObservedVerb(context, input, progress, observations, checkout);
  if (!launch) return result;
  const selected = launch.candidate ? JSON.stringify(launch.candidate) : 'none';
  return { ...result, launch, next: `${result.next}; requested profile ${launch.requestedProfile}; capacity advisory selected ${selected} (${launch.reason}); actual profile comes from the T3 launch receipt` };
}

function assignmentLaunchHint(config: FactoryConfig, projectId: string, role: string) {
  const selection = candidateLaunch(config, projectId, role);
  if (!selection) return;
  const reason = [...selection.reasons, selection.notice ?? 'first eligible profile in the configured capacity candidate list'].join(' → ');
  return { ...selection, requestedProfile: config.roles[role].profile, reason };
}

function executeObservedVerb(context: VerbContext, input: ActiveVerbInput, progress: ((message: string) => void) | undefined, observations: PublicationObservations, checkout: string | undefined): CommonResult<Result> {
  if (input.command === 'task-ready') return markTaskReady(context);
  if (input.command === 'deliver') return deliverTask(context, input, observations);
  const existing = alreadyAssigned(context);
  if (existing) {
    recoverIssueNotices(context.settings, context.issue);
    return existing;
  }
  progressReporter.commandPhase('candidate');
  const receipt = verbReceipt(prepareVerbCandidate(context, input, checkout, progress));
  progressReporter.commandPhase('publication');
  prepareVerbPublication(receipt, observations);
  const operation = verbOperation(receipt, observations);
  return publishVerb(receipt, operation, observations);
}
