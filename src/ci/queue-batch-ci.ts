import { progressQuiet } from '../cli/command-progress.js';
import { VerbRefusal } from '../cli/verb-refusal.js';
import { ciSnapshot } from './ci.js';
import { dispatchCi } from './queue-ci.js';
import { waitForCi } from './ci-wait.js';

/** The ordinary CI owner verifies the immutable composition and retains dispatch uncertainty. */
export async function queueBatchCi(config: Parameters<typeof dispatchCi>[0], projectId: string, candidate: { merge: string; members: { pr: number }[] }, ref: string) {
  const settings = config.projects[projectId].deliveryQueue;
  const request = { project: projectId, sha: candidate.merge, mode: 'head' };
  const observed = ciSnapshot(config, request);
  const initial = observed.status === 'no-run'
    ? dispatchCi(config, projectId, candidate.members[0].pr, candidate.merge, ref, observed, 'candidate', true) : observed;
  const ci = await waitForCi(config, request, message => { if (!progressQuiet()) process.stderr.write(message); }, { discover: true, initial,
    intervalMs: settings.ciPollIntervalMs, timeoutMs: settings.ciWaitTimeoutMs });
  if (!['success', 'failure'].includes(ci.status)) throw new VerbRefusal(`Batch CI ${ci.status}: ${ci.reason}; inspect the retained candidate before explicitly retrying`);
  return ci;
}
