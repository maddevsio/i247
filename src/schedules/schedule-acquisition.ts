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
export async function observeSchedule(config: FactoryConfig, project: string, sensors: string[], roles: string[], acquired: ScheduleAcquisitions) {
  const rosterEnabled = eligibleWorkerRoles(config).length > 0;
  const reports: Report[] = [];
  let board: Board = null;
  // Read sequentially so later collectors cannot delay an earlier collector's deadline callbacks.
  for (const id of selectedSensors(config, sensors, roles, rosterEnabled)) {
    const workerBoard: Board | undefined = id === 'thread-observation' && rosterEnabled ? board : undefined;
    const key = workerBoard ? 'thread-observation:current-board' : id;
    let observation = acquired.get(key);
    if (!observation) {
      observation = await sense(config, project, id, undefined, { shared: true, workerBoard })
        .then(report => ({ report }), (error: unknown) => ({ error }));
      acquired.set(key, observation);
    }
    if ('error' in observation) throw observation.error;
    if (rosterEnabled && id === 'board') board = senseSnapshots(config, observation.report, undefined, Date.parse(observation.report.observedAt)).board;
    reports.push(observation.report);
  }
  return { version: 1, kind: 'sense', project, observedAt: new Date().toISOString(), sensors: reports.flatMap(report => report.sensors) };
}
