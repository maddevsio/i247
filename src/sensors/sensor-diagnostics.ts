import type { GithubAccountingSnapshot } from '../github/github-accounting.js';

type SensorOutcome = { id: string; status: string; data: unknown; reason?: string; actNow: boolean | null };

function observationOutcome(status: string, detail?: string) {
  if (status === 'pending/slow') return 'timeout';
  if (status !== 'observed') return 'unknown';
  if (detail === 'partial' || detail === 'unknown') return detail;
  return 'ok';
}

function githubCost(cost?: GithubAccountingSnapshot) {
  return { rest: cost?.core.calls ?? 'unknown', graphql: cost?.graphql.calls ?? 'unknown',
    writes: cost?.writes ?? 'unknown', points: cost?.graphql.points ?? 'unknown' };
}

export function sensorDiagnostic(observation: SensorOutcome, elapsedMs: number, cost?: GithubAccountingSnapshot) {
  const { id, status, data, reason, actNow } = observation;
  const details = data as { status?: string; reason?: string; runsPerDelivery?: number | null; deliveredPrs?: number } | null;
  const incompleteWaste = id === 'delivery-waste' && details?.runsPerDelivery === null && details.deliveredPrs === undefined;
  const outcome = observationOutcome(status, incompleteWaste ? 'unknown' : details?.status);
  const incomplete = outcome === 'partial' || outcome === 'unknown';
  return { id, outcome, elapsedMs: Math.round(elapsedMs), actNow: outcome === 'unknown' && actNow !== true ? null : actNow,
    reason: reason ?? (incomplete ? details?.reason ?? 'Incomplete observation' : null), github: githubCost(cost) };
}

export type SensorDiagnostic = ReturnType<typeof sensorDiagnostic>;

export function measureSensor(report?: (entry: SensorDiagnostic) => void, external = false) {
  const started = report ? performance.now() : 0;
  let cost: GithubAccountingSnapshot | undefined;
  return {
    cost: report && !external ? (value: GithubAccountingSnapshot) => { cost = value; } : undefined,
    finish<T extends SensorOutcome>(sensor: T): T {
      report?.(sensorDiagnostic(sensor, performance.now() - started, cost));
      return sensor;
    },
  };
}

function actionLabel(value: boolean | null) {
  if (value === null) return 'unknown';
  return value ? 'yes' : 'no';
}

export function renderSensorDiagnostics(diagnostics: (SensorDiagnostic & { omitted?: true })[]) {
  return diagnostics.map(({ id, outcome, elapsedMs, github, reason, actNow, omitted }) =>
    `${id}: ${outcome} · ${elapsedMs}ms · REST ${github.rest} · GraphQL ${github.graphql} · writes ${github.writes} · points ${github.points} · act-now=${actionLabel(actNow)}${reason ? ` · ${reason}` : ''}${omitted ? ' · omitted from digest' : ''}\n`).join('');
}
