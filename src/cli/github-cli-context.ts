import { selectedConfigSource } from '../config/config-source.js';
import { assertProject } from '../config/project-identity.js';
import { readWorkflow } from '../config/workflow.js';
import { authorize } from '../config/authorization.js';
import { loadConfig } from '../config/config-file.js';
import { readinessForIssue } from '../pr/pr-observation.js';
import { admitPublicationWriter } from '../publication/publication-state.js';
import { VerbRefusal } from '../model/verb-refusal.js';

export function githubCommandContext(values: Record<string, string | undefined>, publishing: boolean) {
  const config = loadConfig(values.config!);
  if (publishing) authorize(config, { role: values.role!, sessionId: values.session! }, 'github.update');
  assertProject(config, values.project!);
  if (!config.githubReadiness) throw new VerbRefusal('Project has no configured GitHub readiness contract');
  const settings = readinessForIssue({ ...config.githubReadiness, installation: config, invocationConfigPath: selectedConfigSource(config, 'invocation'), workflow: readWorkflow(config, config), tasks: config.tasks, priorities: config.priorities, root: config.root, policy: config.policy, stalled: config.tasks.stall }, Number(values.issue));
  if (publishing) admitPublicationWriter(settings, { role: values.role!, sessionId: values.session! });
  return { config, settings };
}
export type GithubCliContext = ReturnType<typeof githubCommandContext>;

export type GithubPrHandler = (context: GithubCliContext, selector: string, values: Record<string, string | undefined>, write: (value: string) => void) => void;
