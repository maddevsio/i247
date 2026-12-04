import { z } from 'zod';
import type { FactoryConfig } from '../config/config.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { githubPages, type ReadinessConfig } from '../pr/pr-observation.js';
import { repositoryAlias } from '../github/repository-alias.js';
import { readLegacyTaskRecords } from './task-observation.js';
import { readStoredBodyState } from '../publication/github-body.js';
import { issueRecordGeneration, storedIssueRecordState } from '../publication/github-issue-records.js';

const issueSchema = z.object({
  number: z.number(),
  html_url: z.url(),
  body: z.string().nullable(),
  comments: z.unknown().optional(),
  labels: z.array(z.object({ name: z.string() })),
  pull_request: z.unknown().optional(),
});

/** Flow and primary assignment use the same definition of an occupied slot. */
export function freeImplementerSlots(config: FactoryConfig, assignments: (null | undefined | { active: boolean; role: string })[]) {
  const limit = config.tasks.maxActive;
  if (limit === undefined) return null;
  const active = assignments.filter(assignment => assignment?.active && config.roles[assignment.role]?.permissions.includes('work.submit')).length;
  return Math.max(0, limit - active);
}

export function requireImplementerSlot(config: FactoryConfig, settings: ReadinessConfig) {
  if (config.tasks.maxActive === undefined) return;
  const issues = githubPages(`repos/${settings.repository}/issues?state=open`, issueSchema);
  const tasks = new Map(issues.filter(issue => issue.pull_request === undefined && !issue.labels.some(label => label.name === 'finding'))
    .map(issue => [issue.number, slotAssignment(issue, settings)]));
  for (const assignment of tasks.values()) {
    if (assignment?.active && !Object.hasOwn(config.roles, assignment.role)) {
      throw new VerbRefusal(`Active assignment has unknown role: ${assignment.role}`);
    }
  }
  if (freeImplementerSlots(config, [...tasks.values()]) === 0) {
    throw new VerbRefusal(`Implementer slots full (tasks.maxActive=${config.tasks.maxActive}); leave the task READY until a slot opens`);
  }
}

function slotAssignment(issue: z.infer<typeof issueSchema>, settings: ReadinessConfig) {
  const body = issue.body ?? '';
  const generation = issueRecordGeneration(body);
  const state = generation ? storedIssueRecordState(settings, issue.html_url, generation) : readStoredBodyState(body, issue.html_url);
  if (state) {
    if (state.schemaVersion > 1) throw new VerbRefusal(`Issue #${issue.number} has metadata written by a newer factory`);
    return state.assignment;
  }
  // Only an observed numeric zero proves there is no legacy comment history to inspect.
  if (issue.comments === 0) return undefined;
  const assignments = readLegacyTaskRecords(settings, issue.number).map(entry => entry.record).filter(record => record.kind === 'assignment');
  const assignment = assignments[0];
  if (assignments.length > 1 || (assignment && repositoryAlias(assignment.issue) !== repositoryAlias(issue.html_url))) {
    throw new VerbRefusal(`Legacy ownership is ambiguous for issue #${issue.number}`);
  }
  return assignment && { role: assignment.role, active: true };
}
