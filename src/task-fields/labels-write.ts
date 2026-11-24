import { githubExec } from '../github/github-process.js';
import { github } from '../pr/pr-observation.js';
import { readBodyState, replaceBodyState } from '../publication/github-body.js';
import { nativeOperationState, nativeOperationValue } from '../native/native-write.js';
import { nativeTarget, type NativeOperation, type NativePlan } from '../native/native-plan.js';
import { assertNativeIdentity } from '../native/native-read.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { labelsIssueSchema, labelsReadIssue, labelsRelations } from './labels-read.js';

/** Persisted operations are retried by observing their intended final value first. */
export function labelsPublishBatch(plan: NativePlan) {
  const final = new Map(plan.operations.map(operation => [operationKey(operation), operation]));
  const done = new Set([...final].filter(([, operation]) => nativeOperationValue(observe(plan, operation), operation) === operation.to).map(([key]) => key));
  for (const operation of plan.operations) {
    if (done.has(operationKey(operation))) continue;
    if (nativeOperationState(observe(plan, operation), operation) === 'done') continue;
    apply(plan, operation);
    if (nativeOperationState(observe(plan, operation), operation) !== 'done') throw new VerbRefusal('Labels mutation readback mismatch; retry the same command');
  }
}

function operationKey(operation: NativeOperation) {
  return `${operation.issue}/${operation.kind}/${operation.kind === 'dependency' ? operation.to ?? operation.from : ''}`;
}
function target(plan: NativePlan, id: string) {
  const value = nativeTarget(plan, id);
  if (value.repository.toLowerCase() !== plan.repository.toLowerCase()) throw new VerbRefusal('Labels relation outside configured repository');
  return value;
}
function observe(plan: NativePlan, operation: NativeOperation) {
  const value = target(plan, operation.issue);
  return labelsReadIssue(value.repository, value.number);
}
function apply(plan: NativePlan, operation: NativeOperation) {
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
    const state = readBodyState(body, current.html_url);
    if (!state) throw new VerbRefusal('Labels relations require managed task metadata');
    const relations = labelsRelations(body, current.html_url);
    const peerId = operation.to ?? operation.from!;
    const peerTarget = target(plan, peerId);
    const peer = labelsReadIssue(peerTarget.repository, peerTarget.number);
    assertNativeIdentity(plan.repository, peer.number, peer);
    if (peer.id !== peerId) throw new VerbRefusal('Labels relation target identity mismatch');
    if (operation.kind === 'parent') relations.parent = operation.to ? peer : null;
    else relations.blockedBy = [...relations.blockedBy.filter(ref => ref.id !== peerId), ...(operation.to ? [peer] : [])];
    state.taskFields = relations;
    payload.body = replaceBodyState(body, state);
  }
  githubExec('gh', ['api', endpoint, '--method', 'PATCH', '--input', '-'], { encoding: 'utf8', input: JSON.stringify(payload) });
}

export function ensureLabel(repository: string, name: string) {
  const rows = githubExec('gh', ['api', '--paginate', '--jq', '.[]', `repos/${repository}/labels?per_page=100`], { encoding: 'utf8' });
  const labels = rows.split('\n').filter(line => line.trim()).map(line => JSON.parse(line) as { name: string });
  if (labels.some(label => label.name.toLowerCase() === name.toLowerCase())) return;
  githubExec('gh', ['api', `repos/${repository}/labels`, '--method', 'POST', '--input', '-'], { encoding: 'utf8', input: JSON.stringify({ name, color: 'ededed' }) });
}

/** Keep caller-owned receipts while adopting only the driver's verified body/label changes. */
export function adoptLabelsPublication(before: { body: string; labels: { name: string }[] }, after: { body: string; labels: { name: string }[] }, state: NonNullable<ReturnType<typeof readBodyState>>) {
  const observed = readBodyState(after.body, state.issue);
  const expected = { ...state, taskFields: observed?.taskFields };
  const unrelated = (labels: { name: string }[]) => labels.map(label => label.name).filter(name => !/^(type|priority):/.test(name)).sort();
  if (replaceBodyState(before.body, expected) !== after.body || JSON.stringify(unrelated(before.labels)) !== JSON.stringify(unrelated(after.labels))) throw new VerbRefusal('Issue changed during labels publication; inspect before retry');
  state.taskFields = expected.taskFields;
}
