import { ciOccupancy } from '../ci/ci-occupancy.js';
import { ciSnapshot } from '../ci/ci.js';
import type { FactoryConfig } from '../config/config.js';
import { readThrottleLedger, saveThrottleLedger } from './throttle-ledger.js';
import { requireThrottle, throttleKey } from './throttle-runtime.js';
import { withThrottleStore } from './throttle-store.js';
import { VerbRefusal } from '../cli/verb-refusal.js';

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
    const active = ciOccupancy(config, projectId).active;
    if (active.length || ledger.ci.some(slot => slot !== own)) throw new VerbRefusal('throttled: narrow; CI lane occupied or dispatch outcome uncertain');
    if (!own) ledger.ci.push({ pr, sha, run: initial.run?.id ?? null });
    saveThrottleLedger(ledgerPath, ledger);
  });
}
