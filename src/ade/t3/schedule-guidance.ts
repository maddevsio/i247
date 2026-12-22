import type { scheduleStatus } from '../../schedules/schedule-observations.js';

export function t3StatusPlans(result: ReturnType<typeof scheduleStatus>) {
  const plans = result.schedules.filter(row => (row.effectiveBackend ?? row.desired.backend) === 't3').map(row =>
    `${row.id}: owner ${row.desired.owner}; audience ${row.desired.audience.join(', ')}; expected ${row.expected}\nmodel input: ${row.procedure.modelInput}\n${row.procedure.steps.join('\n')}`);
  const context = plans.length ? [`installation: ${result.installationId ?? 'unknown'}; desired revision: ${result.desiredRevision ?? 'unknown'}`] : [];
  return { plans, context };
}
