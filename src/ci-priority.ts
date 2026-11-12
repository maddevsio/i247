import { VerbRefusal } from './verb-refusal.js';
import { githubExec } from './github-process.js';
import { z } from 'zod';
import type { FactoryConfig } from './config.js';
import { priorityPolicy, rankedPriorities } from './task-priority.js';
import { github, githubPages } from './pr-observation.js';
import { ciSnapshot } from './ci.js';

function candidates(config: FactoryConfig, projectId: string) {
  const project = config.projects[projectId];
  const root = `repos/${project.githubReadiness!.repository}`;
  const issues = githubPages(`${root}/issues?state=open`, z.object({ number: z.number(), labels: z.array(z.object({ name: z.string() })), pull_request: z.unknown().optional() }));
  const pulls = githubPages(`${root}/pulls?state=open`, z.object({ number: z.number(), body: z.string().nullable(), head: z.object({ ref: z.string(), sha: z.string() }) }));
  return pulls.map(pull => {
    const linked = issues.filter(issue => issue.pull_request === undefined && new RegExp(`\\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\\s+(?:https://github\\.com/${project.githubReadiness!.repository}/issues/|#)${issue.number}\\b`, 'i').test(pull.body ?? ''));
    return { ...pull, issue: linked.length === 1 ? linked[0].number : null,
      policy: linked.length === 1 ? priorityPolicy(project.priorities, linked[0].labels.map(label => label.name)) : undefined };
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
