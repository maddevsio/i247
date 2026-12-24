import { accessSync, constants, readdirSync, statSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { z } from 'zod';
import { orcaExecutable } from '../ade/orca/executable.js';
import { inspectOrcaStartup } from '../ade/orca/startup-observation.js';
import type { Caller } from '../ade/caller.js';
import { observeOrcaAgentInventory } from '../ade/orca/agent-inventory.js';
import { resolvedRoleProfiles } from '../state/owner-profiles.js';
import { bootstrapDocument } from './init.js';
import { configSchema } from '../config/config.js';
import { probe } from './process.js';

const draftProfilesSchema = z.looseObject({ roles: configSchema.in.shape.roles, profiles: configSchema.in.shape.profiles });
const githubDeadlineMs = 3000;
const repoSchema = z.object({
  nameWithOwner: z.string().regex(/^[\w.-]+\/[\w.-]+$/),
  defaultBranchRef: z.object({ name: z.string().min(1) }).nullable(),
});
const requiredStatusChecks = z.object({ required_status_checks: z.array(z.object({ context: z.string() })) });
const protectionSchema = z.object({ protected: z.boolean(), protection: z.object({
  required_status_checks: z.object({ contexts: z.array(z.string()) }).nullable().optional(),
}).optional() });
const rulesSchema = z.array(z.array(z.unknown()));
const ruleSchema = z.object({ type: z.string(), parameters: z.unknown().optional() });
const workflowsSchema = z.array(z.object({ workflows: z.array(z.object({ path: z.string() })) }));

function readGitHub<T>(root: string, args: string[], schema: z.ZodType<T>): T | undefined {
  const raw = probe('gh', args, root, githubDeadlineMs);
  if (!raw) return;
  try { return schema.safeParse(JSON.parse(raw)).data; }
  catch { return undefined; }
}

function requiredChecks(root: string, repo: string, branch: string) {
  const target = `repos/${repo}/branches/${encodeURIComponent(branch)}`;
  const protection = readGitHub(root, ['api', target], protectionSchema);
  const rules = readGitHub(root, ['api', '--paginate', '--slurp', `repos/${repo}/rules/branches/${encodeURIComponent(branch)}`], rulesSchema)?.flat();
  const classic = protection?.protection?.required_status_checks;
  const gaps: string[] = [];
  if (!protection || (protection.protected && classic === undefined)) gaps.push('classic branch protection could not be verified');
  let rulesIncomplete = !rules;
  const contexts = [...classic?.contexts ?? []];
  for (const row of rules ?? []) {
    const rule = ruleSchema.safeParse(row);
    if (!rule.success) {
      rulesIncomplete = true;
      continue;
    }
    if (rule.data.type !== 'required_status_checks') continue;
    const parsed = requiredStatusChecks.safeParse(rule.data.parameters);
    if (parsed.success) contexts.push(...parsed.data.required_status_checks.map(check => check.context));
    else rulesIncomplete = true;
  }
  if (rulesIncomplete) gaps.push('ruleset checks could not be fully verified');
  return describeChecks(contexts, gaps);
}

function describeChecks(contexts: string[], gaps: string[]) {
  const observed = [...new Set(contexts)].sort().join(', ');
  if (gaps.length) return `${observed || 'unknown'} (incomplete: ${gaps.join('; ')})`;
  return observed || 'none observed in branch rules';
}

function localWorkflowPaths(root: string) {
  try {
    return readdirSync(join(root, '.github', 'workflows'), { withFileTypes: true })
      .filter(entry => entry.isFile() && /\.ya?ml$/.test(entry.name)).map(entry => `.github/workflows/${entry.name}`);
  } catch { return []; }
}

function workflowPaths(root: string, repo?: string) {
  const local = localWorkflowPaths(root);
  const hosted = repo ? readGitHub(root, ['api', '--paginate', '--slurp', `repos/${repo}/actions/workflows`], workflowsSchema) : undefined;
  return [...new Set([...local, ...hosted?.flatMap(page => page.workflows.map(row => row.path)) ?? []])].sort();
}

function repositoryReport(directory: string) {
  const root = probe('git', ['rev-parse', '--show-toplevel'], directory);
  if (!root) return ['Repository: unknown (no Git checkout)', 'Remote: unknown', 'Default branch: unknown', 'Workflows: unknown', 'Required checks: unknown'];
  const repo = readGitHub(root, ['repo', 'view', '--json', 'nameWithOwner,defaultBranchRef'], repoSchema);
  const localDefault = probe('git', ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'], root);
  const branch = repo?.defaultBranchRef?.name;
  const workflows = workflowPaths(root, repo?.nameWithOwner);
  const checks = repo && branch ? requiredChecks(root, repo.nameWithOwner, branch) : undefined;
  return [
    `Repository: ${root}`,
    `Remote: ${repo?.nameWithOwner ?? 'unknown (GitHub repository could not be verified)'}`,
    `Default branch: ${branch ?? (localDefault ? `${localDefault} (local remote-tracking HEAD)` : 'unknown')}`,
    `Workflows: ${workflows.join(', ') || 'none observed'}`,
    `Required checks: ${checks ?? 'unknown (target branch rules could not be verified)'}`,
  ];
}

function executableOnPath(provider: string) {
  return (process.env.PATH ?? '').split(delimiter).some(dir => {
    const candidate = join(dir || '.', provider);
    try { accessSync(candidate, constants.X_OK); return statSync(candidate).isFile(); }
    catch { return false; }
  });
}

function agentObservations(directory: string, caller: Caller) {
  const inventory = caller.backend === 'orca' ? observeOrcaAgentInventory() : undefined;
  const cli = caller.backend === 'orca' ? orcaExecutable(process.env) : undefined;
  const observation = cli && inspectOrcaStartup(cli);
  const workspace = observation && observation.worktrees();
  const worktrees = workspace && !workspace.truncated ? workspace.worktrees.filter(row =>
    row.path === directory && row.hostId === 'local' && !row.isArchived && !row.isBare) : [];
  const agents = [...new Set(['claude', 'codex', 'opencode', 'kimi', ...inventory?.agents ?? []])];
  const models = new Map(agents.map(agent => {
    const catalog = observation && worktrees.length === 1 && inventory?.agents.has(agent)
      ? observation.models(agent, worktrees[0].id) : undefined;
    return [agent, catalog?.agent === agent ? catalog.models : undefined] as const;
  }));
  return { inventory, agents, models };
}

export function firstDeliverySummary(directory: string, caller: Caller) {
  const draft = draftProfilesSchema.parse(bootstrapDocument().toJS());
  const profiles = resolvedRoleProfiles(draft);
  const { inventory, agents, models } = agentObservations(directory, caller);
  const reviewerRole = Object.keys(draft.roles).find(role => draft.roles[role].permissions.includes('review.record'))!;
  const implementerRole = Object.keys(draft.roles).find(role => draft.roles[role].permissions.includes('work.submit'))!;
  const reviewer = profiles[reviewerRole];
  const alternate = models.get(reviewer.provider)?.find(row => row.id !== profiles[implementerRole].model &&
    new Set([null, ...row.efforts.map(effort => effort.value)]).has(reviewer.effort));
  return [
    ...repositoryReport(directory),
    ...agents.map(agent => `Agent ${agent}: CLI ${inventory?.agents.has(agent) || executableOnPath(agent) ? 'detected' : 'not detected'}; sign-in unknown; model availability ${models.get(agent)?.map(row => row.id).join(', ') || 'unknown'}; remaining quota unknown`),
    'Proposed crew (pending owner approval):',
    ...Object.entries(profiles).map(([role, { provider, model }]) => `  ${role}: ${provider}/${role === reviewerRole && alternate ? alternate.id : model}`),
    alternate ? `Reviewer model: ${reviewer.provider}/${alternate.id} observed in the Orca workspace catalog; usability unverified (account and launch evidence unavailable)` : 'Reviewer model: no distinct usable model verified',
    'First delivery:',
    '  1. Inspect setup and approve the draft configuration and role profiles.',
    '  2. Open the bootstrap PR and have the owner merge it after checks pass.',
    '  3. Start the approved crew, bind the coordinator and provision labels and schedules.',
    '  4. Assign, implement, review and deliver the first task.',
  ];
}
