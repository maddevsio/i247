import type { FactoryConfig } from '../config/config.js';
import { applicationReport, applicationSnapshot, reconcileApplication } from '../config/config-application.js';
import { applicationStore } from '../config/config-application-store.js';

/** Called only after the real queue context adopts this invocation's immutable policy. */
export function consumeDeliveryConfiguration(config: FactoryConfig, project: string, path: string) {
  return applicationStore(config.projects[project].root, path, project).update((previous, save) => {
    const adopted = applicationSnapshot(config, project);
    const state = previous ?? reconcileApplication(config, project);
    if (!previous) { state.pending = []; state.current.before = adopted; }
    if (state.current.revision !== adopted.revision) state.current.before = adopted;
    state.latestConsumedRevision = adopted.revision;
    save(state);
    return { revision: adopted.revision, ...adopted.projection, report: applicationReport(project, state) };
  });
}
