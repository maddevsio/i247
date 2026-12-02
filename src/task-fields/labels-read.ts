import { z } from 'zod';
import { github, githubPages } from '../pr/observation.js';
import { readStoredBodyState } from '../publication/github-body.js';
import { nativeIssueSchema, nativeReference, type NativeIssue } from '../native/schema.js';
import { assertNativeIdentity } from '../native/read.js';
import { VerbRefusal } from '../model/verb-refusal.js';

export const labelsIssueSchema = z.object({ node_id: z.string(), number: z.number(), html_url: z.string(), state: z.enum(['open', 'closed']), body: z.string().nullable(), labels: z.array(z.object({ name: z.string() })), pull_request: z.unknown().optional() });
const relationsSchema = z.object({ parent: nativeReference.nullable().default(null), blockedBy: z.array(nativeReference).default([]) });
export const labelsFieldId = 'labels:priority';

export function labelsRelations(body: string, url: string) {
  return relationsSchema.parse(readStoredBodyState(body, url)?.taskFields ?? {});
}

export function labelsInventory(repository: string) {
  return githubPages(`repos/${repository}/issues?state=all`, labelsIssueSchema).filter(issue => !issue.pull_request);
}

/** Relationship identities are persisted; their open/closed state is always observed afresh. */
export function labelsReadIssue(repository: string, number: number): NativeIssue {
  return labelsReadIssueWithInventory(repository, number).issue;
}

export function labelsReadIssueWithInventory(repository: string, number: number) {
  const source = labelsIssueSchema.parse(github(`repos/${repository}/issues/${number}`));
  assertNativeIdentity(repository, number, { number: source.number, url: source.html_url });
  if (source.pull_request) throw new VerbRefusal('A pull request is not a labels task');
  const reference = (item: z.infer<typeof labelsIssueSchema>) => ({ id: item.node_id, number: item.number, url: item.html_url, state: item.state === 'open' ? 'OPEN' as const : 'CLOSED' as const });
  const relations = labelsRelations(source.body ?? '', source.html_url);
  const inventory = labelsInventory(repository);
  const inverse = inventory.filter(item => labelsRelations(item.body ?? '', item.html_url).blockedBy.some(ref => ref.id === source.node_id));
  const children = inventory.filter(item => labelsRelations(item.body ?? '', item.html_url).parent?.id === source.node_id);
  const priority = labelsPriority(source);
  const type = singleLabel(source.labels, 'type:');
  const connection = (nodes: unknown[]) => ({ nodes, pageInfo: { hasNextPage: false, endCursor: null } });
  const issue = nativeIssueSchema.parse({ ...reference(source), parent: relations.parent && refreshLabelRelation(repository, relations.parent), issueType: type && { id: `type:${type}`, name: type },
    blockedBy: connection(relations.blockedBy.map(ref => refreshLabelRelation(repository, ref))), blocking: connection(inverse.map(reference)), subIssues: connection(children.map(reference)),
    issueFieldValues: connection(priority ? [{ __typename: 'IssueFieldSingleSelectValue', field: { id: labelsFieldId, name: 'Priority' }, optionId: `priority:${priority}`, value: priority }] : []) });
  return { issue, inventory };
}

function refreshLabelRelation(repository: string, ref: z.infer<typeof nativeReference>) {
  assertNativeIdentity(repository, ref.number, ref);
  const peer = labelsIssueSchema.parse(github(`repos/${repository}/issues/${ref.number}`));
  assertNativeIdentity(repository, ref.number, { number: peer.number, url: peer.html_url });
  if (peer.node_id !== ref.id || peer.pull_request) throw new VerbRefusal('Labels dependency identity changed');
  return { ...ref, state: peer.state === 'open' ? 'OPEN' as const : 'CLOSED' as const };
}

/** READY and assignment use current dependency state without loading the repository inventory. */
export function labelsDependenciesClosed(repository: string, body: string, url: string): boolean {
  return labelsRelations(body, url).blockedBy.every(ref => refreshLabelRelation(repository, ref).state === 'CLOSED');
}

export function labelsPriority(source: Pick<z.infer<typeof labelsIssueSchema>, 'labels'>) {
  return singleLabel(source.labels, 'priority:');
}

function singleLabel(labels: { name: string }[], prefix: string) {
  const names = labels.filter(label => label.name.startsWith(prefix)).map(label => label.name.slice(prefix.length));
  if (names.length > 1 || names.some(name => !name)) throw new VerbRefusal(`Ambiguous or empty ${prefix} labels`);
  return names[0] ?? null;
}
