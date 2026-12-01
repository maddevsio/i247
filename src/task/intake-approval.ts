import type { FactoryConfig } from '../config/config.js';
import { z } from 'zod';
import { TaskAdmissionBlocked } from '../model/verb-refusal.js';
import { requirements } from '../publication/github-requirements.js';

type Contract = NonNullable<FactoryConfig['githubReadiness']>;
type IntakePolicy = Pick<Contract, 'intakeApprovals' | 'taskSections'>;
type IntakeIssue = { number: number; body: string };

const restAuthorFields = { node_id: z.string().optional(), type: z.string().optional() };
export const intakeRestAuthor = z.object(restAuthorFields).nullish().transform(githubAuthorId);

export function githubAuthorId(user?: { node_id?: string; type?: string } | null) {
  return user?.type === 'User' ? user.node_id : undefined;
}

function currentScope(policy: IntakePolicy, issue: IntakeIssue): string | null {
  try {
    return requirements(issue.body, policy.taskSections).hash;
  } catch {
    return null;
  }
}

export function intakeStatus(policy: IntakePolicy, issue: IntakeIssue, authorId?: string) {
  const requirements = currentScope(policy, issue);
  const approval = policy.intakeApprovals?.[issue.number];
  const trusted = !!authorId && approval?.authorId === authorId;
  const knownProvenance = trusted ? 'trusted' : 'external';
  const provenance = authorId ? knownProvenance : 'unknown';
  const approved = provenance === 'trusted' && requirements === approval?.requirements;
  return { authorId: authorId ?? null, requirements, provenance, approved };
}

export function requireIntakeApproval(policy: IntakePolicy, issue: IntakeIssue, authorId?: string): string {
  const status = intakeStatus(policy, issue, authorId);
  const scope = status.approved && status.requirements;
  if (!scope) throw new TaskAdmissionBlocked('Trusted intake approval is missing or the approved requirements changed. Route this issue to a maintainer for intake triage.');
  return scope;
}
