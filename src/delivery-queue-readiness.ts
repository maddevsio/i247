import { ciNext, ciSnapshot } from './ci.js';
import { decisionsFor } from './decisions.js';
import { observePr, type ReadinessConfig } from './pr-observation.js';
import { prStatus } from './pr-status.js';
import { VerbRefusal } from './verb-refusal.js';

import type { QueueContext } from './delivery-queue-context.js';
import type { QueueCandidate } from './delivery-queue-selection.js';

export function requireQueueEvidence(context: QueueContext, item: QueueCandidate, contract: ReadinessConfig, facts: ReturnType<typeof observePr>) {
  const { projectId } = context;

  const current = prStatus(contract, facts);
  const blocked = current.rows.filter(row => row.requiredForDelivery && row.verdict !== 'passed' && !contract.outcomes.some(outcome => outcome.id === row.id && outcome.source === 'ci'));
  if (blocked.length) throw new VerbRefusal(blocked.map(row => {
    const owners = facts.metadata?.decisionAssignments.filter(assignment => assignment.active && assignment.scope.includes(row.id)) ?? [];
    return owners.length ? owners.map(owner => `${owner.owner}: re-check ${facts.pull.head.sha}; make decide PROJECT=${projectId} ROLE=${owner.role} SESSION=${owner.sessionId} ISSUE=${item.issue} PR=${item.pr} VERDICT=${Object.values(decisionsFor(contract)).find(policy => policy.roles.includes(owner.role))!.verdicts.positive} NOTES=decision.txt; ${row.next}`).join('; ') : `${row.owner}: ${row.id}: ${row.next}`;
  }).join('; '));
}

export function requireQueueCi(context: QueueContext, item: QueueCandidate, ci: ReturnType<typeof ciSnapshot>, facts: ReturnType<typeof observePr>, status: ReturnType<typeof prStatus>) {
  const { projectId } = context;
  if (ci.status !== 'success') {
    const next = ciNext(ci, facts.pull.head.ref ?? '', String(item.pr));
    throw new VerbRefusal(`${status.owner}: ${next.command ?? next.next}; make -s ci-status PROJECT=${projectId} SHA=${facts.pull.head.sha} PR=${item.pr} REF=${facts.pull.head.ref ?? ""} WAIT=1`);
  }
}

