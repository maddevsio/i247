import { publishCommandOutcome } from './github-issue-outcome.js';
import { issueProtocolState } from './github-issue-records.js';
import { finishCommand, requireSameGithubWriter } from '../cli/command-receipt.js';
import { writeIssue } from './github-body-write.js';
import { issueResponse } from '../task/github-update-input.js';
import { github, observePull, type ReadinessConfig } from '../pr/observation.js';
import type { PublicationObservations } from '../pr/status.js';
import { observedRequirements } from './github-requirements.js';
import { VerbRefusal } from '../model/verb-refusal.js';

/** The verb completes its receipt only after all of its publications have returned. */
export function finishGithubCommand(settings: ReadinessConfig, requestId: string, exit = 0, observations?: PublicationObservations, decisionNotes?: string) {
  const endpoint = `repos/${settings.repository}/issues/${settings.issue}`;
  const before = issueResponse.parse(github(endpoint));
  const state = issueProtocolState(settings, before)!;
  const receipt = state.requests.find(entry => entry.id === requestId)!;
  if (!receipt.command || receipt.command.finishedAt !== null) return state.version;
  requireSameGithubWriter(receipt);
  let resultBody: string | undefined;
  if (exit === 0 && receipt.mutation) {
    if (receipt.publication && ['progress', 'record'].includes(receipt.mutation.action)) {
      const accepted = observedRequirements(before.body, settings.taskSections)?.hash === state.requirements.hash;
      const pull = accepted ? observePull(settings, receipt.publication.pr) : undefined;
      if (pull?.head.sha !== receipt.publication.sha) {
        throw new VerbRefusal('Publication pending: requirements or exact PR head changed before the Issue outcome was confirmed');
      }
      if (state.progress?.operationId === requestId) resultBody = pull.body ?? '';
    }
    publishCommandOutcome(settings, state, requestId, receipt.mutation, decisionNotes);
  }
  finishCommand(receipt, new Date().toISOString(), exit);
  state.version++;
  state.updatedAt = receipt.command.finishedAt!;
  writeIssue(endpoint, before, state, settings, observations, resultBody);
  return state.version;
}
