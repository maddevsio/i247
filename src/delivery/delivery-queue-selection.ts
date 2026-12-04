import { issueProtocolState } from '../publication/github-issue-records.js';
import { invocationConfigFlag } from '../config/config-source.js';
import { configuredDecision, decisionsFor } from '../publication/decisions.js';
import { pendingPublications, publicationOwner } from '../publication/github-body.js';
import { readinessForIssue, type ReadinessConfig } from '../pr/pr-observation.js';
import { rankedPriorities } from '../config/task-priority.js';
import { VerbRefusal } from '../model/verb-refusal.js';

import type { QueueContext } from './delivery-queue-context.js';

type Entry = { issue: number; pr: number | null; status: 'delivered' | 'skipped'; next: string };

function approval(config: ReadinessConfig, state: NonNullable<ReturnType<typeof issueProtocolState>>) {
  const policies = decisionsFor(config);
  const rows = config.outcomes.filter(row => row.requiredForDelivery && ['review', 'decision'].includes(row.source));
  // Admission remembers completed approvals from earlier heads. Live readiness,
  // including proven base-merge carry-over, still decides whether delivery is safe.
  const approvals = [...new Set(state.decisions.map(decision => decision.sha))].map(revision => {
    const decisions = rows.map(row => {
      const purpose = Object.keys(policies).find(key => policies[key].criterion === row.id) ?? (row.source === 'review' ? 'review' : 'acceptance');
      return configuredDecision(config, state, purpose, row.id, revision);
    });
    return decisions.length && decisions.every(decision => decision?.verdict === 'passed') ? decisions.map(decision => decision!.at).sort().at(-1)! : null;
  });
  return approvals.filter(at => at !== null).sort()[0] ?? null;
}

export function queueCandidates(context: QueueContext) {
  const { issues, projectId, settings, project, native } = context;
  const entries: Entry[] = [];
  const candidates: { issue: number; pr: number; priority: number; at: string; sha: string }[] = [];
  for (const issue of issues.filter(isOpenIssue)) {
    const state = issueProtocolState(settings, issue);
    if (!state?.assignment?.active) continue;
    const pending = pendingPublications(state);
    if (pending.length) {
      entries.push({ issue: issue.number, pr: pending[0].publication!.pr, status: 'skipped', next: pending.map(receipt => {
        const owner = publicationOwner(state, receipt.id);
        return `${owner.owner}: i247 ${receipt.tool === 'github.decision' ? 'task-decision' : 'task-update'}${invocationConfigFlag(context.config)} --role ${owner.role} --session ${owner.sessionId} --input-file retry.json; retry.json=${JSON.stringify({ projectId, issue: issue.number, requestId: receipt.id, action: 'retry' })}`;
      }).join('; ') });
      continue;
    }
    if (!state.progress) continue;
    const contract = readinessForIssue(settings, issue.number);
    const at = approval(contract, state);
    const pr = state.requests.findLast(receipt => receipt.publication?.sha === state.progress!.sha && receipt.publication.status === 'published')?.publication?.pr;
    if (!at || !pr) continue;
    const priorities = rankedPriorities(project.priorities);
    const metadata = native.get(issue.number);
    if (!metadata) throw new VerbRefusal('Delivery queue native issue inventory incomplete; re-observe before retry');
    const rank = metadata.policy ? priorities.findIndex(value => value.name === metadata.policy!.name) : -1;
    candidates.push({ issue: issue.number, pr, at, priority: rank < 0 ? priorities.length : rank, sha: state.progress.sha });
  }
  if (context.explicitScope) reportUnapprovedIssues(issues, entries, candidates);
  candidates.sort((a, b) => a.priority - b.priority || a.at.localeCompare(b.at) || a.issue - b.issue);
  return { entries, candidates };
}
export type QueueCandidate = ReturnType<typeof queueCandidates>['candidates'][number];


function isOpenIssue(issue: QueueContext['issues'][number]) {
  return issue.pull_request === undefined && issue.state === 'open';
}

function reportUnapprovedIssues(issues: QueueContext['issues'], entries: Entry[], candidates: QueueCandidate[]) {
  const reported = new Set([...entries, ...candidates].map(entry => entry.issue));
  for (const issue of issues.filter(issue => !reported.has(issue.number))) {
    entries.push({ issue: issue.number, pr: null, status: 'skipped', next: 'No approved open candidate for this selected issue; inspect task-status before the next delivery' });
  }
}
