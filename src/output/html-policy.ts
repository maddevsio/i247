import { loadConfig } from '../config/config-file.js';
import { VerbRefusal } from '../model/verb-refusal.js';

/** A shared observation can have distinct configured thresholds in each project. */
export function htmlPolicies(config: string | undefined, project: string | undefined) {
  if (!config) return [];
  const projects = loadConfig(config).projects;
  if (project && !Object.hasOwn(projects, project)) throw new VerbRefusal(`Unknown project: ${project}`);
  return (project ? [project] : Object.keys(projects)).map(id => ({ project: id, policy: projects[id].capacity.throttle }));
}
