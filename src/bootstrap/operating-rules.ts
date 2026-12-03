import { z } from 'zod';
import type { FactoryConfig } from '../config/config.js';
import { github } from '../pr/pr-observation.js';

/** Expiry is observed from GitHub; failed observations never imply expiration. */
const issueStateSchema = z.object({ state: z.enum(['open', 'closed']) });

export function operatingRules(project: FactoryConfig, role: string, observe = true) {
  return (project.operatingRules ?? []).filter(rule => rule.appliesTo.includes(role)).map(rule => {
    let state: 'active' | 'expired' | 'unknown' = 'active';
    if (rule.until) {
      const [repository, number] = rule.until.split('#');
      const repo = repository || project.githubReadiness?.repository;
      state = 'unknown';
      if (observe && repo) {
        try {
          const issue = issueStateSchema.parse(github(`repos/${repo}/issues/${number}`));
          state = issue.state === 'closed' ? 'expired' : 'active';
        } catch { /* Keep unavailable expiry unknown and the rule visible. */ }
      }
    }
    return { ...rule, state, guidance: state === 'expired' ? 'remove from config' : 'follow rule; expiry must be observed before removal' };
  });
}
