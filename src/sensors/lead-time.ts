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
    const deliveredAt = state.delivery?.at ?? null;
    const readyAt = null;
    return [{ issue: issue.number, startedAt, readyAt, deliveredAt,
      startToReadyMs: elapsed(startedAt, readyAt), readyToDeliveredMs: elapsed(readyAt, deliveredAt), leadTimeMs: elapsed(startedAt, deliveredAt) }];
  });
  const durations = tasks.flatMap(task => task.leadTimeMs === null ? [] : [task.leadTimeMs]);
  return { source: `https://github.com/${repository}/issues`, sampleLimit: 100, readyAtReason: 'No retained ready-to-deliver timestamp; historical readiness is unknown.', tasks, maxLeadTimeMs: durations.length ? Math.max(...durations) : null };
}
