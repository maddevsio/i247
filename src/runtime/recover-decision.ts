import type { CliContext } from '../cli/cli-input.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { publishRecoveredDecision } from '../publication/workflow-decisions.js';
import { readWorkflowTaskState } from './management-state.js';
import { workflowOperationInput } from './workflow-operation-input.js';

export async function recoverDecision({ values, output }: CliContext) {
  const { path, config, issue, candidate } = workflowOperationInput(values, 'Decision recovery');
  const stored = readWorkflowTaskState(config, path, issue);
  if (!stored?.candidate || stored.candidate.pr !== candidate.pr || stored.candidate.head !== candidate.head
    || stored.candidate.repository !== candidate.repository) {
    throw new VerbRefusal('Decision recovery requires the recorded issue, PR and exact candidate head.');
  }
  const receipt = await publishRecoveredDecision(path, stored.assignment, stored.candidate);
  output(receipt, () => `Recovered decision ${receipt.publication} for T3 run ${receipt.run}\n`);
}
