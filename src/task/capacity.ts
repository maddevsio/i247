import { legacyFindingLabel, scopedLabel } from '../config/cooperative-labels.js';
import { issueOwnedByPrefix, observeIssueRoutingLabels } from './cooperative-ownership.js';
import { z } from 'zod';
import type { FactoryConfig } from '../config/config.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { githubPages, type ReadinessConfig } from '../pr/observation.js';
import { issueProtocolState } from '../publication/github-issue-records.js';
import { unknownOwnership } from './state.js';

const issueSchema = z.object({
  number: z.number(),
  html_url: z.url(),
  body: z.string().nullable(),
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
  const tasks = issues.filter(issue => issue.pull_request === undefined && !issue.labels.some(label => label.name === scopedLabel(config.policy.labelPrefix, legacyFindingLabel)));
  const owned = config.policy.labelPrefix ? tasks.filter(issue => issueOwnedByPrefix(config.policy, observeIssueRoutingLabels(settings.repository, issue.number))) : tasks;
  const assignments = owned.map(issue => {
    const assignment = issueProtocolState(settings, issue)?.assignment;
    if (unknownOwnership(issue.labels.map(label => label.name), settings.issueStateLabels?.['in-progress'].name, assignment?.active)) {
      throw new VerbRefusal(`Implementer capacity unknown: Issue #${issue.number} is marked in progress without verified ownership`);
    }
    if (assignment?.active && !Object.hasOwn(config.roles, assignment.role)) {
      throw new VerbRefusal(`Active assignment has unknown role: ${assignment.role}`);
    }
    return assignment;
  });
  if (freeImplementerSlots(config, assignments) === 0) {
    throw new VerbRefusal(`Implementer slots full (tasks.maxActive=${config.tasks.maxActive}); leave the task READY until a slot opens`);
  }
}
