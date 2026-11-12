import { VerbRefusal } from './verb-refusal.js';
import { authorize } from './authorization.js';
import { loadConfig } from './config-file.js';

/** Bind issue creation to trusted startup identity and the selected repository. */
export function issueWriter(values: Record<string, string | boolean | undefined>, allowRoot: boolean) {
  const config = loadConfig(String(values.config));
  const role = String(values.role);
  authorize(config, { role, sessionId: String(values.session) }, 'github.update');
  if (role !== config.topology.coordinator && !(allowRoot && role === 'root')) throw new VerbRefusal('Only the configured coordinator or permitted root may publish this issue');
  const project = Object.hasOwn(config.projects, String(values.project)) ? config.projects[String(values.project)] : undefined;
  if (!project?.githubReadiness) throw new VerbRefusal('Project has no configured GitHub repository');
  return { role, project, readiness: project.githubReadiness };
}
