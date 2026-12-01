import { z } from 'zod';
import type { FactoryConfig } from '../config/config.js';
import { githubGraphqlRequest } from '../github/github-graphql.js';
import { githubCompleteConnection, githubConnection } from '../github/github-graphql-pagination.js';
import { assertNativeIdentity } from '../native/native-read.js';
import { nativeReference } from '../native/native-schema.js';
import { readStoredBodyState } from '../publication/github-body.js';
import { labelsRelations } from '../task-fields/labels-read.js';
import { admissionRefusal, queueAdmissionLabels } from '../task/task-state.js';
import { taskLabelEqual } from '../config/policy.js';
import { intakeStatus } from '../task/intake-approval.js';

// One server-filtered page, with no PR inventory, CI reads or per-issue requests.
const readyQuery = `query($owner:String!,$name:String!,$ready:String!,$active:String!,$cursor:String){
 repository(owner:$owner,name:$name){issues(first:20,after:$cursor,states:OPEN,labels:[$ready],orderBy:{field:UPDATED_AT,direction:DESC}){
 pageInfo{hasNextPage endCursor} nodes{number url body issueType{id}
 labels(first:20){pageInfo{hasNextPage} nodes{name}}
 blockedBy(first:10){pageInfo{hasNextPage} nodes{id number url state}}
 }}
 activeLabel:label(name:$active){id}
 active:issues(first:20,states:OPEN,labels:[$active]){pageInfo{hasNextPage} nodes{number}}
 } rateLimit{cost remaining resetAt}}`;

const node = z.object({
  number: z.int().positive(), url: z.url(), body: z.string(), issueType: z.object({ id: z.string() }).nullable(),
  labels: githubCompleteConnection(z.object({ name: z.string() })), blockedBy: githubConnection(nativeReference),
});
const response = z.object({ repository: z.object({
  issues: githubConnection(node), activeLabel: z.object({ id: z.string() }).nullable(), active: githubConnection(z.object({ number: z.int().positive() })),
}) });

function canObserveQueue(config: FactoryConfig, queue: boolean | undefined) {
  // Older observation-only callers require exclusive authority because labels can lag.
  return queue || config.t3?.management?.exclusiveAssignmentAuthority === true;
}

export function observeReadyWork(config: FactoryConfig, active: ReadonlySet<number>, page?: { cursor: string | null; waiting: boolean; queue?: boolean }) {
  if (!canObserveQueue(config, page?.queue)) return null;
  const contract = config.githubReadiness;
  const activeLabel = contract?.issueStateLabels?.['in-progress'].name;
  const ceiling = config.tasks.maxActive;
  if (!contract || !activeLabel || ceiling === undefined || active.size >= ceiling) return null;
  const repository = contract.repository;
  const [owner, name] = repository.split('/');
  const observed = response.parse(githubGraphqlRequest(readyQuery, {
    owner, name, active: activeLabel, ...queueQueryOptions(config, page),
  })).repository;
  if (!observed.activeLabel || observed.active.pageInfo.hasNextPage) return null;
  const occupied = new Set([...active, ...observed.active.nodes.map(issue => issue.number)]);
  if (occupied.size >= ceiling && !page?.queue) return null;
  return projectReadyPage(config, contract, observed, occupied, Boolean(page?.waiting));
}

function projectReadyPage(config: FactoryConfig, contract: NonNullable<FactoryConfig['githubReadiness']>,
  observed: z.infer<typeof response>['repository'], occupied: ReadonlySet<number>, waiting: boolean) {
  const issues = observed.issues;
  const triage: number[] = [];
  const unverified: number[] = [];
  const states = issues.nodes.map(issue => {
    assertNativeIdentity(contract.repository, issue.number, issue);
    const label = config.policy.taskReadyLabel;
    const hasReady = (!contract.trustedApprovers && waiting) || issue.labels.nodes.some(current => taskLabelEqual(current.name, label));
    if (occupied.has(issue.number)) return [issue.number, false] as const;
    let approved: boolean;
    try {
      ({ approved } = intakeStatus(contract, issue, label, Boolean(hasReady)));
    } catch {
      unverified.push(issue.number);
      return [issue.number, null] as const;
    }
    if (!approved) triage.push(issue.number);
    return [issue.number, approved && readyState(config, issue, occupied, waiting)] as const;
  });
  return { states, ...(triage.length ? { triage } : {}), ...(unverified.length ? { unverified } : {}), complete: !issues.pageInfo.hasNextPage, cursor: issues.pageInfo.endCursor, external: observed.active.nodes.map(issue => issue.number) };
}

function queueQueryOptions(config: FactoryConfig, page?: { cursor: string | null; waiting: boolean }): Record<string, string> {
  const ready = page?.waiting ? config.policy.taskWaitingLabel : config.policy.taskReadyLabel;
  return page?.cursor ? { ready, cursor: page.cursor } : { ready };
}

function readyState(config: FactoryConfig, issue: z.infer<typeof node>, active: ReadonlySet<number>, waiting: boolean) {
  const labels = issue.labels.nodes.map(label => label.name);
  if (active.has(issue.number) || admissionRefusal(waiting ? queueAdmissionLabels(labels, config.policy) : labels, config.policy)
    || readStoredBodyState(issue.body, issue.url)?.assignment?.active) return false;
  if (config.tasks.driver === 'labels') {
    const types = labels.filter(label => label.startsWith('type:'));
    if (types.length !== 1 || !types[0].slice('type:'.length)) return false;
    // Dependency state in a labels receipt is historical, so it cannot prove readiness.
    return labelsRelations(issue.body, issue.url).blockedBy.length ? null : true;
  }
  if (!issue.issueType || issue.blockedBy.nodes.some(blocker => blocker.state === 'OPEN')) return false;
  return issue.blockedBy.pageInfo.hasNextPage ? null : true;
}
