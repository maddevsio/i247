import { commitShaSchema } from '../model/commit-sha.js';
import { ciIdentityTitle } from './ci-identity.js';
import { z } from 'zod';
import type { FactoryConfig } from '../config/config.js';

export const sha = commitShaSchema;
const id = z.int().positive();
const timestamp = z.iso.datetime();
const state = { status: z.string(), conclusion: z.string().nullable() };
export const runSchema = z.object({
  display_title: z.string().transform(ciIdentityTitle).optional(), id, head_sha: sha, head_branch: z.string(), path: z.string(), event: z.string(), run_attempt: id,
  ...state, created_at: timestamp, updated_at: timestamp, html_url: z.url(),
});
export const jobSchema = z.object({
  check_run_url: z.url().optional(),
  id, run_id: id, run_attempt: id, head_sha: sha, name: z.string(), ...state,
  steps: z.array(z.object({ name: z.string(), status: z.string(), conclusion: z.string().nullable() })).optional(),
  started_at: timestamp.nullable(), completed_at: timestamp.nullable(),
  html_url: z.url(), runner_name: z.string().nullable(), labels: z.array(z.string()),
});
export const ciModeSchema = z.enum(['head', 'pr-merge', 'merge-result']);
export const requestSchema = z.object({
  sha, run: z.string().regex(/^[1-9][0-9]*$/).or(z.literal('')).default(''),
  mode: ciModeSchema.default('head'),
  pr: z.string().regex(/^[1-9][0-9]*$/).or(z.literal('')).default(''),
}).refine(input => input.mode !== 'pr-merge' || input.pr !== '' && input.run !== '', 'pr-merge requires PR and run').refine(input => input.mode !== 'merge-result' || input.pr !== '', 'merge-result requires PR');
export type Status = 'no-run' | 'pending' | 'success' | 'failure' | 'cancelled' | 'stale' | 'unavailable';

export type CiRun = z.infer<typeof runSchema>;
export type CiJob = z.infer<typeof jobSchema>;
export type CiInput = z.infer<typeof requestSchema>;
export type CiConfig = { localCheck?: 'quick' | 'full'; delivery?: { freshness: 'merge-result' | 'head-contains-base'; targetBranch?: string };  ciSource?: NonNullable<FactoryConfig['githubReadiness']>['ciSource'] } & { requiredChecks?: string[] } & Partial<Pick<FactoryConfig, 'id' | 'githubReadiness' | 'ci' | 'policy'>>;
export type CiRequest = { allowPreviousBase?: boolean; merge?: { merge: string; base: string }; sha?: string; run?: string; mode?: string; pr?: string; project?: string };

export function ciEvidence(config: CiConfig, request: CiRequest, input: CiInput) {
  const readiness = selectedReadiness(config, request);
  const source = readiness?.ciSource;
  const required = readiness?.requiredChecks ?? source?.requiredJobs ?? [];
  const evidence = {
    source: 'github-actions/gh-api', observed_at: new Date().toISOString(),
    repository: source?.repository ?? null, workflow: source?.workflow ?? null, required_jobs: required,
    local_check: localCheck(config, request),
    project: request.project ?? '', candidate_sha: input.sha, identity: input.mode, pr: input.pr, requested_run: input.run,
    ...{} as { base_ref?: string; pr_base_ref?: string; cleanBase?: { sourceHead: string; sourceBase: string; base: string }; batch?: { base: string; members: { pr: number; head: string }[] } },
    strategy: readiness?.delivery?.freshness ?? 'merge-result', base_sha: null as string | null, tested_sha: null as string | null, run: null as z.infer<typeof runSchema> | null,
    superseding_run: null as CiRun | null,
    jobs: [] as z.infer<typeof jobSchema>[],
  };
  // Older persisted observations lack these additive guidance fields.
  return { source, required, evidence: evidence as Omit<typeof evidence, 'local_check' | 'superseding_run'> & { local_check?: string; superseding_run?: CiRun | null } };
}
export type CiEvidence = ReturnType<typeof ciEvidence>['evidence'];
export function ciResult(evidence: CiEvidence, status: Status, reason: string) {
  return { ...evidence, status, reason };
}

export function selectedReadiness(config: CiConfig, request: CiRequest) {
  if (request.project !== undefined && (!request.project || !(config.id === request.project))) throw new Error('Unknown project');
  return  request.project === undefined ? config : config.githubReadiness;
}

function localCheck(config: CiConfig, request: CiRequest) {
  const setting = request.project === undefined ? config.localCheck : config.ci!.localCheck;
  return setting === 'quick' ? 'quick' : 'check';
}

export const ciRunsSchema = z.array(runSchema);
export const ciJobsSchema = z.array(jobSchema);
