import { VerbRefusal } from '../model/verb-refusal.js';
import { authorize } from '../config/authorization.js';
import { loadConfig } from '../config/config-file.js';

/** Bind issue creation to trusted startup identity and the selected repository. */
export function issueWriter(values: Record<string, string | boolean | undefined>, capability: 'task.create' | 'finding.write') {
  const config = loadConfig(String(values.config));
  const role = String(values.role);
  authorize(config, { role, sessionId: String(values.session) }, 'github.update');
  authorize(config, { role, sessionId: String(values.session) }, capability);
  const project = (config.id === String(values.project)) ? config : undefined;
  if (!project?.githubReadiness) throw new VerbRefusal('Project has no configured GitHub repository');
  return { config, role, project, readiness: project.githubReadiness };
}

/** Local registry authority is independent of GitHub transport permissions. */
export function localFindingActor(values: Record<string, string | boolean | undefined>, writing: boolean) {
  const config = loadConfig(String(values.config));
  const role = String(values.role), sessionId = String(values.session);
  if (config.id !== values.project) throw new VerbRefusal('Finding project identity mismatch');
  if (!Object.hasOwn(config.roles, role) || !sessionId.trim()) throw new VerbRefusal('Finding requires a configured role and actual session');
  if (writing) authorize(config, { role, sessionId }, 'finding.write');
  return config;
}
