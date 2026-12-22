import { requireOrcaScheduleDrained } from '../ade/orca/schedule-host.js';
import { requireT3ScheduleDrained } from '../ade/t3/observe.js';
import type { FactoryConfig } from '../config/config.js';
import type { ScheduleDeclaration } from '../config/schedule-config.js';
import type { CoreState } from '../config/state/schema.js';
import { VerbRefusal } from '../model/verb-refusal.js';

export async function requireRetiredOwners(config: FactoryConfig, state: CoreState | undefined, id: string, backend: ScheduleDeclaration['backend']) {
  const prior = Object.values(state?.schedules ?? {}).filter(receipt => receipt.scheduleId === id && receipt.backend !== backend);
  if (prior.some(receipt => receipt.enabled !== false || receipt.availability !== 'observed')) {
    throw new VerbRefusal(`Schedule ${id}: verify retirement of the prior backend before enabling its replacement`);
  }
  for (const receipt of prior.filter(receipt => receipt.backend === 't3')) {
    await requireT3ScheduleDrained(receipt.schedulerId, [...new Set(Object.values(receipt.recipients))], config.t3?.environmentId);
  }
  for (const receipt of prior.filter(receipt => receipt.backend === 'orca')) {
    requireOrcaScheduleDrained(id, receipt.schedulerId);
  }
}
