import { observeVerb } from '../../../src/task/task-verb-context.js';
import { prepareVerbCandidate } from '../../../src/task/task-verb-candidate.js';
import { verbReceipt } from '../../../src/task/task-verb-receipt.js';
import { assignOperation } from '../../../src/task/task-assignment-verbs.js';

export function assignmentProposal(config: Parameters<typeof observeVerb>[0], issue: number) {
  const input = { command: 'task-assign' as const, projectId: 'example', issue, targetRole: 'implementer', targetSession: 'worker-labels' };
  const actor = { role: 'coordinator', sessionId: 'coordinator-labels' };
  const context = observeVerb(config, actor, input);
  return assignOperation(verbReceipt(prepareVerbCandidate(context, input)), input);
}
