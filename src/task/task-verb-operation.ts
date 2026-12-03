import { createHash } from 'node:crypto';
import type { PublicationObservations } from '../pr/pr-status.js';
import { issueRequirements } from './task-observation.js';
import { VerbRefusal } from '../model/verb-refusal.js';

import { assignOperation, releaseOperation } from './task-assignment-verbs.js';
import type { ReceiptContext } from './task-verb-receipt.js';
import { workerOperation } from './task-worker-verbs.js';

export function verbOperation(context: ReceiptContext, observations: PublicationObservations) {
  const { input, retained, requestId, state, issue, common } = context;
  if (retained) return { projectId: input.projectId, issue: input.issue, requestId, action: 'retry' };
  if (input.command === 'task-reconcile') {
    if (state!.requirements.hash === createHash('sha256').update(issueRequirements(issue.body, context.settings.taskSections)).digest('hex')) throw new VerbRefusal('Requirements have not changed');
    return { ...common, action: 'reconcile' };
  }
  if (input.command === 'task-triage') return { ...common, action: 'triage', decision: input.action, reason: input.reason };
  if (input.command === 'task-assign') return assignOperation(context, input);
  if (input.command === 'task-release') return releaseOperation(context, input);
  return workerOperation(context, input, observations);
}

