import { invocationConfigFlag, selectedConfigSource } from '../config/config-source.js';
import { ciNext, ciSnapshot } from '../ci/ci.js';
import { decisionsFor } from '../publication/decisions.js';
import { observePr, type ReadinessConfig } from '../pr/pr-observation.js';
import { prStatus } from '../pr/pr-status.js';
import { VerbRefusal } from '../model/verb-refusal.js';

import type { QueueContext } from './delivery-queue-context.js';
import type { QueueCandidate } from './delivery-queue-selection.js';

export function requireQueueEvidence(context: Pick<QueueContext, 'config'>, item: Pick<QueueCandidate, 'issue' | 'pr'>, contract: ReadinessConfig, facts: ReturnType<typeof observePr>) {
  const selector = invocationConfigFlag(context.config);

  const current = prStatus(contract, facts);
  const blocked = current.rows.filter(row => row.requiredForDelivery && row.verdict !== 'passed' && !contract.outcomes.some(outcome => outcome.id === row.id && outcome.source === 'ci'));
  if (blocked.length) throw new VerbRefusal(blocked.map(row => {
    const owners = facts.metadata?.decisionAssignments.filter(assignment => assignment.active && assignment.scope.includes(row.id)) ?? [];
    return owners.length ? owners.map(owner => `${owner.owner}: re-check ${facts.pull.head.sha}; i247 decide${selector} --role ${owner.role} --session ${owner.sessionId} --issue ${item.issue} --pr ${item.pr} --verdict ${Object.values(decisionsFor(contract)).find(policy => policy.roles.includes(owner.role))!.verdicts.positive} --notes decision.txt; ${row.next}`).join('; ') : `${row.owner}: ${row.id}: ${row.next}`;
  }).join('; '));
}

export function requireQueueCi(context: Pick<QueueContext, 'config'>, item: Pick<QueueCandidate, 'issue' | 'pr'>, ci: ReturnType<typeof ciSnapshot>, facts: ReturnType<typeof observePr>, status: ReturnType<typeof prStatus>) {
  const selector = invocationConfigFlag(context.config);
  if (ci.status !== 'success') {
    const next = ciNext(ci, facts.pull.head.ref ?? '', String(item.pr), selectedConfigSource(context.config, 'invocation'));
    throw new VerbRefusal(`${status.owner}: ${next.command ?? next.next}; i247 ci-status${selector} --sha ${facts.pull.head.sha} --pr ${item.pr} --ref ${facts.pull.head.ref ?? ""} --wait`);
  }
}

