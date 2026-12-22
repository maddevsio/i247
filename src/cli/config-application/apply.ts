import { knownConfigPath } from '../../config/reference.js';
import type { FactoryConfig } from '../../config/config.js';
import * as application from '../../config/application.js';
import * as applicationState from '../../config/application-store.js';
import * as notifications from '../../notifications/config-change.js';
import { claimOrcaNotice, observeOrcaNotice } from '../../notifications/orca-config-change.js';
import { adoptionReport } from '../../config/state/config-adoption.js';
import type { CliContext } from '../input.js';
import { scheduleStatus } from '../../schedules/schedule-observations.js';
import { renderScheduleHealth } from '../../schedules/schedule-health.js';
import { renderSessionTransitions } from '../config-adoption-text.js';

/** Validation and trusted operational-writer authority are checked by the dispatcher. */
export function applyConfig({ values, output }: CliContext, config: FactoryConfig) {
  const id = values.project!;
  if (values.key && !values.key.startsWith('delivery.')) {
    const result = { ...changeAdoption(values.key, config), schedules: scheduleStatus(config) };
    output(result, () => renderChangeAdoption(result));
    return;
  }
  const store = applicationState.applicationStore(config);
  const state = store.update((previous, save) => {
    const state = application.reconcileApplication(config, previous);
    save(state);
    notifications.announceConfiguration(config, id, state, save);
    claimOrcaNotice(id, state, save);
    return state;
  });
  const observed = observeOrcaNotice(store, state);
  const result = { ...application.applicationReport(id, observed), adoption: adoptionReport(config), schedules: scheduleStatus(config) };
  output(result, () => application.renderApplication(result) + renderScheduleHealth(result.schedules) + '\n');
}

function renderChangeAdoption(row: ReturnType<typeof changeAdoption> & { schedules: ReturnType<typeof scheduleStatus> }) {
  const outcome = [
    `Config apply: ${row.key} · ${row.applicationStatus}`,
    row.reason,
    row.restartRequired ? 'Schedule loop restart required.' : undefined,
    row.sessionReplacementRequired ? 'Session replacement requires owner verification.' : undefined,
    row.migrationRequired ? 'Installation migration required.' : undefined,
    ...renderSessionTransitions(row.affectedSessions ?? []),
    row.next,
    renderScheduleHealth(row.schedules),
  ];
  return outcome.filter(Boolean).join('\n') + '\n';
}

/** Adoption describes consumer boundaries, without creating or restarting a consumer. */
function changeAdoption(key: string, config: FactoryConfig) {
  if (!knownConfigPath(key)) return { key, applicationStatus: 'unknown', reason: 'Unknown configuration field; no consumer acceptance inferred' };
  const area = key.split('.')[0];
  const adoption = adoptionReport(config);
  if (area === 'scheduling') return { key, component: 'schedule loop', oldEffective: null, baselineStatus: 'unknown', newDesired: '[redacted]',
    applicationStatus: 'pending', restartRequired: true, adoption,
    reason: 'A running loop captures desired configuration at startup; its current process state is unobserved',
    next: 'Existing process owner: stop at a safe pass boundary and relaunch with the same selected --config. Preserve the active pass snapshot; no restart performed.' };
  if (['roles', 'profiles', 'topology'].includes(area)) return { key, adoption, affectedSessions: adoption.sessionTransitions,
    applicationStatus: adoption.sessionTransitions.some(row => row.action === 'reconcile-placement') ? 'pending' : 'unknown', restartRequired: false, sessionReplacementRequired: true,
    next: 'Have the existing session owner verify the desired profile/topology at a safe boundary. Announcement or routing registration does not prove session consumption; no session replaced.' };
  if (['id', 'root', 'operational'].includes(area) || ['state', 'state.directory'].includes(key)) return { key, adoption, applicationStatus: 'pending', migrationRequired: true,
    next: 'Preview an explicit stopped installation migration; active identity/storage cannot be changed by config apply.' };
  return { key, adoption, applicationStatus: 'ready-for-next-invocation', restartRequired: false,
    next: 'New CLI invocations load validated desired configuration. Active work keeps its captured snapshot; other consumers remain unknown until observed.' };
}
