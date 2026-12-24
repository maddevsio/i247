import type { Caller } from '../ade/caller.js';
import { resolvePolicies } from '../config/policy-resolve.js';
import { defaultPrProseLimits } from '../config/pr-prose-limits.js';
import type { FactoryConfig } from '../config/config.js';
import { startupInputs } from './project.js';
import { resultPublication } from './workflow-guidance.js';

/** Text-only additions use the same resolved capabilities and limits as the verbs. */
export function briefingRules(config: FactoryConfig, role: string, project: string, path?: string, caller?: Caller): string[] {
  const context = startupInputs(config, role, project, path, caller);
  const rules: string[] = [];
  if (context.decision) rules.push('Before the decision: git switch --detach <sha> in your worker worktree.');
  if (context.role.permissions.includes('work.submit')) {
    rules.push('Create a feature branch before task-start; pass --checkout <absolute-worker-worktree>.');
    rules.push(`task-impl --notes limit: ${context.project.githubReadiness?.prBody?.notesLimit ?? defaultPrProseLimits.notesLimit} characters.`);
    rules.push(`Conflicts: merge the PR base into your feature branch; run make ${context.project.ci.localCheck === 'quick' ? 'quick' : 'check'}; push.`);
    rules.push(resultPublication(context));
    rules.push('After the configured result/CI route, request a narrow independent re-check.');
  }
  return [...rules, ...resolvePolicies(config, { role, point: 'briefing', orca: context.ade.localTaskReadback })];
}
