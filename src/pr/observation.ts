import { githubReadTimeoutMs, githubRichResponseByteLimit } from '../github/transport-limits.js';
import { commitShaSchema } from '../model/commit-sha.js';
import { githubNumberSchema } from '../model/github-number.js';
import { integrationFields } from './integration.js';
import { deliveryStages } from '../config/workflow.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { assertBodyBudget, githubBodyByteLimit } from '../github/body-budget.js';
import { readBodyState, type BodyState } from '../publication/github-body.js';
import { requirementsText } from '../cli/markdown-source.js';
import { createHash } from 'node:crypto';
import { githubExec as execFileSync } from '../github/process.js';
import { z } from 'zod';

import type { ProjectReadiness, ReadinessConfig } from '../config/readiness.js';
export type { ReadinessConfig } from '../config/readiness.js';

/** Every issue uses the same configured task criteria. */
export function readinessForIssue(config: ProjectReadiness, issue: number): ReadinessConfig {
  if (!config.taskDefaults) throw new Error('Issue requires configured shared taskDefaults');
  const required = config.workflow ? deliveryStages(config.workflow).flatMap(stage => stage.declaredRequires ?? []) : [];
  return { ...config, ...config.taskDefaults, outcomes: config.taskDefaults.outcomes.map(row => required.includes(row.id) ? { ...row, requiredForDelivery: true } : row), issue };
}

const sha = commitShaSchema;
const url = z.url().startsWith('https://github.com/');
export const pullSchema = z.object({ labels: z.array(z.object({ name: z.string() })).default([]), ...integrationFields, draft: z.boolean(), state: z.enum(['open', 'closed']), merged: z.boolean(), merge_commit_sha: sha.nullable(), number: githubNumberSchema, body: z.string().nullable(),
  base: z.object({ sha, ref: z.string().optional() }).optional(), html_url: url, head: z.object({ sha, ref: z.string().optional() }), user: z.object({ login: z.string().min(1) }) });
const checkSchema = z.object({ id: z.number(), name: z.string(), head_sha: sha,
  status: z.string(), conclusion: z.string().nullable(), html_url: url, app: z.object({ slug: z.string() }) });
const reviewSchema = z.object({ id: z.number(), commit_id: sha, state: z.string(),
  user: z.object({ login: z.string() }), html_url: url });

const repositoryDefaultSchema = z.object({ default_branch: z.string().min(1) });
const baseBranchSchema = z.object({ commit: z.object({ sha }) });
const headComparisonSchema = z.object({ behind_by: z.int().nonnegative() });
const checkRunsSchema = z.object({ total_count: z.int().nonnegative(), check_runs: z.array(checkSchema) });
const observedIssueSchema = z.object({ body: z.string().nullable(), html_url: url });
const currentUserSchema = z.object({ login: z.string() });

/** Bounded GitHub transport. No shell interpolation, local production store or cached success. */
export function github(endpoint: string, body?: { body: string; labels?: string[] }, full = false): unknown {
  const args = ['api', endpoint];
  if (full) args.push('-H', 'Accept: application/vnd.github.full+json');
  if (body) { assertBodyBudget(body.body, githubBodyByteLimit); args.push('--method', 'PATCH', '--input', '-'); }
  try {
    return JSON.parse(execFileSync('gh', args, { encoding: 'utf8', timeout: githubReadTimeoutMs,
      maxBuffer: githubRichResponseByteLimit, input: body ? JSON.stringify(body) : undefined, stdio: ['pipe', 'pipe', 'pipe'] }));
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOBUFS') {
      throw new VerbRefusal('GitHub response exceeds the 16 MiB request limit; observation incomplete. Narrow the query before retrying.', { cause: error });
    }
    throw error;
  }
}

const githubPageSize = 100;
const githubPageLimit = 10;

export function githubPages<T>(endpoint: string, schema: z.ZodType<T>, full = false): T[] {
  const result: T[] = [];
  const entriesSchema = schema.array();
  const querySeparator = endpoint.includes('?') ? '&' : '?';
  for (let page = 1; page <= githubPageLimit; page++) {
    const entries = entriesSchema.parse(github(`${endpoint}${querySeparator}per_page=${githubPageSize}&page=${page}`, undefined, full));
    result.push(...entries);
    if (entries.length < githubPageSize) return result;
  }
  throw new Error(`GitHub observation exceeds ${githubPageSize * githubPageLimit} records; unknown, no publication`);
}

/** Observe the default branch at decision time, never the PR snapshot's base SHA. */
export function liveBaseComparison(config: Pick<ReadinessConfig, 'repository'>, head: string) {
  const root = `repos/${config.repository}`;
  const repository = repositoryDefaultSchema.parse(github(root));
  const base = baseBranchSchema.parse(github(`${root}/branches/${encodeURIComponent(repository.default_branch)}`));
  return { ref: repository.default_branch, sha: base.commit.sha, behind: compareBaseHead(config, base.commit.sha, head) };
}

function compareBaseHead(config: Pick<ReadinessConfig, 'repository'>, base: string, head: string) {
  return headComparisonSchema.parse(github(`repos/${config.repository}/compare/${base}...${head}`)).behind_by;
}

export function baseBehind(config: Pick<ReadinessConfig, 'repository'>, pull: { head: { sha: string }; base?: { sha: string } }, useObservedBase = false): number | null {
  if (!pull.base) return null;
  return useObservedBase ? compareBaseHead(config, pull.base.sha, pull.head.sha) : liveBaseComparison(config, pull.head.sha).behind;
}

/** Read the PR for publication and its exact body readback. */
export function observePull(config: Pick<ReadinessConfig, 'repository'>, number: number) {
  const pull = pullSchema.parse(github(`repos/${config.repository}/pulls/${number}`));
  if (pull.number !== number) throw new Error('GitHub returned a different PR');
  return pull;
}

/** Observe native facts afresh. A missing check/review never becomes success. */
export function observePr(config: ReadinessConfig, number: number, observedIssue?: { body: string; html_url: string }, workflowState = false) {
  const base = `repos/${config.repository}`;
  const pull = observePull(config, number);
  // Check runs endpoint wraps each page; request a bounded page and reject truncation.
  const checks = checkRunsSchema
    .parse(github(`${base}/commits/${pull.head.sha}/check-runs?per_page=100&filter=latest`));
  if (checks.total_count !== checks.check_runs.length) throw new Error('Incomplete CI observation; unknown, no publication');
  const reviews = githubPages(`${base}/pulls/${number}/reviews`, reviewSchema);
  const issue = observedIssue ?? observedIssueSchema.parse(github(`${base}/issues/${config.issue}`));
  const body = issue.body ?? '';
  let metadata: BodyState | null = workflowState ? null : readBodyState(body, issue.html_url, config.taskSections);
  if (metadata && createHash('sha256').update(requirementsText(body, config.taskSections)).digest('hex') !== metadata.requirements.hash) metadata = null;
  return { pull, behind: baseBehind(config, pull), checks: checks.check_runs.sort((a, b) => a.id - b.id), reviews: reviews.sort((a, b) => a.id - b.id),
    issueBodyHash: createHash('sha256').update(body).digest('hex'), metadata };
}

export type PrObservation = ReturnType<typeof observePr>;

/** Authenticated account guard is a writer convention, not T3 runtime-role authentication. */
export function verifyBodyWriter(config: ReadinessConfig): void {
  const user = currentUserSchema.parse(github('user'));
  if (user.login !== config.bodyWriter) throw new Error('Authenticated account is not the configured sole body writer');
}
