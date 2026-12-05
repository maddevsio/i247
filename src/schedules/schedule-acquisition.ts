import { sensorDiagnostic, type SensorDiagnostic } from '../sensors/sensor-diagnostics.js';
import { requirePreviewableSensors } from './schedule-preview-options.js';
import type { FactoryConfig } from '../config/config.js';
import { sense, senseSnapshots } from '../sensors/sense.js';
import { eligibleWorkerRoles } from '../sensors/thread-observation/current-roster.js';
import { observationAudience } from '../sensors/thread-observation/subjects.js';

type Report = Awaited<ReturnType<typeof sense>>;
type Board = ReturnType<typeof senseSnapshots>['board'];
type Acquisition = { report: Report } | { report?: never; error: unknown };
export type ScheduleAcquisitions = Map<string, Acquisition>;

function selectedSensors(config: FactoryConfig, sensors: string[], roles: string[], rosterEnabled: boolean) {
  const ids = [...new Set(sensors)].filter(id => {
    const audience = config.sensors?.[id]?.audience ?? [];
    if (audience.length && !roles.some(role => audience.includes(role))) return false;
    if (id !== 'thread-observation') return true;
    const standalone = observationAudience(config, audience);
    return roles.some(role => standalone.includes(role) || rosterEnabled && role === 'owner');
  });
  const thread = ids.indexOf('thread-observation'), board = ids.indexOf('board');
  if (rosterEnabled && thread >= 0 && board > thread) {
    ids.splice(board, 1);
    ids.splice(thread, 0, 'board');
  }
  return ids;
}

/** Share reads across the pass while limiting roster inputs to each declaration's own selected sensors. */
export async function observeSchedule(config: FactoryConfig, project: string, sensors: string[], roles: string[], acquired: ScheduleAcquisitions, options?: CollectionOptions) {
  const rosterEnabled = eligibleWorkerRoles(config).length > 0;
  const reports: Report[] = [];
  let board: Board = null;
  const ids = selectedSensors(config, sensors, roles, rosterEnabled);
  if (options?.readOnly) requirePreviewableSensors(config, ids);
  // Read sequentially so later collectors cannot delay an earlier collector's deadline callbacks.
  for (const id of ids) {
    const workerBoard: Board | undefined = id === 'thread-observation' && rosterEnabled ? board : undefined;
    const key = workerBoard ? 'thread-observation:current-board' : id;
    let observation = acquired.get(key);
    if (!observation) {
      observation = await sense(config, project, id, undefined, { shared: true, workerBoard, diagnostics: options?.diagnostics, readOnly: options?.readOnly })
        .then(report => ({ report }), (error: unknown) => ({ error }));
      acquired.set(key, observation);
    }
    if ('error' in observation) throw observation.error;
    if (rosterEnabled && id === 'board') board = senseSnapshots(config, observation.report, undefined, Date.parse(observation.report.observedAt)).board;
    reports.push(observation.report);
  }
  return { version: 1, kind: 'sense', project, observedAt: new Date().toISOString(), sensors: reports.flatMap(report => report.sensors) };
}

type CollectionOptions = { budgetMs?: number; diagnostics?: (entry: SensorDiagnostic & { omitted?: true }) => void; readOnly?: boolean };

export async function collectSchedule(config: FactoryConfig, project: string, sensors: string[], roles: string[], options: CollectionOptions & { budgetMs: number }) {
  const rosterEnabled = eligibleWorkerRoles(config).length > 0;
  const ids = selectedSensors(config, sensors, roles, rosterEnabled);
  if (options.readOnly) requirePreviewableSensors(config, ids);
  const controller = new AbortController();
  const retained = new Map<string, Report>();
  const diagnostics = new Map<string, SensorDiagnostic>();
  const started = performance.now();
  const pending = new Map<string, Promise<Report | undefined>>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<void>(resolve => {
    timer = setTimeout(() => { controller.abort(); resolve(); }, options.budgetMs);
  });
  const read = async (id: string) => {
    const boardReport = rosterEnabled && id === 'thread-observation' ? await pending.get('board') : undefined;
    if (controller.signal.aborted) return;
    const workerBoard = boardReport ? senseSnapshots(config, boardReport, undefined, Date.parse(boardReport.observedAt)).board : null;
    const report = await sense(config, project, id, undefined, { shared: true, workerBoard, signal: controller.signal, readOnly: options.readOnly,
      diagnostics: entry => { if (!controller.signal.aborted) diagnostics.set(id, entry); } });
    if (!controller.signal.aborted) retained.set(id, report);
    return report;
  };
  try {
    for (const id of ids) pending.set(id, read(id));
    await Promise.race([Promise.all(pending.values()), deadline]);
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
  const omittedSensors = ids.filter(id => {
    const report = retained.get(id);
    return !report || report.sensors.some(sensor => sensor.status === 'pending/slow');
  });
  for (const id of ids) {
    const entry = diagnostics.get(id);
    if (entry) options.diagnostics?.(entry.outcome === 'timeout' ? { ...entry, omitted: true } : entry);
    else if (!retained.has(id)) options.diagnostics?.({ ...sensorDiagnostic({
      id, status: 'pending/slow', data: null, actNow: null, reason: 'Digest collection deadline elapsed',
    }, performance.now() - started), omitted: true });
  }
  return { version: 1, kind: 'sense', project, omittedSensors, observedAt: new Date().toISOString(),
    sensors: ids.flatMap(id => retained.get(id)?.sensors.filter(sensor => sensor.status !== 'pending/slow') ?? []) };
}
