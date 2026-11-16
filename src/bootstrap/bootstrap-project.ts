import { resolveHumanContact } from '../config/human-contact.js';
import { dirname, resolve } from 'node:path';
import type { FactoryConfig } from '../config/config.js';
import * as decisionPolicy from '../config/decisions.js';
import { trustedLauncher } from '../github/writer-release.js';
import { operatingRules } from '../config/operating-rules.js';
import * as policy from '../config/policy.js';

export function startupInputs(config: FactoryConfig, roleId: string, projectId: string, configPath: string) {

  if (!Object.hasOwn(config.roles, roleId)) throw new Error(`Unknown role: ${roleId}`);

  if (!Object.hasOwn(config.projects, projectId)) throw new Error(`Unknown project: ${projectId}`);

  const role = config.roles[roleId];

  const project = config.projects[projectId];

  const launcher = trustedLauncher();
  const configSelector = resolve(configPath) === resolve('config/i247.yaml') || resolve(configPath) === resolve(dirname(launcher), '../config/i247.yaml')
    ? '' : ` --config '${resolve(configPath).replaceAll("'", "'\\''")}'`;
  const selector = `--project '${projectId.replaceAll("'", "'\\''")}'${configSelector}`;
  const trusted = `'${launcher.replaceAll("'", "'\\''")}' ${selector}`;

  const selected = (text: string) => text.replace(/i247 (board|task-new|task-status|command-help|task-update|task-decision|task-start|task-impl|task-cleanup|review|decide|deliver|pr-status|pr-check|task-deliver|ci-status)\b/g, `'${launcher.replaceAll("'", "'\\''")}' $1 ${selector}`);

  const decision = project.githubReadiness ? Object.entries(decisionPolicy.decisionsFor(project.githubReadiness)).find(([, p]) => p.roles.includes(roleId)) : undefined;
  return { config, roleId, projectId, configPath, role, project, trusted, selector, selected, decision: decision?.[1], decisionVerb: decision?.[0] === 'review' ? 'review' : 'decide' };
}
export type StartupInputs = ReturnType<typeof startupInputs>;

export function startupProject(context: StartupInputs) {
  const { project, roleId, projectId } = context;
  return {
    version: 1,
    kind: 'startup-context',
    policy: Object.fromEntries(Object.entries(project.policy).filter(([key, value]) => value !== policy.defaultPolicy[key as keyof typeof policy.defaultPolicy])),
    operatingRules: operatingRules(project, roleId).filter(rule => rule.state !== 'expired'),
    role: roleId,
    humanContact: resolveHumanContact(context.config, roleId),
    workflowEntry: project.workflow?.entry ?? null,
    roleContext: context.role.context ?? [],
    project: { id: projectId, root: project.root, language: project.language, context: { ...Object.fromEntries(['entry', 'directory'].filter(key => Object.hasOwn(project.context, key)).map(key => [key, project.context[key]])), ...Object.fromEntries(Object.entries(project.context).filter(([key]) => !['entry', 'directory'].includes(key))) } },
  };
}
