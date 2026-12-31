import { requireCooperativePr } from '../pr/cooperative-pr.js';
import { queueStatePath, requireIgnoredStateDirectory } from '../config/local-ignore.js';
import { abbreviateCommitSha } from '../model/git-identity.js';
import { retryDisplacedRuns } from './priority-retry.js';
import { mkdirSync, writeFileSync } from 'node:fs';
import * as ci from './ci.js';
import { batchPrs, candidateTitle } from './ci-identity.js';
import { admitThrottleCi } from '../throttle/ci.js';
import * as writers from '../publication/issue-writer.js';
import type { QueueContext } from '../delivery/queue-context.js';
import { join } from 'node:path';
import { waitForCi } from './wait.js';
import { admitCiDispatch, cancelPriorityRuns } from './priority.js';
import * as native from '../github/process.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import type { BatchCandidate } from '../delivery/batch-candidate.js';

/** Native exact-commit CI tests the complete merge chain on an immutable candidate branch. */
export async function batchCi(context: QueueContext, batch: BatchCandidate, whileQueued?: (snapshot: ReturnType<typeof ci.ciSnapshot>) => Promise<void>, onRun?: (run: NonNullable<ReturnType<typeof ci.ciSnapshot>['run']>) => void) {
  const { config, projectId, project } = context;
  const request = { project: projectId, sha: batch.merge, mode: 'head' };
  const initial = ci.ciSnapshot(config, request);
  if (initial.status === 'no-run') {
    if (!initial.workflow || !initial.repository) throw new VerbRefusal('Batch CI workflow is unavailable');
    const fields = { expected_sha: batch.merge, ...candidateTitle(batch.merge, batch.ref), ...batchPrs([...new Set(batch.members.map(member => member.pr))]),
      base_short_sha: abbreviateCommitSha(batch.base), runner_lane: 'candidate' };
    for (const member of batch.members) {
      requireCooperativePr(config, member.pr, member.issue);
      admitCiDispatch(config, projectId, member.pr, 'candidate');
      admitThrottleCi(config, projectId, member.pr, member.head, initial);
    }
    writers.withIssueWriter(initial.repository, batch.members[0].pr, () => {
      for (const member of batch.members) requireCooperativePr(config, member.pr, member.issue);
      const directory = queueStatePath(project.root, project.delivery.queue);
      requireIgnoredStateDirectory(project.root, directory);
      mkdirSync(directory, { recursive: true });
      try { writeFileSync(join(directory, `${batch.merge}.batch-dispatch`), JSON.stringify(batch), { flag: 'wx', mode: 0o600, flush: true }); }
      catch (error) { if ((error as NodeJS.ErrnoException).code === 'EEXIST') return; throw error; }
      if (admitCiDispatch(config, projectId, batch.members[0].pr, 'candidate')) cancelPriorityRuns(config, batch.members[0].pr, batch.merge, 'candidate');
      native.githubExec('gh', ['workflow', 'run', initial.workflow!, '--repo', initial.repository!, '--ref', batch.ref,
        ...Object.entries(fields).flatMap(([key, value]) => ['--field', `${key}=${value}`])],
      { encoding: 'utf8', timeout: project.delivery.queue.gitTimeoutMs, stdio: ['ignore', 'pipe', 'pipe'] });
    });
  }
  return waitForCi(config, request, message => process.stderr.write(message), { initial, discover: true, whileQueued, onStarted: () => retryDisplacedRuns(config, batch.merge),
    onRun: initial.status === 'no-run' ? onRun : undefined,
    intervalMs: project.delivery.queue.ciPollIntervalMs, timeoutMs: project.delivery.queue.ciWaitTimeoutMs });
}
