import { issueProtocolState } from './github-issue-records.js';
import { finishCommand } from '../cli/command-receipt.js';
import { writeIssue } from './github-body-write.js';
import { issueResponse } from '../task/github-update-input.js';
import { github, type ReadinessConfig } from '../pr/pr-observation.js';
import type { PublicationObservations } from '../pr/pr-status.js';

/** The verb completes its receipt only after all of its publications have returned. */
export function finishGithubCommand(settings: ReadinessConfig, requestId: string, exit = 0, observations?: PublicationObservations) {
  const endpoint = `repos/${settings.repository}/issues/${settings.issue}`;
  const before = observations?.issue ?? issueResponse.parse(github(endpoint));
  const state = issueProtocolState(settings, before)!;
  const receipt = state.requests.find(entry => entry.id === requestId)!;
  if (!receipt.command || receipt.command.finishedAt !== null) return state.version;
  finishCommand(receipt, new Date().toISOString(), exit);
  state.version++;
  state.updatedAt = receipt.command.finishedAt!;
  writeIssue(endpoint, before, state, settings, observations);
  return state.version;
}
