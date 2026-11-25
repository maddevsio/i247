import type { PrObservation } from './pr-observation.js';

export function publicationFacts(facts: PrObservation) {
  const metadata = facts.metadata;
  const report = metadata?.assignment?.active && metadata.progress?.sha === facts.pull.head.sha ? metadata.progress : null;
  const superseded = metadata?.requests.filter(r => r.publication?.pr === facts.pull.number && (r.publication.status === 'superseded' || r.publication.status === 'pending' && (r.publication.sha !== facts.pull.head.sha || facts.pull.state === 'closed' || facts.pull.merged))) ?? [];
  const pending = metadata?.requests.find(r => r.publication?.pr === facts.pull.number && r.publication.sha === facts.pull.head.sha && r.publication.workCycle === metadata?.assignment?.workCycle && r.publication.status === 'pending' && facts.pull.state === 'open' && !facts.pull.merged);
  return { report, superseded, pending };
}

export function pullDisposition(pull: PrObservation['pull']) {
  if (pull.merged) return `Merged PR scope at ${pull.merge_commit_sha ?? 'unknown merge SHA'}; merge does not grant issue acceptance`;
  if (pull.state === 'closed') return 'Closed without merge';
  return pull.draft ? 'Draft — slice rework/verification pending' : 'Open — PR scope';
}

export function publicationSummary(pending: ReturnType<typeof publicationFacts>['pending'], superseded: ReturnType<typeof publicationFacts>['superseded'], blocked: boolean) {
  const active: string[] = [];
  if (blocked) active.push('⏳ blocked — unsupported PR headings');
  if (pending) active.push(blocked ? `retained operation ${pending.id}` : `⏳ pending — operation ${pending.id}; retry the same command/request`);
  if (superseded.length) active.push(`superseded — ${superseded.map(r => r.id).join(', ')}; never retry`);
  return active.join('; ') || 'No pending publication observed';
}

