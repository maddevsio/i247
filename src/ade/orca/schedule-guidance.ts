import type { FactoryConfig } from '../../config/config.js';
import type { scheduleStatus } from '../../schedules/schedule-observations.js';
import { observedOrcaDigests } from './digest-delivery.js';
import { inspectOrcaSchedule, renderOrcaTimer } from './schedule.js';

export function orcaStatusDetails(config: FactoryConfig, result: ReturnType<typeof scheduleStatus>) {
  const orca = result.schedules.filter(row => row.desired.backend === 'orca').map(row => inspectOrcaSchedule(config, row.id));
  const orcaDigests = result.schedules.some(row => row.desired.backend === 'i247' &&
    row.recipients.some(target => 'backend' in target && target.backend === 'orca')) ? observedOrcaDigests(config.root) : [];
  return {
    fields: { ...(orca.length && { orca }), ...(orcaDigests.length && { orcaDigests }) },
    render: () => orca.map(renderOrcaTimer).join('') +
      orcaDigests.map(row => `${row.schedule}: ${row.role} · Orca ${row.sessionId} · firing ${row.at} · request ${row.requestId ?? 'unknown'} · role turn: ${row.turn}
`).join(''),
  };
}
