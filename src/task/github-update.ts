import * as stalled from './task-stalled.js';
import { type Actor } from '../config/authorization.js';
import type { FactoryConfig } from '../config/config.js';
import { runMutation } from '../publication/github-mutation.js';
import { decisionOperation } from './github-update-decision.js';
import { githubDecisionInput, githubUpdateInput } from './github-update-input.js';
import { applyOwnership } from './github-update-ownership.js';
import { applyWorkerUpdate } from './github-update-progress.js';
import type { PublicationObservations } from '../pr/pr-status.js';

export function recordGithubDecision(config: FactoryConfig, actor: Actor, raw: unknown, observations?: PublicationObservations, complete = true): unknown {
  return runMutation(config, actor, raw, 'github.decision', githubDecisionInput, decisionOperation(config, actor, observations), undefined, observations, complete);
}
export function updateGithubTask(config: FactoryConfig, actor: Actor, raw: unknown, clock?: () => Date, observations?: PublicationObservations, checkout?: string): unknown {
  return runMutation(config, actor, raw, 'github.update', githubUpdateInput, (input, state, settings, now) => {
    if (input.action === 'triage') { stalled.recordTriage(config, actor, input, state, settings, now); return; }
    if (applyOwnership(config, actor, input, state, settings, now)) return;
    applyWorkerUpdate(config, actor, input, state, settings, now, checkout);
  }, clock, observations);
}

export { finishGithubCommand } from '../publication/github-command.js';
export { githubDecisionInput, githubUpdateInput } from './github-update-input.js';
