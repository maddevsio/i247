import { ciThrottleNarrow } from './throttle-roles.js';
import { ciOccupancy } from '../ci/ci-occupancy.js';
import { ciSnapshot } from '../ci/ci.js';
import type { FactoryConfig } from '../config/config.js';
import { readThrottleLedger, saveThrottleLedger } from './throttle-ledger.js';
import { requireThrottle, throttleKey } from './throttle-runtime.js';
import { withThrottleStore } from './throttle-store.js';

/** Shared direct/queue admission retains uncertain requests before any external dispatch. */
export function admitThrottleCi(config: FactoryConfig, projectId: string, pr: number, sha: string, initial: ReturnType<typeof ciSnapshot>): void {
  const status = requireThrottle(config, projectId);
  if (!ciThrottleNarrow(status)) return;
  withThrottleStore(throttleKey(config, projectId), path => {
    const ledgerPath = path + '.slots';
    const ledger = readThrottleLedger(ledgerPath);
    ledger.ci = ledger.ci.filter(slot => {
      const observed = slot.pr === pr && slot.sha === sha ? initial : ciSnapshot(config, { project: projectId, sha: slot.sha, pr: String(slot.pr) });
      const terminal = ['success', 'failure', 'cancelled'].includes(observed.status);
      return !terminal || !observed.run || observed.run.id === slot.run;
    });
    const own = ledger.ci.find(slot => slot.pr === pr && slot.sha === sha);
    const active = ciOccupancy(config).active;
    if (active.length || ledger.ci.some(slot => slot !== own)) process.stderr.write('notice: CI lane occupied or dispatch outcome uncertain; proceeding with dispatch\n');
    if (!own) ledger.ci.push({ pr, sha, run: initial.run?.id ?? null });
    saveThrottleLedger(ledgerPath, ledger);
  });
}
