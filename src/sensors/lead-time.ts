import { median } from './timing-summary.js';
import { z } from 'zod';
import { github } from '../pr/pr-observation.js';
import { readBodyState } from '../github/github-body.js';
import type { FactoryConfig } from '../config/config.js';

const elapsed = (start: string | null, end: string | null) => start && end && Date.parse(end) >= Date.parse(start) ? Date.parse(end) - Date.parse(start) : null;

/** A bounded sample of retained canonical records, never reconstructed from issue dates. */
export function leadTime(config: FactoryConfig, project: string) {
  const repository = config.projects[project].githubReadiness?.repository;
  if (!repository) return { source: null, tasks: [], maxLeadTimeMs: null };
  const issues = z.array(z.object({ number: z.number(), html_url: z.string(), body: z.string().nullable(), pull_request: z.unknown().optional() }))
    .parse(github(`repos/${repository}/issues?state=all&sort=updated&direction=desc&per_page=100`));
  const tasks = issues.filter(issue => !issue.pull_request).flatMap(issue => {
    const state = readBodyState(issue.body ?? '', issue.html_url);
    if (!state) return [];
    const startedAt = state.execution?.startedAt ?? null;
    const delivery = state.delivery;
    const deliveredAt = delivery ? z.object({ merged_at: z.string().nullable() }).parse(github(`repos/${repository}/pulls/${delivery.pr}`)).merged_at : null;
    const accepted = state.decisions.filter(decision => decision.purpose === 'acceptance' && decision.verdict === 'passed'
      && decision.sha === delivery?.sha && decision.revokedAt === null).map(decision => decision.at).sort().at(-1);
    const readyAt = accepted ?? (delivery ? greenAt(repository, delivery.sha, config.projects[project].githubReadiness!.requiredChecks) : null);
    return [{ issue: issue.number, startedAt, readyAt, deliveredAt,
      startToReadyMs: elapsed(startedAt, readyAt), readyToDeliveredMs: elapsed(readyAt, deliveredAt), leadTimeMs: elapsed(startedAt, deliveredAt) }];
  });
  const durations = tasks.flatMap(task => task.leadTimeMs === null ? [] : [task.leadTimeMs]);
  const startToReady = tasks.flatMap(task => task.startToReadyMs === null ? [] : [task.startToReadyMs]);
  const readyToDelivered = tasks.flatMap(task => task.readyToDeliveredMs === null ? [] : [task.readyToDeliveredMs]);
  return { medianStartToReadyMs: median(startToReady), maxStartToReadyMs: startToReady.length ? Math.max(...startToReady) : null,
    medianReadyToDeliveredMs: median(readyToDelivered), maxReadyToDeliveredMs: readyToDelivered.length ? Math.max(...readyToDelivered) : null,
    medianLeadTimeMs: median(durations), source: `https://github.com/${repository}/issues`, sampleLimit: 100, readyAtReason: 'Derived from delivered-head acceptance decision or successful required checks; not a readiness grant.', tasks, maxLeadTimeMs: durations.length ? Math.max(...durations) : null };
}

function greenAt(repository: string, sha: string, required: string[]) {
  const checks = z.object({ check_runs: z.array(z.object({ name: z.string(), conclusion: z.string().nullable(), completed_at: z.string().nullable() })) })
    .parse(github(`repos/${repository}/commits/${sha}/check-runs?per_page=100`)).check_runs;
  const completed = required.map(name => checks.find(check => check.name === name && check.conclusion === 'success')?.completed_at);
  return completed.length && completed.every(at => at) ? completed.sort().at(-1)! : null;
}
