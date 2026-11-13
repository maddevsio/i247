import { observeDeliveryBlocker } from './task-priority.js';
import { requireThrottle } from './throttle-runtime.js';

import { agentAlias } from './agent-alias.js';
import { refusePendingPublication } from './github-body.js';
import type { PublicationObservations } from './pr-status.js';
import { readyTask } from './task-dependencies.js';
import { deliverCandidate } from './verb-publication.js';
import { VerbRefusal } from './verb-refusal.js';

import type { VerbContext } from './task-verb-context.js';
import type { ActiveVerbInput } from './task-verb-input.js';

export function markTaskReady(context: VerbContext) {
  const { state, actor, settings, input } = context;
  refusePendingPublication(state, undefined, actor);
  const result = readyTask(settings, input.issue);
  return { command: input.command, alias: `Issue #${input.issue}`, result, next: `Ready: #${input.issue}` };

}

export function deliverTask(context: VerbContext, input: Extract<ActiveVerbInput, { command: 'deliver' }>, observations: PublicationObservations) {
  const { config, labels, state, actor, settings } = context;
  requireThrottle(config, input.projectId);
  const blocker = observeDeliveryBlocker(config.projects[input.projectId], labels.map(label => label.name));
  if (blocker) throw new VerbRefusal(blocker);
  refusePendingPublication(state, undefined, actor);
  if (!state?.assignment?.active || !state.requests.some(r => r.publication?.pr === input.pr && r.publication.status === 'published')) throw new VerbRefusal('Delivery requires a published candidate for this issue');
  const delivery = deliverCandidate(settings, input.pr, observations);
  if (delivery.refreshError) process.stderr.write(`warning: delivery recorded; label refresh deferred: ${delivery.refreshError}; for each affected open PR run make pr-status-update PROJECT=${input.projectId} ROLE=${actor.role} SESSION=${actor.sessionId} PR=<affected-pr> ISSUE=<linked-issue>\n`);
  const deferred = delivery.deferred.map(item => ({ ...item, command: `make task-ready PROJECT=${input.projectId} ROLE=${actor.role} SESSION=${actor.sessionId} ISSUE=${item.issue}` }));
  return { ...delivery, deferred, next: delivery.next + deferred.map(item => `; promotion deferred: #${item.issue} (${item.reason}); retry: ${item.command}`).join('') + (delivery.discoveryError ? `; dependent promotion discovery deferred: ${delivery.discoveryError}; retry: make deliver PROJECT=${input.projectId} ROLE=${actor.role} SESSION=${actor.sessionId} ISSUE=${input.issue} PR=${input.pr}` : ''), alias: agentAlias(actor.role, input.issue, state.assignment!.workCycle) };

}

