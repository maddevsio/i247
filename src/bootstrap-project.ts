import { resolve } from 'node:path';
import type { FactoryConfig } from './config.js';
import * as decisionPolicy from './decisions.js';
import { runtimeRoot } from './harness-runtime.js';
import { operatingRules } from './operating-rules.js';
import * as policy from './policy.js';

export function startupInputs(config: FactoryConfig, roleId: string, projectId: string, configPath: string) {

  if (!Object.hasOwn(config.roles, roleId)) throw new Error(`Unknown role: ${roleId}`);

  if (!Object.hasOwn(config.projects, projectId)) throw new Error(`Unknown project: ${projectId}`);

  const role = config.roles[roleId];

  const project = config.projects[projectId];

  const trusted = `make -s -C '${runtimeRoot().replaceAll("'", "'\\''")}/current' CONFIG='${resolve(configPath).replaceAll("'", "'\\''")}' PROJECT='${projectId.replaceAll("'", "'\\''")}'`;

  const selector = `PROJECT='${projectId.replaceAll("'", "'\\''")}' CONFIG='${configPath.replaceAll("'", "'\\''")}'`;

  const selected = (text: string) => text.replace(/make (board|task-new|task-status|command-help|task-update|task-decision|task-start|task-result|task-cleanup|review|decide|deliver|pr-status|pr-check|task-deliver|ci-status)\b/g, `make $1 ${selector}`);

  const decision = project.githubReadiness ? Object.values(decisionPolicy.decisionsFor(project.githubReadiness)).find(p => p.roles.includes(roleId)) : undefined;
  return { config, roleId, projectId, configPath, role, project, trusted, selector, selected, decision };
}
export type StartupInputs = ReturnType<typeof startupInputs>;

export function startupProject(context: StartupInputs) {
  const { project, roleId, projectId } = context;
  return {
    version: 1,
    kind: 'startup-context',
    policy: Object.fromEntries(Object.entries(project.policy).filter(([key, value]) => value !== policy.defaultPolicy[key as keyof typeof policy.defaultPolicy])),
    operatingRules: operatingRules(project, roleId),
    role: roleId,
    project: { id: projectId, root: project.root, language: project.language, context: { ...Object.fromEntries(['entry', 'directory'].filter(key => Object.hasOwn(project.context, key)).map(key => [key, project.context[key]])), ...Object.fromEntries(Object.entries(project.context).filter(([key]) => !['entry', 'directory'].includes(key))) } },
  };
}
