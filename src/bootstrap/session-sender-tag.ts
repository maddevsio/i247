import { z } from 'zod';
import type { FactoryConfig } from '../config/config.js';
import * as observation from '../pr/pr-observation.js';
import * as bodyState from '../publication/github-body.js';
import * as aliases from './agent-alias.js';
import { senderTag } from './sender-tag.js';
import { VerbRefusal } from '../model/verb-refusal.js';

const issueSchema = z.object({ number: z.number().int().positive(), html_url: z.string(), body: z.string().nullable(), pull_request: z.unknown().optional() });

/** Resolve public labels from canonical assignments, never from message text or session spelling. */
export function sessionSenderTag(config: FactoryConfig, project: string, role: string, session: string) {
  const settings = config.projects[project].githubReadiness;
  const issues = settings ? observation.githubPages(`repos/${settings.repository}/issues?state=open`, issueSchema) : [];
  const matched = issues.filter(issue => issue.pull_request === undefined).flatMap(issue => {
    const state = bodyState.readBodyState(issue.body ?? '', issue.html_url);
    return [state?.assignment, ...state?.decisionAssignments ?? []]
      .filter(assignment => assignment?.active && assignment.role === role && assignment.sessionId === session)
      .map(assignment => aliases.assignmentAlias(issue.number, assignment!));
  });
  if (matched.length > 1) throw new VerbRefusal('Multiple active assignments for this role/session; reconcile sender identity before notifying');
  return senderTag(config, project, role, matched[0]);
}
