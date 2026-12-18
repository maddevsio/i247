import type { FactoryConfig } from '../config/config.js';
import type { scheduleStatus } from '../schedules/schedule-observations.js';
import { orcaStatusDetails } from './orca/schedule-guidance.js';
import { t3StatusPlans } from './t3/schedule-guidance.js';

export const statusPlans = t3StatusPlans;

export function statusDetails(config: FactoryConfig, result: ReturnType<typeof scheduleStatus>) {
  const details = orcaStatusDetails(config, result);
  return { projected: { ...result, ...details.fields }, renderDetails: details.render };
}
