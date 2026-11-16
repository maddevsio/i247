import { taskFieldsDriver } from '../task-fields/task-fields-driver.js';
import { requireThrottle } from '../throttle/throttle-runtime.js';

import { agentAlias } from '../bootstrap/agent-alias.js';
import { refusePendingPublication } from '../publication/github-body.js';
import type { PublicationObservations } from '../pr/pr-status.js';
import { readyTask } from './task-dependencies.js';
import { deliverCandidate } from '../cli/verb-publication.js';
import { VerbRefusal } from '../model/verb-refusal.js';

import type { VerbContext } from './task-verb-context.js';
import type { ActiveVerbInput } from './task-verb-input.js';

export function markTaskReady(context: VerbContext) {
  const { state, actor, settings, input } = context;
  refusePendingPublication(state, undefined, actor);
  const result = readyTask(settings, input.issue);
  return { command: input.command, alias: `Issue #${input.issue}`, result, next: `Ready: #${input.issue}` };

}

export function deliverTask(context: VerbContext, input: Extract<ActiveVerbInput, { command: 'deliver' }>, observations: PublicationObservations) {
  const { state, actor, settings } = context;
  requireTaskDelivery(context, input);
  const delivery = deliverCandidate(settings, input.pr, observations);
  if (delivery.refreshError) {
    const recovery = delivery.refreshError.target === 'issue'
      ? `i247 deliver --project ${input.projectId} --role ${actor.role} --session ${actor.sessionId} --issue ${input.issue} --pr ${input.pr}`
      : `for each affected open PR run i247 pr-status-update --project ${input.projectId} --role ${actor.role} --session ${actor.sessionId} --pr <affected-pr> --issue <linked-issue>`;
    process.stderr.write(`warning: delivery recorded; ${delivery.refreshError.target} label refresh deferred: ${delivery.refreshError.message}; retry: ${recovery}\n`);
  }
  const deferred = delivery.deferred.map(item => ({ ...item, command: `i247 task-ready --project ${input.projectId} --role ${actor.role} --session ${actor.sessionId} --issue ${item.issue}` }));
  return { ...delivery, deferred, next: delivery.next + deferred.map(item => `; promotion deferred: #${item.issue} (${item.reason}); retry: ${item.command}`).join('') + (delivery.discoveryError ? `; dependent promotion discovery deferred: ${delivery.discoveryError}; retry: i247 deliver --project ${input.projectId} --role ${actor.role} --session ${actor.sessionId} --issue ${input.issue} --pr ${input.pr}` : ''), alias: agentAlias(actor.role, input.issue, state!.assignment!.workCycle) };


}


/** Shared admission precedes delivery CI and merge effects. */
export function requireTaskDelivery(context: VerbContext, input: Extract<ActiveVerbInput, { command: 'deliver' }>) {
  const { config, state, actor } = context;
  requireThrottle(config, input.projectId);
  const blocker = taskFieldsDriver(config.projects[input.projectId].tasks.driver).observeDeliveryAdmission(config.projects[input.projectId], input.issue);
  if (blocker) throw new VerbRefusal(blocker);
  refusePendingPublication(state, undefined, actor);
  if (!state?.assignment?.active || !state.requests.some(r => r.publication?.pr === input.pr && r.publication.status === 'published')) throw new VerbRefusal('Delivery requires a published candidate for this issue');
}
