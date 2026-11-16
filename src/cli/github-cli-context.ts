import { readWorkflow } from '../config/workflow.js';
import { authorize } from '../config/authorization.js';
import { loadConfig } from '../config/config-file.js';
import { readinessForIssue } from '../pr/pr-observation.js';
import { admitPublicationWriter } from '../publication/publication-state.js';
import { VerbRefusal } from '../model/verb-refusal.js';

export function githubCommandContext(values: Record<string, string | undefined>, publishing: boolean) {
  const config = loadConfig(values.config!);
  if (publishing) authorize(config, { role: values.role!, sessionId: values.session! }, 'github.update');
  const project = Object.hasOwn(config.projects, values.project!) ? config.projects[values.project!] : undefined;
  if (!project?.githubReadiness) throw new VerbRefusal('Project has no configured GitHub readiness contract');
  const settings = readinessForIssue({ ...project.githubReadiness, workflow: readWorkflow(config, project), tasks: project.tasks, priorities: project.priorities, root: project.root, policy: project.policy, sinking: project.tasks.stall }, Number(values.issue));
  if (publishing) admitPublicationWriter(settings, { role: values.role!, sessionId: values.session! });
  return { config, settings };
}
export type GithubCliContext = ReturnType<typeof githubCommandContext>;
