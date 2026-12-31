import { scopedLabel } from '../config/cooperative-labels.js';
import { issueOwnedByPrefix } from '../task/cooperative-ownership.js';
import { z } from 'zod';
import { github, githubPages } from '../pr/observation.js';
import { issueProtocolState } from '../publication/github-issue-records.js';
import { nativeIssueSchema, nativeReference, type NativeIssue } from '../native/schema.js';
import { assertNativeIdentity } from '../native/read.js';
import { VerbRefusal } from '../model/verb-refusal.js';

export const labelsIssueSchema = z.object({ node_id: z.string(), number: z.number(), html_url: z.string(), state: z.enum(['open', 'closed']), body: z.string().nullable(), labels: z.array(z.object({ name: z.string() })), pull_request: z.unknown().optional() });
export const labelsRelationIdentity = nativeReference.omit({ state: true });
const relationsSchema = z.object({ parent: labelsRelationIdentity.nullable().default(null), blockedBy: z.array(labelsRelationIdentity).default([]) });
export const labelsFieldId = 'labels:priority';

type Storage = Parameters<typeof issueProtocolState>[0];

export function labelsRelations(body: string, url: string, storage?: Storage) {
  const state = issueProtocolState(storage ?? {}, { body, html_url: url });
  return relationsSchema.parse(state?.taskFields ?? {});
}

export function labelsInventory(repository: string) {
  return githubPages(`repos/${repository}/issues?state=all`, labelsIssueSchema).filter(issue => !issue.pull_request);
}

/** Relationship identities are persisted; their open/closed state is always observed afresh. */
export function labelsReadIssue(repository: string, number: number, storage?: Storage, explainAdmission = false): NativeIssue {
  return labelsReadIssueWithInventory(repository, number, storage, explainAdmission).issue;
}

export function labelsReadIssueWithInventory(repository: string, number: number, storage?: Storage, explainAdmission = false) {
  const source = labelsIssueSchema.parse(github(`repos/${repository}/issues/${number}`));
  assertNativeIdentity(repository, number, { number: source.number, url: source.html_url });
  if (source.pull_request) throw new VerbRefusal('A pull request is not a labels task');
  const reference = (item: z.infer<typeof labelsIssueSchema>) => ({ id: item.node_id, number: item.number, url: item.html_url, state: item.state === 'open' ? 'OPEN' as const : 'CLOSED' as const });
  const refresh = (ref: z.infer<typeof labelsRelationIdentity>) => {
    assertNativeIdentity(repository, ref.number, ref);
    const peer = labelsIssueSchema.parse(github(`repos/${repository}/issues/${ref.number}`));
    assertNativeIdentity(repository, ref.number, { number: peer.number, url: peer.html_url });
    if (peer.node_id !== ref.id || peer.pull_request) throw new VerbRefusal('Labels dependency identity changed');
    return reference(peer);
  };
  const stored = (item: z.infer<typeof labelsIssueSchema>) => labelsRelations(item.body ?? '', item.html_url, storage);
  const relations = stored(source);
  const inventory = labelsInventory(repository);
  const policy = storage?.installation?.policy;
  const owned = policy?.labelPrefix ? inventory.filter(item => issueOwnedByPrefix(policy, item.labels)) : inventory;
  const indexed = owned.map(item => ({ item, relations: stored(item) }));
  const inverse = indexed.filter(row => row.relations.blockedBy.some(ref => ref.id === source.node_id)).map(row => row.item);
  const children = indexed.filter(row => row.relations.parent?.id === source.node_id).map(row => row.item);
  const priority = labelsPriority(source, policy?.labelPrefix);
  const type = singleLabel(source.labels, scopedLabel(policy?.labelPrefix, 'type:'), explainAdmission, Boolean(policy?.labelPrefix));
  const dependencies = observeDependencies(relations.blockedBy, refresh, explainAdmission);
  const connection = (nodes: unknown[]) => ({ nodes, pageInfo: { hasNextPage: false, endCursor: null } });
  const issue = nativeIssueSchema.parse({ ...reference(source), parent: relations.parent && refresh(relations.parent), issueType: type && { id: `type:${type}`, name: type },
    blockedBy: { nodes: dependencies.nodes, pageInfo: { hasNextPage: !dependencies.complete, endCursor: null } }, blocking: connection(inverse.map(reference)), subIssues: connection(children.map(reference)),
    issueFieldValues: connection(priority ? [{ __typename: 'IssueFieldSingleSelectValue', field: { id: labelsFieldId, name: 'Priority' }, optionId: `priority:${priority}`, value: priority }] : []) });
  return { issue, inventory: owned };
}

function observeDependencies<T>(references: z.infer<typeof labelsRelationIdentity>[], read: (reference: z.infer<typeof labelsRelationIdentity>) => T, explainAdmission: boolean) {
  const nodes: T[] = [];
  let complete = true;
  for (const reference of references) {
    try {
      nodes.push(read(reference));
    } catch (error) {
      if (!explainAdmission) throw error;
      complete = false;
    }
  }
  return { nodes, complete };
}

export function labelsPriority(source: Pick<z.infer<typeof labelsIssueSchema>, 'labels'>, prefix?: string) {
  return singleLabel(source.labels, scopedLabel(prefix, 'priority:'), false, Boolean(prefix));
}

function singleLabel(labels: { name: string }[], prefix: string, explainAdmission = false, fold = false) {
  const startsWith = (name: string) => fold ? name.toLowerCase().startsWith(prefix.toLowerCase()) : name.startsWith(prefix);
  const names = labels.filter(label => startsWith(label.name)).map(label => label.name.slice(prefix.length));
  if (names.length > 1 || names.some(name => !name)) {
    if (explainAdmission) return null;
    throw new VerbRefusal(`Ambiguous or empty ${prefix} labels`);
  }
  return names[0] ?? null;
}
