import { githubNumberSchema } from '../model/github-number.js';
import { z } from 'zod';
import type { FactoryConfig } from '../config/config.js';
import * as observation from '../pr/pr-observation.js';
import { issueProtocolState } from '../publication/github-issue-records.js';
import { alias } from './message-alias.js';
import { VerbRefusal } from '../model/verb-refusal.js';

const issueSchema = z.object({ number: githubNumberSchema, html_url: z.string(), body: z.string().nullable(), pull_request: z.unknown().optional() });

/** Resolve public labels from canonical assignments, never from message text or session spelling. */
export function sessionAlias(config: FactoryConfig, role: string, session: string) {

  const settings = config.githubReadiness;
  if (!settings) return alias(config, role);
  const issues = observation.githubPages(`repos/${settings.repository}/issues?state=open`, issueSchema);
  const matched = issues.filter(issue => issue.pull_request === undefined).flatMap(issue => {
    const state = issueProtocolState({ ...settings, installation: config }, issue);
    return [state?.assignment, ...state?.decisionAssignments ?? []]
      .filter(assignment => assignment?.active && assignment.role === role && assignment.sessionId === session)
      .map(assignment => assignment!.owner);
  });
  if (matched.length > 1) throw new VerbRefusal('Multiple active assignments for this role/session; reconcile sender identity before notifying');
  return alias(config, role, matched[0]);
}
