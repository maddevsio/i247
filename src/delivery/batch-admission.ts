import * as ci from '../ci/ci.js';
import * as queue from './queue-selection.js';
import * as batches from './batch-candidate.js';
import { queueContext, type QueueContext } from './queue-context.js';
import { githubExec } from '../github/process.js';

export class ExpandedBatch extends Error {
  constructor(readonly batch: batches.BatchCandidate) { super('Queued batch expanded'); }
}

export async function expandQueuedBatch(context: QueueContext, batch: batches.BatchCandidate, items: queue.QueueCandidate[], entries: { pr: number | null }[], max: number, snapshot: ReturnType<typeof ci.ciSnapshot>, skipped: (item: queue.QueueCandidate, error: unknown) => void) {
  if (context.project.policy.labelPrefix) return;
  const size = Math.min(max, context.limit - entries.length);
  if (batch.members.length >= size) return;
  const fresh = queueContext(context.config, context.projectId, context.actor);
  const excluded = new Set([...items, ...entries].map(item => item.pr));
  const added = queue.queueCandidates(fresh).candidates.filter(item => !excluded.has(item.pr)).slice(0, size - batch.members.length);
  if (!added.length) return;
  const expanded = batches.prepareBatch(fresh, [...batch.members, ...added], skipped);
  if (!expanded || expanded.members.length <= batch.members.length) return;
  const current = ci.ciSnapshot(context.config, { project: context.projectId, sha: batch.merge, mode: 'head', run: String(snapshot.run!.id) });
  if (current.run?.status !== 'queued') return;
  githubExec('gh', ['api', `repos/${snapshot.repository}/actions/runs/${snapshot.run!.id}/cancel`, '--method', 'POST'], { encoding: 'utf8', timeout: context.project.delivery.queue.gitTimeoutMs });
  context.issues = fresh.issues; context.native = fresh.native;
  throw new ExpandedBatch(expanded);
}
