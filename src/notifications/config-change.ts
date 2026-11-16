import type { FactoryConfig } from '../config/config.js';
import { applicationReport, renderApplication, type ApplicationState } from '../config/config-application.js';
import { t3CliDriver } from '../schedules/schedule-driver.js';

/** Intent is persisted by the caller before this existing queued transport is used. */
export function announceConfiguration(config: FactoryConfig, project: string, state: ApplicationState, save: (state: ApplicationState) => void) {
  const command = config.projects[project].scheduling?.command;
  for (const recipient of [...state.pending]) {
    if (!command || !recipient.threadId) continue;
    // Payload describes the facts at send time, including that delivery is still pending.
    const message = renderApplication(applicationReport(project, state));
    try { t3CliDriver(command).send({ role: recipient.role, threadId: recipient.threadId, message }); }
    catch { continue; } // Uncertain delivery remains pending; the same revision can be retried.
    state.pending = state.pending.filter(item => item !== recipient);
    save(state);
  }
}
