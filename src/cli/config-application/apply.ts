import type { FactoryConfig } from '../../config/config.js';
import * as application from '../../config/config-application.js';
import * as applicationState from '../../config/config-application-store.js';
import * as notifications from '../../notifications/config-change.js';
import * as refusals from '../../model/verb-refusal.js';
import type { CliContext } from '../cli-input.js';

/** The config dispatcher validates configuration and trusted operational-writer authority first. */
export function applyConfig({ values, output }: CliContext, config: FactoryConfig) {
  const id = values.project!;
  const project = config.projects[id];
  if (values.key && values.key !== 'delivery.strategy') {
    const result = restartDiagnostic(values.key);
    output(result, () => JSON.stringify(result) + '\n');
    return;
  }
  const store = applicationState.applicationStore(project.root, values.config!, id);
  const result = store.update((previous, save) => {
    const state = application.reconcileApplication(config, id, previous);
    save(state);
    notifications.announceConfiguration(config, id, state, save);
    return application.applicationReport(id, state);
  });
  output(result, () => application.renderApplication(result));
}

/** Diagnostic only: no scheduler instrumentation, config mutation or process action. */
function restartDiagnostic(key: string) {
  if (key !== 'scheduling.command') throw new refusals.VerbRefusal('config apply supports delivery.strategy; scheduling.command is diagnostic only; other application semantics unknown');
  return { key, component: 'schedule loop', oldEffective: null, baselineStatus: 'unknown', newDesired: '[redacted]',
    applicationStatus: 'pending', restartRequired: true,
    reason: 'If a schedule loop is running, its runner captured configuration at startup; current process state is unobserved',
    next: 'Have the existing process owner gracefully stop the loop after its pass and relaunch i247 schedule loop with the selected --project and --config. Preserve the active pass snapshot; no restart was performed.' };
}
