import { z } from 'zod';
import type { FactoryConfig } from '../config/config.js';
import { githubGraphqlRequest } from '../github/graphql.js';
import { githubCompleteConnection, githubConnection } from '../github/graphql-pagination.js';
import { assertNativeIdentity } from '../native/read.js';
import { nativeReference } from '../native/schema.js';
import { readStoredBodyState } from '../publication/github-body.js';
import { labelsDependenciesClosed, labelsRelations } from '../task-fields/labels-read.js';
import { admissionRefusal, queueAdmissionLabels } from '../task/state.js';
import { taskLabelEqual } from '../config/policy.js';
import { intakeStatus } from '../task/intake-approval.js';

// One server-filtered READY page. Labels mode verifies referenced dependencies with separate issue reads.
const readyQuery = (native: boolean) => `query($owner:String!,$name:String!,$ready:String!,$active:String!,$cursor:String){
 repository(owner:$owner,name:$name){issues(first:20,after:$cursor,states:OPEN,labels:[$ready],orderBy:{field:UPDATED_AT,direction:DESC}){
 pageInfo{hasNextPage endCursor} nodes{number url body ${native ? 'issueType{id}' : ''}
 labels(first:20){pageInfo{hasNextPage} nodes{name}}
 ${native ? 'blockedBy(first:10){pageInfo{hasNextPage} nodes{id number url state}}' : ''}
 }}
 activeLabel:label(name:$active){id}
 active:issues(first:20,states:OPEN,labels:[$active]){pageInfo{hasNextPage} nodes{number}}
 } rateLimit{cost remaining resetAt}}`;

const readyFields = z.object({
  number: z.int().positive(), url: z.url(), body: z.string(),
  labels: githubCompleteConnection(z.object({ name: z.string() })),
});
const node = readyFields.extend({
  issueType: z.object({ id: z.string() }).nullable(), blockedBy: githubConnection(nativeReference),
});
const labelsNode = readyFields.transform(issue => ({
  ...issue, issueType: null, blockedBy: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } },
}));
const pageFields = z.object({
  activeLabel: z.object({ id: z.string() }).nullable(), active: githubConnection(z.object({ number: z.int().positive() })),
});
const response = z.object({ repository: pageFields.extend({ issues: githubConnection(node) }) });
const labelResponse = z.object({ repository: pageFields.extend({ issues: githubConnection(labelsNode) }) });

function canObserveQueue(config: FactoryConfig, queue: boolean | undefined) {
  // Older observation-only callers require exclusive authority because labels can lag.
  return queue || config.t3?.management?.exclusiveAssignmentAuthority === true;
}

type ReadyPage = { cursor: string | null; waiting: boolean; queue?: boolean };

export function observeReadyWork(config: FactoryConfig, active: ReadonlySet<number>, page: ReadyPage = { cursor: null, waiting: false }) {
  if (!canObserveQueue(config, page.queue)) return null;
  const contract = config.githubReadiness;
  const activeLabel = contract?.issueStateLabels?.['in-progress']?.name;
  const ceiling = config.tasks.maxActive;
  if (!contract || !activeLabel || ceiling === undefined || active.size >= ceiling) return null;
  const observed = readReadyPage(config, contract.repository, activeLabel, page);
  if (!observed.activeLabel || observed.active.pageInfo.hasNextPage) return null;
  const occupied = new Set([...active, ...observed.active.nodes.map(issue => issue.number)]);
  if (occupied.size >= ceiling && !page.queue) return null;
  return projectReadyPage(config, contract, observed, occupied, page.waiting, Boolean(page.queue));
}

function readReadyPage(config: FactoryConfig, repository: string, activeLabel: string, page: ReadyPage) {
  const [owner, name] = repository.split('/');
  const native = config.tasks.driver === 'native';
  return (native ? response : labelResponse).parse(githubGraphqlRequest(readyQuery(native), {
    owner, name, active: activeLabel, ...queueQueryOptions(config, page),
  })).repository;
}

function projectReadyPage(config: FactoryConfig, contract: NonNullable<FactoryConfig['githubReadiness']>,
  observed: z.infer<typeof response>['repository'], occupied: ReadonlySet<number>, waiting: boolean, observeLabels: boolean) {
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
    const ready = approved && readyState(config, issue, occupied, waiting, observeLabels);
    if (ready === null && observeLabels && config.tasks.driver === 'labels') unverified.push(issue.number);
    return [issue.number, ready] as const;
  });
  return { states, ...(triage.length ? { triage } : {}), ...(unverified.length ? { unverified } : {}), complete: !issues.pageInfo.hasNextPage, cursor: issues.pageInfo.endCursor, external: observed.active.nodes.map(issue => issue.number) };
}

function queueQueryOptions(config: FactoryConfig, page?: { cursor: string | null; waiting: boolean }): Record<string, string> {
  const ready = page?.waiting ? config.policy.taskWaitingLabel : config.policy.taskReadyLabel;
  return page?.cursor ? { ready, cursor: page.cursor } : { ready };
}

function readyState(config: FactoryConfig, issue: z.infer<typeof node>, active: ReadonlySet<number>, waiting: boolean, observeLabels: boolean) {
  const labels = issue.labels.nodes.map(label => label.name);
  if (active.has(issue.number) || admissionRefusal(waiting ? queueAdmissionLabels(labels, config.policy) : labels, config.policy)
    || readStoredBodyState(issue.body, issue.url)?.assignment?.active) return false;
  if (config.tasks.driver === 'labels') {
    const types = labels.filter(label => label.startsWith('type:'));
    if (types.length !== 1 || !types[0].slice('type:'.length)) return false;
    return labelDependencyState(config, issue, observeLabels);
  }
  if (!issue.issueType || issue.blockedBy.nodes.some(blocker => blocker.state === 'OPEN')) return false;
  return issue.blockedBy.pageInfo.hasNextPage ? null : true;
}

function labelDependencyState(config: FactoryConfig, issue: z.infer<typeof node>, observe: boolean) {
  try {
    if (!observe) return labelsRelations(issue.body, issue.url).blockedBy.length ? null : true;
    return labelsDependenciesClosed(config.githubReadiness!.repository, issue.body, issue.url);
  } catch {
    return null;
  }
}
