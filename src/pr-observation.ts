import { readBodyState, type BodyState } from './github-body.js';
import { requirementsText } from './markdown-source.js';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { z } from 'zod';
import type { FactoryConfig } from './config.js';

export type ReadinessConfig = NonNullable<FactoryConfig['projects'][string]['githubReadiness']>;
/** Explicit configured scope selection, never a routing/model heuristic. */
export function selectReadiness(config: ReadinessConfig, name?: string, issue?: number): ReadinessConfig {
  if (name === undefined || name === '') return issue === undefined ? config : readinessForIssue(config, issue);
  if (!config.contracts || !Object.hasOwn(config.contracts, name)) throw new Error('Unknown configured readiness contract');
  const contract = config.contracts[name];
  if (issue !== undefined && issue !== contract.issue) throw new Error('Issue/contract mismatch');
  return { ...config, outcomes: contract.outcomes, scopeLabel: contract.scopeLabel, pilot: { rootIssue: contract.issue, children: [] } };
}
export function readinessForIssue(config: ReadinessConfig, issue: number): ReadinessConfig {
  const matches = Object.entries(config.contracts ?? {}).filter(([, contract]) => contract.issue === issue);
  if (matches.length > 1) throw new Error('Ambiguous configured issue contract');
  if (matches.length) return selectReadiness(config, matches[0][0]);
  if (config.pilot?.rootIssue === issue || config.pilot?.children.includes(issue)) return config;
  if (!config.taskDefaults) throw new Error('Issue has no configured contract or shared taskDefaults');
  return { ...config, ...config.taskDefaults, pilot: { rootIssue: issue, children: [] } };
}

const sha = z.string().regex(/^[a-f0-9]{40}$/);
const url = z.url().startsWith('https://github.com/');
const pullSchema = z.object({ draft: z.boolean(), state: z.enum(['open', 'closed']), merged: z.boolean(), merge_commit_sha: sha.nullable(), number: z.number().int().positive(), body: z.string().nullable(),
  html_url: url, head: z.object({ sha, ref: z.string().optional() }), user: z.object({ login: z.string().min(1) }) });
const checkSchema = z.object({ id: z.number(), name: z.string(), head_sha: sha,
  status: z.string(), conclusion: z.string().nullable(), html_url: url, app: z.object({ slug: z.string() }) });
const reviewSchema = z.object({ id: z.number(), commit_id: sha, state: z.string(),
  user: z.object({ login: z.string() }), html_url: url });

/** Bounded GitHub transport. No shell interpolation, local production store or cached success. */
export function github(endpoint: string, body?: { body: string }): unknown {
  const args = ['api', endpoint];
  if (body) args.push('--method', 'PATCH', '--input', '-');
  return JSON.parse(execFileSync('gh', args, { encoding: 'utf8', timeout: 30000,
    maxBuffer: 1048576, input: body ? JSON.stringify(body) : undefined, stdio: ['pipe', 'pipe', 'pipe'] }));
}

export function githubPages<T>(endpoint: string, schema: z.ZodType<T>): T[] {
  const result: T[] = [];
  for (let page = 1; page <= 10; page++) {
    const entries = z.array(schema).parse(github(`${endpoint}?per_page=100&page=${page}`));
    result.push(...entries);
    if (entries.length < 100) return result;
  }
  throw new Error('GitHub observation exceeds 1000 records; unknown, no publication');
}

/** Observe native facts afresh. A missing check/review never becomes success. */
export function observePr(config: ReadinessConfig, number: number) {
  const base = `repos/${config.repository}`;
  const pull = pullSchema.parse(github(`${base}/pulls/${number}`));
  if (pull.number !== number) throw new Error('GitHub returned a different PR');
  // Check runs endpoint wraps each page; request a bounded page and reject truncation.
  const checks = z.object({ total_count: z.number().int().nonnegative(), check_runs: z.array(checkSchema) })
    .parse(github(`${base}/commits/${pull.head.sha}/check-runs?per_page=100&filter=latest`));
  if (checks.total_count !== checks.check_runs.length) throw new Error('Incomplete CI observation; unknown, no publication');
  const reviews = githubPages(`${base}/pulls/${number}/reviews`, reviewSchema);
  let metadata: BodyState | null = null;
  if (config.pilot) {
    const issue = z.object({ body: z.string().nullable(), html_url: url }).parse(github(`${base}/issues/${config.pilot.rootIssue}`));
    const body = issue.body ?? '';
    metadata = readBodyState(body, issue.html_url);
    if (metadata && createHash('sha256').update(requirementsText(body)).digest('hex') !== metadata.requirements.hash) metadata = null;
  }
  return { pull, checks: checks.check_runs, reviews, metadata };
}

export type PrObservation = ReturnType<typeof observePr>;

/** Authenticated account guard is a writer convention, not T3 runtime-role authentication. */
export function verifyBodyWriter(config: ReadinessConfig): void {
  const user = z.object({ login: z.string() }).parse(github('user'));
  if (user.login !== config.bodyWriter) throw new Error('Authenticated account is not the configured sole body writer');
}
