import { invocationConfigFlag } from '../config/config-source.js';
import { alias as roleAlias } from '../bootstrap/message-alias.js';
import { taskFieldsDriver } from '../task-fields/task-fields-driver.js';
import { requireThrottle } from '../throttle/throttle-runtime.js';

import { refusePendingPublication } from '../publication/github-body.js';
import type { PublicationObservations } from '../pr/pr-status.js';
import { readyTask } from './task-dependencies.js';
import { deliverCandidate } from '../cli/verb-publication.js';
import { assertManagementRunning } from '../runtime/management-state.js';
import { VerbRefusal } from '../model/verb-refusal.js';

import type { VerbContext } from './task-verb-context.js';
import type { ActiveVerbInput } from './task-verb-input.js';

export function markTaskReady(context: VerbContext) {
  const { state, actor, settings, input } = context;
  refusePendingPublication(state, undefined, actor);
  const result = readyTask(settings, input.issue);
  return { command: input.command, alias: `Issue #${input.issue}`, result, next: `Ready: #${input.issue}` };

}

export function deliverTask(context: VerbContext, input: Extract<ActiveVerbInput, { command: 'deliver' }>, observations: PublicationObservations, reuseLabelsAdmission = false) {
  const { actor, settings } = context;
  requireTaskDelivery(context, input, reuseLabelsAdmission);
  const delivery = deliverCandidate({ ...settings, beforeMerge: context.config.t3?.management ? () => {
    if (!settings.invocationConfigPath) throw new VerbRefusal('Workflow delivery requires a selected installation configuration.');
    assertManagementRunning(context.config, settings.invocationConfigPath);
  } : undefined }, input.pr, observations);
  const selector = invocationConfigFlag(context.config);
  if (delivery.refreshError) {
    const recovery = delivery.refreshError.target === 'issue'
      ? `i247 deliver${selector} --role ${actor.role} --session ${actor.sessionId} --issue ${input.issue} --pr ${input.pr}`
      : `for each affected open PR run i247 pr-status-update${selector} --role ${actor.role} --session ${actor.sessionId} --pr <affected-pr> --issue <linked-issue>`;
    process.stderr.write(`warning: delivery recorded; ${delivery.refreshError.target} label refresh deferred: ${delivery.refreshError.message}; retry: ${recovery}\n`);
  }
  const deferred = delivery.deferred.map(item => ({ ...item, command: `i247 task-ready${selector} --role ${actor.role} --session ${actor.sessionId} --issue ${item.issue}` }));
  return { ...delivery, deferred, next: delivery.next + deferred.map(item => `; promotion deferred: #${item.issue} (${item.reason}); retry: ${item.command}`).join('') + (delivery.discoveryError ? `; dependent promotion discovery deferred: ${delivery.discoveryError}; retry: i247 deliver${selector} --role ${actor.role} --session ${actor.sessionId} --issue ${input.issue} --pr ${input.pr}` : ''), alias: roleAlias(context.config, actor.role) };


}


/** Shared admission precedes delivery CI and merge effects. */
export function requireTaskDelivery(context: VerbContext, input: Extract<ActiveVerbInput, { command: 'deliver' }>, skipTaskFields = false) {
  const { config, state, actor } = context;
  requireThrottle(config, input.projectId);
  if (!skipTaskFields) requireDeliveryTaskFields(config, input.issue);
  refusePendingPublication(state, undefined, actor);
  if (!state?.assignment?.active || !state.requests.some(r => r.publication?.pr === input.pr && r.publication.status === 'published')) throw new VerbRefusal('Delivery requires a published candidate for this issue');
}

export function requireDeliveryTaskFields(config: VerbContext['config'], issue: number) {
  const blocker = taskFieldsDriver(config).observeDeliveryAdmission(config, issue);
  if (blocker) throw new VerbRefusal(blocker);
}
