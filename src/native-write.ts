import { repositoryAlias } from './repository-alias.js';
import { z } from 'zod';
import { githubGraphqlRequest } from './github-graphql.js';
import { readNativeIssue } from './native-read.js';
import type { NativeOperation, NativePlan } from './native-plan.js';
import { nativeTarget } from './native-plan.js';
import { nativeCost } from './native-schema.js';
import type { NativeIssue } from './native-schema.js';
import { VerbRefusal } from './verb-refusal.js';

/** Every operation is independently observable; acknowledgements alone never mark completion. */
export function nativeOperationState(issue: NativeIssue, operation: NativeOperation) {
  const current = operationValue(issue, operation);
  if (current === operation.to) return 'done';
  if (operation.kind !== 'dependency' && current !== operation.from) throw new VerbRefusal('Native metadata changed since planning; reconcile before retry');
  return 'pending';
}

function operationValue(issue: NativeIssue, operation: NativeOperation) {
  if (issue.id !== operation.issue) throw new VerbRefusal('Native operation issue identity mismatch');
  if (operation.kind === 'dependency') {
    const edge = operation.to ?? operation.from;
    return issue.blockedBy.nodes.some(item => item.id === edge) ? edge : null;
  }
  return operation.kind === 'parent' ? issue.parent?.id ?? null : operation.kind === 'type' ? issue.issueType?.id ?? null : issue.issueFieldValues.nodes.find(item => item.field?.id === operation.field)?.optionId ?? null;
}

function mutation(operation: NativeOperation) {
  const id = JSON.stringify(operation.issue);
  const target = JSON.stringify(operation.to);
  if (operation.kind === 'type') return `updateIssue(input:{id:${id},issueTypeId:${target}})`;
  if (operation.kind === 'priority') {
    const value = operation.to === null ? 'delete:true' : `singleSelectOptionId:${target}`;
    return `setIssueFieldValue(input:{issueId:${id},issueFields:[{fieldId:${JSON.stringify(operation.field)},${value}}]})`;
  }
  if (operation.kind === 'parent') return operation.to === null
    ? `removeSubIssue(input:{issueId:${JSON.stringify(operation.from)},subIssueId:${id}})`
    : `addSubIssue(input:{issueId:${target},subIssueId:${id},replaceParent:false})`;
  const method = operation.to === null ? 'removeBlockedBy' : 'addBlockedBy';
  return `${method}(input:{issueId:${id},blockingIssueId:${JSON.stringify(operation.to ?? operation.from)}})`;
}

/** Caller persists the complete plan/intent before entry; explicit retry observes before writing. */
export function applyNativeOperation(repository: string, number: number, operation: NativeOperation) {
  if ((operation.kind === 'parent' || operation.kind === 'dependency') && (operation.from === null) === (operation.to === null)) throw new VerbRefusal('Invalid native relation transition');
  if (nativeOperationState(readNativeIssue(repository, number), operation) === 'done') return false;
  requireLocalPeer(repository, operation);
  const query = `mutation{change:${mutation(operation)}{clientMutationId}}`;
  z.object({ change: z.object({ clientMutationId: z.string().nullable() }) }).parse(githubGraphqlRequest(query, {}));
  if (nativeOperationState(readNativeIssue(repository, number), operation) !== 'done') throw new VerbRefusal('Native mutation readback mismatch; explicitly retry the same command');
  return true;
}

function requireLocalPeer(repository: string, operation: NativeOperation) {
  if (operation.kind !== 'parent' && operation.kind !== 'dependency') return;
  const id = operation.to ?? operation.from!;
  const query = 'query NativePeerScope($id:ID!){node(id:$id){... on Issue{id repository{nameWithOwner}}} rateLimit{cost remaining resetAt}}';
  const response = z.object({ node: z.object({ id: z.literal(id), repository: z.object({ nameWithOwner: z.string() }) }), rateLimit: nativeCost }).safeParse(githubGraphqlRequest(query, { id }));
  if (!response.success || repositoryAlias(response.data.node.repository.nameWithOwner).toLowerCase() !== repositoryAlias(repository).toLowerCase()) throw new VerbRefusal('Native relation target outside the configured repository or unavailable; reconcile explicitly');
}

/** The persisted plan is the retry source. Completed final states supersede intermediate edge removals. */
export function publishNativeBatch(plan: NativePlan, rollback = false) {
  const operations = batchOperations(plan, rollback);
  const completed = new Set([...finalOperations(operations)].filter(([, operation]) => operationValue(observeTarget(plan, operation), operation) === operation.to).map(([key]) => key));
  for (const operation of operations) {
    if (completed.has(operationKey(operation))) continue;
    const target = mutationTarget(plan, operation);
    applyNativeOperation(target.repository, target.number, operation);
  }
  verifyNativeBatch(plan, rollback);
}

export function verifyNativeBatch(plan: NativePlan, rollback = false) {
  for (const operation of finalOperations(batchOperations(plan, rollback)).values()) {
    if (nativeOperationState(observeTarget(plan, operation), operation) !== 'done') throw new VerbRefusal('Native verification failed; reconcile before cleanup');
  }
}

function batchOperations(plan: NativePlan, rollback: boolean) { return rollback ? [...plan.operations].reverse().map(operation => ({ ...operation, from: operation.to, to: operation.from })) : plan.operations; }
function operationKey(operation: NativeOperation) { return `${operation.issue}/${operation.kind}/${operation.kind === 'dependency' ? operation.to ?? operation.from : operation.field ?? ''}`; }
function finalOperations(operations: NativeOperation[]) { return new Map(operations.map(operation => [operationKey(operation), operation])); }
function mutationTarget(plan: NativePlan, operation: NativeOperation) {
  const target = nativeTarget(plan, operation.issue);
  if (repositoryAlias(target.repository).toLowerCase() !== repositoryAlias(plan.repository).toLowerCase()) throw new VerbRefusal('Native mutation target outside configured repository');
  return target;
}
function observeTarget(plan: NativePlan, operation: NativeOperation) {
  const target = mutationTarget(plan, operation);
  return readNativeIssue(target.repository, target.number);
}
