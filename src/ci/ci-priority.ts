import { abbreviateCommitSha } from '../model/git-identity.js';
import { recordDisplacedRun } from './ci-priority-retry.js';
import { taskFieldsDriver } from '../task-fields/task-fields-driver.js';
import { z } from 'zod';
import { ciOccupancy } from './ci-occupancy.js';
import * as aliases from '../github/repository-alias.js';
import { githubExec } from '../github/github-process.js';
import type { FactoryConfig } from '../config/config.js';
import { rankedPriorities } from '../config/task-priority.js';
import { github, githubPages } from '../pr/pr-observation.js';
import { ciSnapshot } from './ci.js';

const priorityPullSchema = z.object({ number: z.number(), body: z.string().nullable(), head: z.object({ ref: z.string(), sha: z.string() }) });
const queuedRunSchema = z.object({ status: z.string() });
const queuedRunsSchema = z.object({ total_count: z.int(), workflow_runs: z.array(z.object({ id: z.number(), head_branch: z.string(), head_sha: z.string(), status: z.string(), event: z.string().optional(), display_title: z.string().optional() })) });

function candidates(config: FactoryConfig) {

  const project = config;
  const root = `repos/${project.githubReadiness!.repository}`;
  const issues = taskFieldsDriver(project).observePriorityPolicies(project);
  const pulls = githubPages(`${root}/pulls?state=open`, priorityPullSchema);
  return pulls.map(pull => {
    const linked = issues.filter(issue => aliases.closesIssue(pull.body ?? '', project.githubReadiness!.repository, issue.number));
    return { ...pull, issue: linked.length === 1 ? linked[0].number : null,
      policy: linked.length === 1 ? linked[0].policy : undefined };
  });
}

/** Only positively identified non-precedence PRs may lose their queued runs. */
export function queuedPriorityRuns(config: FactoryConfig, candidate: number, delivery = false) {
  const source = config.githubReadiness!.ciSource!;
  const pulls = candidates(config);
  const runs = queuedRunsSchema
    .parse(github(`repos/${source.repository}/actions/workflows/${source.workflow}/runs?status=queued&per_page=100`));
  if (runs.total_count !== runs.workflow_runs.length) process.stderr.write(`Queued CI note: count/list mismatch (reported ${runs.total_count}, received ${runs.workflow_runs.length}); using received runs\n`);
  return runs.workflow_runs.filter(run => run.status === 'queued' && run.event !== 'push' && !run.display_title?.endsWith(' · delivery') && pulls.some(pull => pull.number !== candidate && (pull.head.ref === run.head_branch && pull.head.sha === run.head_sha || new RegExp(`^PR #${pull.number} · merge [a-f0-9]{7,40} · head (${pull.head.sha}|${abbreviateCommitSha(pull.head.sha)}) · base [a-f0-9]{7,40} · Checks · ordinary$`).test(run.display_title ?? '')) && pull.issue !== null && (delivery || !pull.policy?.ciPrecedence))).map(run => run.id);
}

/** The caller persists dispatch intent before these explicitly retryable cancellations. */
export function cancelPriorityRuns(config: FactoryConfig, candidate: number, sha: string, lane: 'ordinary' | 'candidate', beforeWrite?: () => void) {
  const root = `repos/${config.githubReadiness!.ciSource!.repository}`;
  for (const run of queuedPriorityRuns(config, candidate, lane === 'candidate')) {
    const current = queuedRunSchema.parse(github(`${root}/actions/runs/${run}`));
    if (current.status !== 'queued') continue;
    beforeWrite?.();
    recordDisplacedRun(config, sha, run);
    githubExec('gh', ['api', `${root}/actions/runs/${run}/cancel`, '--method', 'POST'], { encoding: 'utf8', timeout: 30000 });
  }
}

/** Both manual and queue dispatch use this same current-head precedence advice. */
export function admitCiDispatch(config: FactoryConfig, projectId: string, pr: number, lane: 'ordinary' | 'candidate' = 'ordinary') {
  if (!precedenceApplies(config)) return false;
  if (lane === 'candidate') return true;
  const priorities = rankedPriorities(config.priorities);
  if (!priorities.some(priority => priority.ciPrecedence)) return false;
  const pulls = candidates(config);
  const candidate = pulls.find(pull => pull.number === pr);
  if (candidate?.policy?.ciPrecedence) return true;
  const first = pulls.filter(pull => pull.policy?.ciPrecedence).sort((a, b) => priorities.findIndex(priority => priority.name === a.policy!.name) - priorities.findIndex(priority => priority.name === b.policy!.name) || a.issue! - b.issue!);
  for (const pull of first) {
    if (ciSnapshot(config, { project: projectId, sha: pull.head.sha, pr: String(pull.number) }).status !== 'success') process.stderr.write(`${pull.policy!.name} #${pull.issue} has no current run; consider it first\n`);
  }
  return false;
}

function precedenceApplies(config: FactoryConfig): boolean {
  const project = config;
  if (project.ci.precedence === 'always') return true;
  if (project.ci.precedence === 'never') return false;
  return ciOccupancy(config, ['queued', 'in_progress']).active.length >= project.ci.runners;
}
