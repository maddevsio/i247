import { githubExec } from '../github/github-process.js';
import { github } from '../pr/pr-observation.js';
import { readBodyState, replaceBodyState } from '../publication/github-body.js';
import { nativeOperationState, nativeOperationValue } from '../native/native-write.js';
import { nativeTarget, type NativeOperation, type NativePlan } from '../native/native-plan.js';
import { assertNativeIdentity } from '../native/native-read.js';
import { nativeReference } from '../native/native-schema.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { labelsIssueSchema, labelsReadIssue, labelsRelations } from './labels-read.js';
import { issueProtocolState, issueRecordGeneration, publishIssueRecord } from '../publication/github-issue-records.js';
import { transitionRecord } from '../publication/github-comment-record.js';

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
  const payload: { body?: string; labels?: string[] } = {};
  if (operation.kind === 'type' || operation.kind === 'priority') {
    const prefix = `${operation.kind}:`;
    payload.labels = current.labels.map(label => label.name).filter(name => !name.startsWith(prefix));
    if (operation.to) {
      ensureLabel(value.repository, operation.to);
      payload.labels.push(operation.to);
    }
  } else {
    const body = current.body ?? '';
    const generation = storage && issueRecordGeneration(body);
    const before = generation ? issueProtocolState(storage, current) : readBodyState(body, current.html_url);
    const state = structuredClone(before);
    if (!state) throw new VerbRefusal('Labels relations require managed task metadata');
    const relations = labelsRelations(body, current.html_url, storage);
    const peerId = operation.to ?? operation.from!;
    const peerTarget = target(plan, peerId);
    const peer = labelsReadIssue(peerTarget.repository, peerTarget.number, storage);
    assertNativeIdentity(plan.repository, peer.number, peer);
    if (peer.id !== peerId) throw new VerbRefusal('Labels relation target identity mismatch');
    const relation = generation ? nativeReference.parse(peer) : peer;
    updateRelation(relations, operation, peerId, relation);
    state.taskFields = relations;
    if (generation) {
      state.updatedAt = new Date().toISOString();
      const record = transitionRecord(before!, state, generation);
      if (record) publishIssueRecord(storage, record);
      return;
    }
    payload.body = replaceBodyState(body, state);
  }
  githubExec('gh', ['api', endpoint, '--method', 'PATCH', '--input', '-'], { encoding: 'utf8', input: JSON.stringify(payload) });
}

function updateRelation(relations: ReturnType<typeof labelsRelations>, operation: NativeOperation, id: string, peer: ReturnType<typeof nativeReference.parse>) {
  const target = operation.to ? peer : null;
  if (operation.kind === 'parent') {
    relations.parent = target;
    return;
  }
  relations.blockedBy = relations.blockedBy.filter(reference => reference.id !== id);
  if (target) relations.blockedBy.push(target);
}

export function ensureLabel(repository: string, ...names: string[]) {
  const rows = githubExec('gh', ['api', '--paginate', '--jq', '.[]', `repos/${repository}/labels?per_page=100`], { encoding: 'utf8' });
  const labels = new Set(rows.split('\n').filter(line => line.trim()).map(line => (JSON.parse(line) as { name: string }).name.toLowerCase()));
  for (const name of names) {
    const key = name.toLowerCase();
    if (labels.has(key)) continue;
    githubExec('gh', ['api', `repos/${repository}/labels`, '--method', 'POST', '--input', '-'], { encoding: 'utf8', input: JSON.stringify({ name, color: 'ededed' }) });
    labels.add(key);
  }
}

/** Keep caller-owned receipts while adopting only the driver's verified body/label changes. */
export function adoptLabelsPublication(before: { body: string; labels: { name: string }[] }, after: { body: string; labels: { name: string }[] }, state: NonNullable<ReturnType<typeof readBodyState>>, number: number) {
  let observed;
  try { observed = readBodyState(after.body, state.issue); }
  catch { observed = null; } // Invalid observed metadata cannot match the serialized body below.
  const expected = { ...state, taskFields: observed?.taskFields };
  requireLabelsPublication(before, after, replaceBodyState(before.body, expected), number);
  state.taskFields = expected.taskFields;
}

export function requireLabelsPublication(before: { labels: { name: string }[] }, after: { body: string; labels: { name: string }[] }, expectedBody: string, number: number) {
  const unrelated = (labels: { name: string }[]) => labels.map(label => label.name).filter(name => !/^(type|priority):/.test(name)).sort();
  const changes = [
    ...(expectedBody !== after.body ? ['body'] : []),
    ...(JSON.stringify(unrelated(before.labels)) !== JSON.stringify(unrelated(after.labels)) ? ['unrelated labels'] : []),
  ];
  if (changes.length) throw new VerbRefusal(`Issue #${number} changed during labels publication (${changes.join(' and ')}); inspect before retry`);
}
