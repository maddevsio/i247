import { commitShaSchema } from '../model/commit-sha.js';
import { z } from 'zod';
import type { BodyState } from '../publication/github-body.js';
import { decisionsFor, roleDecision } from '../publication/decisions.js';
import { github, type ReadinessConfig } from '../pr/pr-observation.js';
import type { HistoryProtection } from '../publication/github-history.js';

export type HistorySettings = Pick<ReadinessConfig, 'repository' | 'taskSections' | 'metadataBudgetBytes' | 'decisions' | 'decisionRoles' | 'root'>;

const revision = commitShaSchema;
const pullRevisionSchema = z.object({ head: z.object({ sha: revision }), base: z.object({ sha: revision }).optional() });

/** Observe native heads once and reuse the same decision selector as readiness. */
export type ObservedHistoryPull = { number: number; head: { sha: string }; base?: { sha: string } };

export function historyProtection(settings: HistorySettings, state: BodyState, observed?: ObservedHistoryPull): HistoryProtection {
  const heads = new Map<number, string>();
  const carried = new Set<string>();
  for (const pr of new Set(state.decisions.map(decision => decision.pr))) {
    const pull = observed?.number === pr ? observed : pullRevisionSchema.parse(github(`repos/${settings.repository}/pulls/${pr}`));
    heads.set(pr, pull.head.sha);
    const seen = new Set<string>();
    for (const decision of state.decisions.filter(entry => entry.pr === pr)) {
      const policy = decisionsFor(settings)[decision.purpose];
      if (!policy?.roles.includes(decision.role)) continue;
      for (const scope of decision.scope) {
        const key = JSON.stringify([decision.purpose, decision.role, scope]);
        if (seen.has(key)) continue;
        seen.add(key);
        const selected = roleDecision(settings, state, decision.purpose, scope, decision.role, pull.head.sha, pull.base?.sha);
        for (const id of selected.retainedIds) carried.add(id);
      }
    }
  }
  return { heads, carried };
}
