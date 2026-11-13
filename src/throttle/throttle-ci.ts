import { z } from 'zod';
import { ciSnapshot } from '../ci/ci.js';
import type { FactoryConfig } from '../config/config.js';
import { github } from '../pr/pr-observation.js';
import { readThrottleLedger, saveThrottleLedger } from './throttle-ledger.js';
import { requireThrottle, throttleKey } from './throttle-runtime.js';
import { withThrottleStore } from './throttle-store.js';
import { VerbRefusal } from '../cli/verb-refusal.js';

const runs = z.object({ total_count: z.number(), workflow_runs: z.array(z.object({ id: z.number(), head_sha: z.string(), status: z.string() })) });

/** Shared direct/queue admission retains uncertain requests before any external dispatch. */
export function admitThrottleCi(config: FactoryConfig, projectId: string, pr: number, sha: string, initial: ReturnType<typeof ciSnapshot>): void {
  const status = requireThrottle(config, projectId);
  if (status?.mode !== 'narrow') return;
  withThrottleStore(throttleKey(config, projectId), path => {
    const ledgerPath = path + '.slots';
    const ledger = readThrottleLedger(ledgerPath);
    ledger.ci = ledger.ci.filter(slot => {
      const observed = slot.pr === pr && slot.sha === sha ? initial : ciSnapshot(config, { project: projectId, sha: slot.sha, pr: String(slot.pr) });
      return !(['success', 'failure', 'cancelled'].includes(observed.status) && observed.run && observed.run.id !== slot.run);
    });
    const own = ledger.ci.find(slot => slot.pr === pr && slot.sha === sha);
    const active = activeRuns(config, projectId);
    if (active.length || ledger.ci.some(slot => slot !== own)) throw new VerbRefusal('throttled: narrow; CI lane occupied or dispatch outcome uncertain');
    if (!own) ledger.ci.push({ pr, sha, run: initial.run?.id ?? null });
    saveThrottleLedger(ledgerPath, ledger);
  });
}

function activeRuns(config: FactoryConfig, projectId: string) {
  const source = config.projects[projectId].githubReadiness!.ciSource!;
  const active: z.infer<typeof runs>['workflow_runs'] = [];
  for (const status of ['queued', 'in_progress', 'waiting', 'requested', 'pending']) {
    const observed = runs.parse(github(`repos/${source.repository}/actions/workflows/${source.workflow}/runs?status=${status}&per_page=100`));
    if (observed.total_count !== observed.workflow_runs.length) throw new VerbRefusal('Throttle CI occupancy incomplete; defer new dispatch');
    active.push(...observed.workflow_runs);
  }
  return active;
}
