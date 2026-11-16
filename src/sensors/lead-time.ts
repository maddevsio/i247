import { leadTimeFacts } from './lead-time-facts.js';
import { median } from './timing-summary.js';
import { z } from 'zod';
import { github } from '../pr/pr-observation.js';
import { readBodyState } from '../publication/github-body.js';
import type { FactoryConfig } from '../config/config.js';

const elapsed = (start: string | null, end: string | null) => start && end && Date.parse(end) >= Date.parse(start) ? Date.parse(end) - Date.parse(start) : null;

/** A bounded sample of retained canonical records, never reconstructed from issue dates. */
export function leadTime(config: FactoryConfig, project: string) {
  const repository = config.projects[project].githubReadiness?.repository;
  if (!repository) return { source: null, tasks: [], maxLeadTimeMs: null };
  const issues = z.array(z.object({ number: z.number(), html_url: z.string(), body: z.string().nullable(), pull_request: z.unknown().optional() }))
    .parse(github(`repos/${repository}/issues?state=all&sort=updated&direction=desc&per_page=100`));
  const records = issues.filter(issue => !issue.pull_request && issue.number !== config.projects[project].handover?.issue).flatMap(issue => {
    const state = readBodyState(issue.body ?? '', issue.html_url);
    return state ? [{ issue, state }] : [];
  });
  const deliveries = records.flatMap(({ state }) => state.delivery ? [state.delivery] : []);
  const facts = leadTimeFacts(repository, deliveries);
  const tasks = records.map(({ issue, state }) => {
    const startedAt = state.execution?.startedAt ?? null;
    const delivery = state.delivery;
    const index = delivery ? deliveries.indexOf(delivery) : -1;
    const pull = facts[`pr${index}`];
    const deliveredAt = pull?.mergedAt ?? null;
    const accepted = state.decisions.filter(decision => decision.purpose === 'acceptance' && decision.verdict === 'passed'
      && decision.sha === delivery?.sha && decision.revokedAt === null).map(decision => decision.at).sort().at(-1);
    const readyAt = accepted ?? (delivery ? greenAt(facts[`ci${index}`], config.projects[project].githubReadiness!.requiredChecks) : null);
    return { issue: issue.number, startedAt, readyAt, deliveredAt,
      startToReadyMs: elapsed(startedAt, readyAt), readyToDeliveredMs: elapsed(readyAt, deliveredAt), leadTimeMs: elapsed(startedAt, deliveredAt) };
  });
  const durations = tasks.flatMap(task => task.leadTimeMs === null ? [] : [task.leadTimeMs]);
  const startToReady = tasks.flatMap(task => task.startToReadyMs === null ? [] : [task.startToReadyMs]);
  const readyToDelivered = tasks.flatMap(task => task.readyToDeliveredMs === null ? [] : [task.readyToDeliveredMs]);
  return { medianStartToReadyMs: median(startToReady), maxStartToReadyMs: startToReady.length ? Math.max(...startToReady) : null,
    medianReadyToDeliveredMs: median(readyToDelivered), maxReadyToDeliveredMs: readyToDelivered.length ? Math.max(...readyToDelivered) : null,
    medianLeadTimeMs: median(durations), source: `https://github.com/${repository}/issues`, sampleLimit: 100, readyAtReason: 'Derived from delivered-head acceptance decision or successful required checks; not a readiness grant.', tasks, maxLeadTimeMs: durations.length ? Math.max(...durations) : null };
}

function greenAt(fact: ReturnType<typeof leadTimeFacts>[string], required: string[]) {
  const checks = fact?.statusCheckRollup?.contexts.nodes ?? [];
  const completed = required.map(name => checks.find(check => check.name === name && check.conclusion === 'SUCCESS')?.completedAt);
  return completed.length && completed.every(at => at) ? completed.sort().at(-1)! : null;
}
