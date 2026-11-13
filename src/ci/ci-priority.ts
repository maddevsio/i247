import * as aliases from '../github/repository-alias.js';
import { VerbRefusal } from '../cli/verb-refusal.js';
import { githubExec } from '../github/github-process.js';
import { z } from 'zod';
import type { FactoryConfig } from '../config/config.js';
import { rankedPriorities } from '../task/task-priority.js';
import { observePriorityPolicies } from '../native/native-policy.js';
import { github, githubPages } from '../pr/pr-observation.js';
import { ciSnapshot } from './ci.js';

function candidates(config: FactoryConfig, projectId: string) {
  const project = config.projects[projectId];
  const root = `repos/${project.githubReadiness!.repository}`;
  const issues = observePriorityPolicies(project);
  const pulls = githubPages(`${root}/pulls?state=open`, z.object({ number: z.number(), body: z.string().nullable(), head: z.object({ ref: z.string(), sha: z.string() }) }));
  return pulls.map(pull => {
    const linked = issues.filter(issue => aliases.closesIssue(pull.body ?? '', project.githubReadiness!.repository, issue.number));
    return { ...pull, issue: linked.length === 1 ? linked[0].number : null,
      policy: linked.length === 1 ? linked[0].policy : undefined };
  });
}

/** Only positively identified non-precedence PRs may lose their queued runs. */
export function queuedPriorityRuns(config: FactoryConfig, projectId: string, candidate: number) {
  const source = config.projects[projectId].githubReadiness!.ciSource!;
  const pulls = candidates(config, projectId);
  const runs = z.object({ total_count: z.number().int(), workflow_runs: z.array(z.object({ id: z.number(), head_branch: z.string(), head_sha: z.string(), status: z.string() })) })
    .parse(github(`repos/${source.repository}/actions/workflows/${source.workflow}/runs?status=queued&per_page=100`));
  if (runs.total_count !== runs.workflow_runs.length) throw new Error('Queued CI observation incomplete');
  return runs.workflow_runs.filter(run => run.status === 'queued' && pulls.some(pull => pull.number !== candidate && pull.head.ref === run.head_branch && pull.head.sha === run.head_sha && pull.issue !== null && !pull.policy?.ciPrecedence)).map(run => run.id);
}

/** The caller persists dispatch intent before these explicitly retryable cancellations. */
export function cancelPriorityRuns(config: FactoryConfig, projectId: string, candidate: number) {
  const root = `repos/${config.projects[projectId].githubReadiness!.ciSource!.repository}`;
  for (const run of queuedPriorityRuns(config, projectId, candidate)) {
    const current = z.object({ status: z.string() }).parse(github(`${root}/actions/runs/${run}`));
    if (current.status === 'queued') githubExec('gh', ['api', `${root}/actions/runs/${run}/cancel`, '--method', 'POST'], { encoding: 'utf8', timeout: 30000 });
  }
}

/** Both manual and queue dispatch use this same current-head precedence admission. */
export function admitCiDispatch(config: FactoryConfig, projectId: string, pr: number) {
  if (!precedenceApplies(config, projectId)) return false;
  const priorities = rankedPriorities(config.projects[projectId].priorities);
  if (!priorities.some(priority => priority.ciPrecedence)) return false;
  const pulls = candidates(config, projectId);
  const candidate = pulls.find(pull => pull.number === pr);
  if (candidate?.policy?.ciPrecedence) return true;
  const first = pulls.filter(pull => pull.policy?.ciPrecedence).sort((a, b) => priorities.findIndex(priority => priority.name === a.policy!.name) - priorities.findIndex(priority => priority.name === b.policy!.name) || a.issue! - b.issue!);
  for (const pull of first) {
    if (ciSnapshot(config, { project: projectId, sha: pull.head.sha, pr: String(pull.number) }).status !== 'success') throw new VerbRefusal(`wait: CI for #${pull.issue} first`);
  }
  return false;
}

function precedenceApplies(config: FactoryConfig, projectId: string): boolean {
  const project = config.projects[projectId];
  if (project.ci.precedence === 'always') return true;
  if (project.ci.precedence === 'never') return false;
  const source = project.githubReadiness!.ciSource!;
  const active = new Set<number>();
  for (const status of ['queued', 'in_progress']) {
    const runs = z.object({ total_count: z.number().int().nonnegative(), workflow_runs: z.array(z.object({ id: z.number() })) })
      .parse(github(`repos/${source.repository}/actions/workflows/${source.workflow}/runs?status=${status}&per_page=100`));
    if (runs.total_count !== runs.workflow_runs.length) throw new VerbRefusal('CI capacity observation incomplete');
    for (const run of runs.workflow_runs) active.add(run.id);
  }
  return active.size >= project.ci.runners;
}
