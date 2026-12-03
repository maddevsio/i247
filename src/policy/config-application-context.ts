import type { FactoryConfig } from '../config/config.js';
import { applicationReport, reconcileApplication, renderApplication } from '../config/config-application.js';
import { applicationStore } from '../config/config-application-store.js';
import { deliveryStageRoles, readWorkflow } from '../config/workflow.js';

/** Relevant context restates the current revision; it never acknowledges consumption. */
export function configurationContext(config: FactoryConfig, project: string, _path: string, role: string) {
  const workflow = readWorkflow(config, config);
  if (!workflow || !deliveryStageRoles(workflow).includes(role)) return undefined;
  let previous;
  try { previous = applicationStore(config).read(); }
  catch { return { status: 'unavailable', text: 'Configuration application evidence unavailable; inspect selected-project application state and retry config apply.\n' }; }
  if (!previous) return undefined;
  const report = applicationReport(project, reconcileApplication(config, previous));
  return { ...report, text: renderApplication(report) };
}
