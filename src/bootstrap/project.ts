import type { HostGuidance } from '../ade/guidance.js';
import { hostGuidance } from '../ade/guidance.js';
import type { Caller } from '../ade/caller.js';
import { resolveHumanContact } from '../config/human-contact.js';
import { configCommandFlag } from '../config/source.js';
import type { FactoryConfig } from '../config/config.js';
import * as decisionPolicy from '../publication/decisions.js';
import { operatingRules } from './operating-rules.js';
import * as policy from '../config/policy.js';

export function startupInputs(config: FactoryConfig, roleId: string, projectId: string, configPath?: string, caller?: Caller) {

  if (!Object.hasOwn(config.roles, roleId)) throw new Error(`Unknown role: ${roleId}`);

  if (!(config.id === projectId)) throw new Error(`Unknown project: ${projectId}`);

  const role = config.roles[roleId];

  const project = config;

  const selector = configCommandFlag(configPath);
  const trusted = 'i247' + selector;

  const selected = (text: string) => text.replace(/i247 (board|task-new|task-status|command-help|task-update|task-decision|task-start|task-impl|task-cleanup|review|decide|deliver|pr-status|pr-check|task-deliver|ci-status)\b/g, (_match, verb: string) => `i247 ${verb}${selector}`);

  const decision = project.githubReadiness ? Object.entries(decisionPolicy.decisionsFor(project.githubReadiness)).find(([, p]) => p.roles.includes(roleId)) : undefined;
  const ade: HostGuidance = hostGuidance(caller?.backend);
  return { caller, ade, config, roleId, projectId, role, project, trusted, selector, selected, decision: decision?.[1], decisionVerb: decision?.[0] === 'review' ? 'review' : 'decide' };
}
export type StartupInputs = ReturnType<typeof startupInputs>;

export function startupProject(context: StartupInputs, observe: boolean) {
  const { project, roleId, projectId } = context;
  return {
    version: 1,
    kind: 'startup-context',
    policy: Object.fromEntries(Object.entries(project.policy).filter(([key, value]) => value !== policy.defaultPolicy[key as keyof typeof policy.defaultPolicy])),
    operatingRules: operatingRules(project, roleId, observe).filter(rule => rule.state !== 'expired'),
    role: roleId,
    humanContact: resolveHumanContact(context.config, roleId),
    workflowEntry: project.workflow?.entry ?? null,
    roleContext: context.role.context ?? [],
    project: { id: projectId, root: project.root, language: project.language, context: { ...Object.fromEntries(['entry', 'directory'].filter(key => Object.hasOwn(project.context, key)).map(key => [key, project.context[key]])), ...Object.fromEntries(Object.entries(project.context).filter(([key]) => !['entry', 'directory'].includes(key))) } },
  };
}
