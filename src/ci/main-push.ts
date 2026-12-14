import { mergeParentCount } from '../model/git-identity.ts';
import { spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { managedSection } from '../cli/markdown-structure.ts';

const pushLookupMaxCalls = 8;
const pageSize = 10;
const unavailableEvidence = 'unavailable API or commit evidence';
const defaultSearchTimeoutMs = 10_000;
const maxSearchTimeoutMs = 45_000;
const defaultCallTimeoutMs = 3_000;
const maxCallTimeoutMs = 30_000;

function lookupTimeout(value: string | undefined, fallback: number, maximum: number): number {
  if (!value) return fallback;
  const timeout = Number(value);
  if (!/^\d+$/.test(value) || timeout < 1 || timeout > maximum) {
    throw new LookupFailure(`invalid timeout configuration (expected integer 1–${maximum} ms)`);
  }
  return timeout;
}

type Execute = (command: string, args: string[], timeoutMs: number) => { status: number | null; stdout: string; error?: NodeJS.ErrnoException };
type Verification = { pr: number; head: string; expectedBase: string; testedMerge: string; mergeCommit: string;
  status: string; actualTree: string; testedTree: string };

type Api = (path: string, refresh?: boolean) => unknown;
type GreenMerge = { pr?: number; head?: string; base?: string; merge: string; link: string; tree: string | null };
type CandidateRun = { id: number; run_attempt: number; display_title: string; conclusion: string; head_branch?: string; head_sha?: string };
type Job = { name: string; conclusion: string; steps: { name: string; conclusion: string | null }[] };

/** The green run exists before delivery; missing commit observations can reuse recorded delivery evidence. */
export function mainPushEvidence(env: NodeJS.ProcessEnv, execute: Execute = (command, args, timeoutMs) =>
  spawnSync(command, args, { encoding: 'utf8', timeout: timeoutMs, killSignal: 'SIGKILL',
    stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 4194304 })): string | null {
  if (env.GITHUB_EVENT_NAME !== 'push' || !['main', 'dev'].some(branch => branch === env.GITHUB_REF_NAME)) return null;
  const started = performance.now();
  let calls = 0;
  let reason = 'no matching verified run';
  try {
    const budget = lookupTimeout(env.CI_MAIN_PUSH_SEARCH_TIMEOUT_MS, defaultSearchTimeoutMs, maxSearchTimeoutMs);
    const callTimeout = lookupTimeout(env.CI_MAIN_PUSH_CALL_TIMEOUT_MS, defaultCallTimeoutMs, maxCallTimeoutMs);
    const run = (command: string, args: string[]) => {
      const callStarted = performance.now();
      const remaining = Math.floor(budget - (callStarted - started));
      if (remaining <= 0) throw new LookupFailure('search timeout');
      if (calls >= pushLookupMaxCalls) throw new LookupFailure('call budget exhausted');
      calls++;
      const result = execute(command, args, Math.min(callTimeout, remaining));
      const ended = performance.now();
      console.log(`Push verification lookup ${calls} (${command} ${args.at(-1)}): ${Math.round(ended - callStarted)} ms`);
      if (ended - started >= budget) throw new LookupFailure('search timeout');
      if (result.error?.code === 'ETIMEDOUT') {
        reason = 'per-call timeout';
        throw new LookupFailure(reason);
      }
      if (result.status !== 0) throw new LookupFailure(unavailableEvidence);
      return result.stdout.trim();
    };
    const cache = new Map<string, unknown>();
    const api: Api = (path, refresh) => {
      if (refresh || !cache.has(path)) {
        try {
          cache.set(path, JSON.parse(run('gh', ['api', path])));
        } catch (error) {
          cache.set(path, error instanceof LookupFailure ? error : new LookupFailure(unavailableEvidence));
        }
      }
      const value = cache.get(path);
      if (value instanceof LookupFailure) throw value;
      return value;
    };
    const root = `repos/${env.GITHUB_REPOSITORY}`;
    const tree = run('git', ['show', '-s', '--format=%T', env.GITHUB_SHA!]);
    if (!/^[a-f0-9]{40}$/.test(tree)) throw new LookupFailure(unavailableEvidence);
    const link = greenMerges(api, root, env.GITHUB_REPOSITORY!, tree, env.GITHUB_SHA!);
    if (link) return link;
  } catch (error) {
    const failure = error instanceof LookupFailure ? error.message : unavailableEvidence;
    if (failure !== unavailableEvidence || reason !== 'per-call timeout') reason = failure;
  } finally {
    console.log(`Push verification lookup finished in ${Math.round(performance.now() - started)} ms (${calls} calls)`);
  }
  console.log(`Push full checks: ${reason}`);
  return null;
}

class LookupFailure extends Error {}

function greenMerges(api: Api, root: string, repository: string, tree: string, commit: string): string | null {
  const seen = new Set<string>();
  let unavailable = false;
  for (let page = 1; ; page++) {
    const runs = api(`${root}/actions/workflows/check.yml/runs?event=workflow_dispatch&status=success&per_page=${pageSize}&page=${page}`) as {
      workflow_runs: CandidateRun[] };
    const candidates = pageCandidates(api, root, repository, tree, runs.workflow_runs, seen);
    const direct = candidates.find(candidate => candidate.tree === tree);
    if (direct) return direct.link;
    const missing = candidates.filter(candidate => candidate.tree === null);
    unavailable ||= missing.length > 0;
    if (missing.some(candidate => candidate.pr)) {
      const recorded = deliveryFallback(api, root, commit, tree, candidates);
      if (recorded) return recorded;
    }
    if (runs.workflow_runs.length < pageSize) {
      if (unavailable) throw new LookupFailure(unavailableEvidence);
      return null;
    }
  }
}

function pageCandidates(api: Api, root: string, repository: string, tree: string, runs: CandidateRun[], seen: Set<string>): GreenMerge[] {
  const result: GreenMerge[] = [];
  for (const run of runs) {
    if (run.conclusion !== 'success' || !/^(PR #[1-9][0-9]* · merge |i247\/batch\/)/.test(run.display_title)) continue;
    const identity = `${run.id}/attempts/${run.run_attempt}`;
    if (seen.has(identity)) continue;
    seen.add(identity);
    const jobs = attemptJobs(api, `${root}/actions/runs/${run.id}/attempts/${run.run_attempt}/jobs`, run);
    for (const job of jobs.jobs.filter(job => job.name === 'check' && job.conclusion === 'success')) {
      // Selective candidate checks do not represent a full push pass.
      if (![job, ...jobs.jobs.filter(branch => branch.name === 'conformance' && branch.conclusion === 'success')]
        .some(branch => branch.steps.some(step => step.name === 'Run conformance matrix' && step.conclusion === 'success'))) continue;
      for (const step of job.steps) {
        const claim = candidateClaim(run, step.name);
        if (step.conclusion !== 'success' || !claim) continue;
        result.push({ ...claim, tree: observedTree(api, root, claim.merge),
          link: `https://github.com/${repository}/actions/runs/${run.id}/attempts/${run.run_attempt}` });
        if (result.at(-1)!.tree === tree) return result;
        if (!claim.pr && batchPrefix(api, root, claim.merge, tree)) {
          result.at(-1)!.tree = tree;
          console.log(`Covered by batch candidate ${result.at(-1)!.link}`);
          return result;
        }
      }
    }
  }
  return result;
}

function attemptJobs(api: Api, path: string, run: CandidateRun): { jobs: Job[] } {
  const observed = api(path) as { jobs: Job[] };
  const incomplete = observed.jobs.some(job => (job.name === 'check' || job.name === 'conformance')
    && job.conclusion === 'success' && job.steps.some(step => step.conclusion === null
      && (step.name === 'Run conformance matrix' || candidateClaim(run, step.name) !== null)));
  return incomplete ? api(path, true) as { jobs: Job[] } : observed;
}

/** Only factory merge prefixes belong to the verified batch; the pre-batch base does not. */
function batchPrefix(api: Api, root: string, merge: string, tree: string): boolean {
  let prefix = false;
  while (/^[a-f0-9]{40}$/.test(merge)) {
    const commit = api(`${root}/commits/${merge}`) as {
      sha: string; commit: { message: string; tree: { sha: string } }; parents: { sha: string }[] };
    if (commit.sha !== merge || !/^i247 merge-result PR #[1-9][0-9]*\n?$/.test(commit.commit.message)
      || commit.parents.length !== mergeParentCount) return false;
    if (prefix && commit.commit.tree.sha === tree) return true;
    merge = commit.parents[0].sha;
    prefix = true;
  }
  return false;
}

function candidateClaim(run: CandidateRun, name: string): Pick<GreenMerge, 'pr' | 'merge' | 'head' | 'base'> | null {
  const claim = /^Verify candidate identity · PR #([1-9][0-9]*) · merge ([a-f0-9]{40}) · head ([a-f0-9]{40}) · base ([a-f0-9]{40}) · Checks$/.exec(name);
  if (claim) {
    const [, pr, merge, head, base] = claim;
    return { pr: Number(pr), merge, head, base };
  }
  if (name === 'Verify candidate identity' && /^[a-f0-9]{40}$/.test(run.head_sha ?? '')
    && run.head_branch === `i247/batch/${run.head_sha}`) return { merge: run.head_sha! };
  return null;
}

function observedTree(api: Api, root: string, merge: string): string | null {
  try {
    const commit = api(`${root}/commits/${merge}`) as { sha: string; commit: { tree: { sha: string } } };
    return commit.sha === merge && /^[a-f0-9]{40}$/.test(commit.commit.tree.sha) ? commit.commit.tree.sha : null;
  } catch (error) {
    if (error instanceof LookupFailure && (error.message === 'search timeout' || error.message === 'call budget exhausted')) throw error;
    return null;
  }
}

function deliveryFallback(api: Api, root: string, commit: string, tree: string, candidates: GreenMerge[]): string | null {
  const pulls = api(`${root}/commits/${commit}/pulls`) as { number: number; merge_commit_sha: string; merged_at: string | null; body: string }[];
  for (const pull of pulls) {
    if (pull.merge_commit_sha !== commit || !pull.merged_at) continue;
    const issue = /Closes #(\d+)\b/.exec(pull.body)?.[1];
    if (!issue) continue;
    const body = api(`${root}/issues/${issue}`) as { body: string };
    const evidence = recordedVerification(body.body);
    if (!matchesDelivery(evidence, pull.number, commit, tree)) continue;
    const candidate = candidates.find(candidate => candidate.tree === null && candidate.pr === evidence.pr
      && candidate.merge === evidence.testedMerge && candidate.head === evidence.head && candidate.base === evidence.expectedBase);
    if (candidate) return candidate.link;
  }
  return null;
}

function matchesDelivery(value: Verification | undefined, pr: number, commit: string, tree: string): value is Verification {
  if (!value || value.status !== 'matched' || value.pr !== pr || value.mergeCommit !== commit) return false;
  if (![tree, value.head, value.expectedBase, value.testedMerge].every(sha => /^[a-f0-9]{40}$/.test(sha))) return false;
  return value.actualTree === tree && value.testedTree === tree;
}

export function runMainPush(env: NodeJS.ProcessEnv): boolean {
  const link = mainPushEvidence(env);
  appendFileSync(env.GITHUB_OUTPUT!, `shortpass=${link !== null}\ncoverage_source=${link ?? ''}\n`);
  if (link) console.log(`Delivered tree verified: short-pass using ${link}`);
  if (link) appendFileSync(env.GITHUB_STEP_SUMMARY!, `## Delivered tree verified\n\nFull checks passed for this tree or its covering batch: [merge-result run](${link}).\n`);
  return true;
}

function recordedVerification(body: string): Verification | undefined {
  const section = managedSection(body, '<!-- project-24-7:metadata:start -->', '<!-- project-24-7:metadata:end -->');
  const json = /```json\n([\s\S]*?)\n```/.exec(section?.content ?? '');
  return json ? (JSON.parse(json[1]) as { deliveryVerification?: Verification }).deliveryVerification : undefined;
}
