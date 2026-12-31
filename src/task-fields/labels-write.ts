import { ensureLabel, targetedLabels } from '../pr/targeted-labels.js';
import { scopedLabel } from '../config/cooperative-labels.js';
import { requireIssueOwnership } from '../task/cooperative-ownership.js';
import { githubExec } from '../github/process.js';
import { github } from '../pr/observation.js';
import { nativeOperationState, nativeOperationValue } from '../native/write.js';
import { nativeTarget, type NativeOperation, type NativePlan } from '../native/plan.js';
import { assertNativeIdentity } from '../native/read.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { labelsIssueSchema, labelsReadIssue, labelsRelationIdentity, labelsRelations } from './labels-read.js';
import { issueProtocolState } from '../publication/github-issue-records.js';
import { saveIssueFacts } from '../publication/installation-issue-state.js';

type Storage = Parameters<typeof issueProtocolState>[0];

/** Persisted operations are retried by observing their intended final value first. */
export function labelsPublishBatch(plan: NativePlan, storage?: Storage) {
  const final = new Map(plan.operations.map(operation => [operationKey(operation), operation]));
  const done = completedOperations(plan, final, storage);
  for (const operation of plan.operations) {
    if (done.has(operationKey(operation))) continue;
    if (nativeOperationState(observe(plan, operation, storage), operation) === 'done') continue;
    apply(plan, operation, storage);
    if (nativeOperationState(observe(plan, operation, storage), operation) !== 'done') throw new VerbRefusal('Labels mutation readback mismatch; retry the same command');
  }
}

function completedOperations(plan: NativePlan, final: Map<string, NativeOperation>, storage?: Storage) {
  const observed = new Map<string, ReturnType<typeof observe>>();
  const done = new Set<string>();
  for (const [key, operation] of final) {
    let current = observed.get(operation.issue);
    if (!current) {
      current = observe(plan, operation, storage);
      observed.set(operation.issue, current);
    }
    if (nativeOperationValue(current, operation) === operation.to) done.add(key);
  }
  return done;
}

function operationKey(operation: NativeOperation) {
  return `${operation.issue}/${operation.kind}/${operation.kind === 'dependency' ? operation.to ?? operation.from : ''}`;
}
function target(plan: NativePlan, id: string) {
  const value = nativeTarget(plan, id);
  if (value.repository.toLowerCase() !== plan.repository.toLowerCase()) throw new VerbRefusal('Labels relation outside configured repository');
  return value;
}
function observe(plan: NativePlan, operation: NativeOperation, storage?: Storage) {
  const value = target(plan, operation.issue);
  return labelsReadIssue(value.repository, value.number, storage);
}
function apply(plan: NativePlan, operation: NativeOperation, storage?: Storage) {
  const value = target(plan, operation.issue);
  const endpoint = `repos/${value.repository}/issues/${value.number}`;
  const current = labelsIssueSchema.parse(github(endpoint));
  const policy = storage?.installation?.policy;
  const ownedLabels = policy && requireIssueOwnership(policy, value.repository, value.number);
  if (operation.kind === 'type' || operation.kind === 'priority') {
    if (ownedLabels) return applyScopedField(value, operation, policy!.labelPrefix!, ownedLabels);
    const payload: { labels: string[] } = { labels: [] };
    const prefix = `${operation.kind}:`;
    payload.labels = current.labels.map(label => label.name).filter(name => !name.startsWith(prefix));
    if (operation.to) {
      ensureLabel(value.repository, operation.to);
      payload.labels.push(operation.to);
    }
    githubExec('gh', ['api', endpoint, '--method', 'PATCH', '--input', '-'], { encoding: 'utf8', input: JSON.stringify(payload) });
  } else {
    applyRelation(plan, operation, current, storage);
  }
}

function applyScopedField(value: ReturnType<typeof target>, operation: NativeOperation, namespace: string, ownedLabels: { name: string }[]) {
  const prefix = scopedLabel(namespace, operation.kind + ':');
  const label = operation.to ? scopedLabel(namespace, operation.to) : undefined;
  const currentNames = ownedLabels.map(row => row.name);
  const remove = currentNames.filter(name => name.toLowerCase().startsWith(prefix.toLowerCase()) && name.toLowerCase() !== label?.toLowerCase());
  const add = label && !currentNames.some(name => name.toLowerCase() === label.toLowerCase()) ? [label] : [];
  if (add.length) ensureLabel(value.repository, ...add);
  targetedLabels(value.repository, value.number, add, remove);
}

function applyRelation(plan: NativePlan, operation: NativeOperation, current: ReturnType<typeof labelsIssueSchema.parse>, storage?: Storage) {
  const body = current.body ?? '';
  const before = issueProtocolState(storage ?? {}, current);
  const state = structuredClone(before);
  if (!state) throw new VerbRefusal('Labels relations require managed task metadata');
  const relations = labelsRelations(body, current.html_url, storage);
  const peerId = operation.to ?? operation.from!;
  const peerTarget = target(plan, peerId);
  const peer = labelsReadIssue(peerTarget.repository, peerTarget.number, storage);
  assertNativeIdentity(plan.repository, peer.number, peer);
  if (peer.id !== peerId) throw new VerbRefusal('Labels relation target identity mismatch');
  const relation = labelsRelationIdentity.parse(peer);
  updateRelation(relations, operation, peerId, relation);
  state.taskFields = relations;
  const version = state.version++;
  state.updatedAt = new Date().toISOString();
  saveIssueFacts(state, version, storage?.installation);
}

function updateRelation(relations: ReturnType<typeof labelsRelations>, operation: NativeOperation, id: string, peer: ReturnType<typeof labelsRelationIdentity.parse>) {
  const target = operation.to ? peer : null;
  if (operation.kind === 'parent') {
    relations.parent = target;
    return;
  }
  relations.blockedBy = relations.blockedBy.filter(reference => reference.id !== id);
  if (target) relations.blockedBy.push(target);
}

export function requireLabelsPublication(before: { labels: { name: string }[] }, after: { body: string; labels: { name: string }[] }, expectedBody: string, number: number, scope?: string) {
  const unrelated = (labels: { name: string }[]) => labels.map(label => label.name).filter(name => unrelatedLabel(name, scope)).sort();
  const previous = unrelated(before.labels);
  const current = unrelated(after.labels);
  const changed = scope ? previous.some(name => !current.includes(name)) : JSON.stringify(previous) !== JSON.stringify(current);
  const changes = [
    ...(expectedBody !== after.body ? ['body'] : []),
    ...(changed ? ['unrelated labels'] : []),
  ];
  if (changes.length) throw new VerbRefusal(`Issue #${number} changed during labels publication (${changes.join(' and ')}); inspect before retry`);
}

function unrelatedLabel(name: string, prefix: string | undefined) {
  if (prefix && !name.toLowerCase().startsWith(prefix.toLowerCase())) return true;
  const suffix = prefix ? name.slice(prefix.length).toLowerCase() : name;
  return !/^(type|priority):/.test(suffix);
}
