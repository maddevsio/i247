import type { FactoryConfig } from '../config/config.js';
import { applicationReport, reconcileApplication, renderApplication } from '../config/config-application.js';
import { applicationStore } from '../config/config-application-store.js';

/** Relevant context restates the current revision; it never acknowledges consumption. */
export function configurationContext(config: FactoryConfig, project: string, path: string, role: string) {
  if (role !== config.topology.coordinator) return undefined;
  let previous;
  try { previous = applicationStore(config.projects[project].root, path, project).read(); }
  catch { return { status: 'unavailable', text: 'Configuration application evidence unavailable; inspect selected-project application state and retry config apply.\n' }; }
  if (!previous) return undefined;
  const report = applicationReport(project, reconcileApplication(config, project, previous));
  return { ...report, text: renderApplication(report) };
}
