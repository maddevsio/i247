import { appLogin } from '../github/accounting.js';
import { github } from '../pr/observation.js';
import type { FactoryConfig } from '../config/config.js';
import { z } from 'zod';
import { githubGraphqlRequest } from '../github/graphql.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { requirements } from '../publication/github-requirements.js';
import { taskLabelEqual } from '../config/policy.js';

type Contract = NonNullable<FactoryConfig['githubReadiness']>;
type IntakePolicy = Pick<Contract, 'repository' | 'trustedApprovers' | 'taskSections'>;
type IntakeIssue = { number: number; body: string };

const query = `query($owner:String!,$name:String!,$issue:Int!,$before:String){
  repository(owner:$owner,name:$name){issue(number:$issue){body state lastEditedAt
    timelineItems(last:25,before:$before,itemTypes:[LABELED_EVENT,UNLABELED_EVENT]){
      pageInfo{hasPreviousPage startCursor}
      nodes{__typename ... on LabeledEvent{createdAt label{name} actor{... on User{login}}}
        ... on UnlabeledEvent{createdAt label{name}}}
    }
  }} rateLimit{cost remaining resetAt}
}`;
const userSchema = z.object({ login: z.string() });
const response = z.object({ repository: z.object({ issue: z.object({
  body: z.string(), state: z.enum(['OPEN', 'CLOSED']), lastEditedAt: z.iso.datetime().nullable(),
  timelineItems: z.object({
    pageInfo: z.object({ hasPreviousPage: z.boolean(), startCursor: z.string().nullable() }),
    nodes: z.array(z.object({ __typename: z.enum(['LabeledEvent', 'UnlabeledEvent']), createdAt: z.iso.datetime(), label: z.object({ name: z.string() }),
      actor: z.object({ login: z.string().optional() }).nullable().optional() }).nullable()),
  }),
}) }) });

function latestReady(policy: IntakePolicy, issue: IntakeIssue, label: string) {
  const [owner, name] = policy.repository.split('/');
  let before: string | undefined;
  do {
    const observed = response.parse(githubGraphqlRequest(query, { owner, name, issue: issue.number, ...(before && { before }) })).repository.issue;
    if (observed.state !== 'OPEN' || observed.body !== issue.body) return null;
    const { nodes, pageInfo } = observed.timelineItems;
    const event = nodes.findLast(node => node && taskLabelEqual(node.label.name, label));
    if (event) {
      const login = event.__typename === 'LabeledEvent' ? event.actor?.login : undefined;
      return login ? { login, current: !observed.lastEditedAt || Date.parse(event.createdAt) > Date.parse(observed.lastEditedAt) } : null;
    }
    before = pageInfo.hasPreviousPage && pageInfo.startCursor && pageInfo.startCursor !== before ? pageInfo.startCursor : undefined;
  } while (before);
  return null;
}

export function intakeStatus(policy: IntakePolicy, issue: IntakeIssue, readyLabel: string, hasReady: boolean) {
  let scope = null;
  try {
    scope = requirements(issue.body, policy.taskSections).hash;
  } catch {
    // Incomplete requirements cannot produce an assignment snapshot.
  }
  const event = hasReady && scope && policy.trustedApprovers ? latestReady(policy, issue, readyLabel) : null;
  const trusted = Boolean(event && policy.trustedApprovers?.some(login => login.toLowerCase() === event.login.toLowerCase()));
  const knownProvenance = trusted ? 'trusted' : 'external';
  const provenance = event ? knownProvenance : 'unknown';
  const reason = readinessRefusal(hasReady, scope, policy.trustedApprovers, event, trusted, readyLabel);
  return { authorId: event?.login ?? null, requirements: scope, provenance, approved: reason === null, reason };
}

function readinessRefusal(hasReady: boolean, scope: string | null, approvers: string[] | undefined,
  event: ReturnType<typeof latestReady>, trusted: boolean, label: string) {
  if (!hasReady) return `Missing READY label ${label}.`;
  if (!scope) return 'The issue has no valid requirements snapshot.';
  if (!approvers) return null;
  if (!event) return `GitHub could not confirm the last application of ${label}.`;
  if (!trusted) return `The last application of ${label} was by untrusted GitHub user ${event.login}.`;
  if (!event.current) return `Ask a trusted maintainer to reapply ${label} after the latest issue edit.`;
  return null;
}

export function requireIntakeApproval(policy: IntakePolicy, issue: IntakeIssue, label: string): string {
  const status = intakeStatus(policy, issue, label, true);
  if (status.reason !== null) throw new VerbRefusal(status.reason);
  return status.requirements!;
}

/** Called with the ordinary gh identity before any READY mutation. */
export function requireReadyWriter(policy: Pick<IntakePolicy, 'trustedApprovers'>) {
  if (!policy.trustedApprovers) return;
  const login = appLogin() ?? userSchema.parse(github('user')).login;
  if (!policy.trustedApprovers.some(approver => approver.toLowerCase() === login.toLowerCase())) {
    throw new VerbRefusal('READY requires a trusted GitHub approver using gh');
  }
}
