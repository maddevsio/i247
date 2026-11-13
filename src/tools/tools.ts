import { githubUpdateInput, githubDecisionInput, updateGithubTask, recordGithubDecision } from '../github/github-update.js';
import type { z } from 'zod';
import type { Capability, FactoryConfig } from '../config/config.js';
import type { Actor } from '../config/authorization.js';

export interface FactoryTool {
  name: Capability;
  description: string;
  inputSchema: z.ZodType;
  execute(input: unknown): unknown;
}

/** Bind validated GitHub operations to immutable CLI startup identity. */
export function createGithubTools(config: FactoryConfig, actor: Actor): FactoryTool[] {
  if (!Object.hasOwn(config.roles, actor.role) || !actor.sessionId.trim()) throw new Error('Unknown role or empty session identity');
  return [
    { name: 'github.update' as const, description: 'Publish your authorized task operation.', inputSchema: githubUpdateInput, execute: (input: unknown) => updateGithubTask(config, actor, githubUpdateInput.parse(input)) },
    { name: 'github.decision' as const, description: 'Publish your assigned independent decision.', inputSchema: githubDecisionInput, execute: (input: unknown) => recordGithubDecision(config, actor, githubDecisionInput.parse(input)) },
  ].filter(tool => config.roles[actor.role].permissions.includes(tool.name));
}
export function callTool(tools: FactoryTool[], name: string, input: unknown): unknown {
  const selected = tools.find(candidate => candidate.name === name);
  if (!selected) throw new Error(`Tool unavailable for this identity: ${name}`);
  return selected.execute(input);
}
