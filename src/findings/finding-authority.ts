import { VerbRefusal } from '../model/verb-refusal.js';
import { authorize } from '../config/authorization.js';
import { loadConfig } from '../config/config-file.js';

/** Bind issue creation to trusted startup identity and the selected repository. */
export function issueWriter(values: Record<string, string | boolean | undefined>, capability: 'task.create' | 'finding.write') {
  const config = loadConfig(String(values.config));
  const role = String(values.role);
  authorize(config, { role, sessionId: String(values.session) }, 'github.update');
  authorize(config, { role, sessionId: String(values.session) }, capability);
  const project = Object.hasOwn(config.projects, String(values.project)) ? config.projects[String(values.project)] : undefined;
  if (!project?.githubReadiness) throw new VerbRefusal('Project has no configured GitHub repository');
  return { config, role, project, readiness: project.githubReadiness };
}
