import { lintOwnedQuery } from './graphql-query-policy.js';
import { parse, Kind, valueFromASTUntyped } from 'graphql';
import { nativeTaskFixture, catalogFixture, nativePage, nativeRate } from './native-fixture.js';
import type { NativeIssue, NativeReference } from '../../src/native/native-schema.js';

/** Explicit fake server facts. Bodies and labels never define native metadata. */
export function nativeGithubFixture(repository: string, state: (number: number) => string | undefined = () => undefined) {
  const issues = new Map<number, NativeIssue>();
  const catalog = catalogFixture();
  catalog.field.options.push({ id: 'custom', name: 'Custom' });
  catalog.types.push({ id: 'feature', name: 'Feature', isEnabled: true });
  const add = (number: number) => {
    const issue = nativeTaskFixture(number, repository); issue.url = `https://github.com/${repository}/issues/${number}`; issue.issueType = { id: 'task', name: 'Task' };
    issues.set(number, issue); return issue;
  };
  const project = (issue: NativeIssue) => ({ ...issue, state: state(issue.number) === 'closed' ? 'CLOSED' : issue.state,
    parent: issue.parent && projectReference(repository, issue.parent, state), subIssues: { ...issue.subIssues, nodes: issue.subIssues.nodes.map(reference => projectReference(repository, reference, state)) },
    blockedBy: { ...issue.blockedBy, nodes: issue.blockedBy.nodes.map(reference => projectReference(repository, reference, state)) },
    blocking: { ...issue.blocking, nodes: issue.blocking.nodes.map(reference => projectReference(repository, reference, state)) } });
  const respond = (query: string, variables: Record<string, string> = {}): object => {
    lintOwnedQuery(query);
    if (query.includes('organization(')) return { organization: { issueFields: { nodes: [{ __typename: 'IssueFieldSingleSelect', id: catalog.field.id, name: 'Priority', options: catalog.field.options }], pageInfo: nativePage }, issueTypes: { nodes: catalog.types, pageInfo: nativePage } }, rateLimit: nativeRate };
    if (query.startsWith('mutation')) { mutateNative(query, variables, issues, catalog); return { change: { clientMutationId: null } }; }
    if (query.includes('node(id:')) return { node: { ...project([...issues.values()].find(issue => issue.id === variables.id)!), repository: { nameWithOwner: repository } }, rateLimit: nativeRate };
    const number = Number(/issue\(number:(\d+)\)/.exec(query)?.[1]);
    if (number) return { repository: { issue: issues.has(number) ? project(issues.get(number)!) : null }, rateLimit: nativeRate };
    return { repository: { issues: { nodes: [...issues.values()].map(project).filter(issue => issue.state === 'OPEN'), pageInfo: nativePage } }, rateLimit: nativeRate };
  };
  return { issues, catalog, add, respond };
}

function projectReference(repository: string, reference: NativeReference, state: (number: number) => string | undefined) {
  return { id: reference.id, number: reference.number, url: reference.url,
    state: reference.url === `https://github.com/${repository}/issues/${reference.number}` && state(reference.number) === 'closed' ? 'CLOSED' : reference.state };
}

function mutateNative(query: string, variables: Record<string, string>, issues: Map<number, NativeIssue>, catalog: ReturnType<typeof catalogFixture>) {
  const definition = parse(query).definitions[0];
  if (definition.kind !== Kind.OPERATION_DEFINITION) throw new Error('Expected native operation');
  const field = definition.selectionSet.selections[0];
  if (field.kind !== Kind.FIELD) throw new Error('Expected native field');
  const input = valueFromASTUntyped(field.arguments!.find(arg => arg.name.value === 'input')!.value, variables) as { id: string; issueId: string; issueTypeId: string | null; subIssueId: string; blockingIssueId: string; issueFields: { fieldId: string; singleSelectOptionId: string }[] };
  const byId = (id: string) => [...issues.values()].find(issue => issue.id === id)!;
  const issue = byId(input.id ?? input.issueId);
  if (field.name.value === 'updateIssue') { issue.issueType = catalog.types.find(type => type.id === input.issueTypeId) ?? null; return; }
  if (field.name.value === 'setIssueFieldValue') {
    const value = input.issueFields[0]; const option = catalog.field.options.find(option => option.id === value.singleSelectOptionId);
    issue.issueFieldValues.nodes = option ? [{ __typename: 'IssueFieldSingleSelectValue', field: { id: value.fieldId, name: 'Priority' }, optionId: option.id, value: option.name }] : []; return;
  }
  if (field.name.value.includes('SubIssue')) {
    const child = byId(input.subIssueId);
    child.parent = field.name.value === 'addSubIssue' ? issue : null; return;
  }
  const peer = byId(input.blockingIssueId);
  issue.blockedBy.nodes = issue.blockedBy.nodes.filter(reference => reference.id !== peer.id);
  peer.blocking.nodes = peer.blocking.nodes.filter(reference => reference.id !== issue.id);
  if (!(field.name.value === 'addBlockedBy')) {
    return;
  }

  issue.blockedBy.nodes.push(peer); peer.blocking.nodes.push(issue);
}
