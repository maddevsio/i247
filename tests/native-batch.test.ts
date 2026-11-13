import { expect, it, vi } from 'vitest';
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
import { publishNativeBatch } from '../src/native-write.js';
import * as planStore from '../src/native-plan-store.js';
import { nativePlanSchema } from '../src/native-plan.js';
import { nativeFixture, nativeProcess, nativeRate, nativePlanFixture } from './native-fixture.js';
import { temporaryDirectory } from './temp-directory.js';

it.each(['parent', 'dependency'] as const)('verifies %s replacement as one final state and reverses it in rollback order', kind => {
  const temp = temporaryDirectory('native-parent-replace-');
  try {
    const issue = nativeFixture(); issue.parent = nativeFixture(2); issue.blockedBy.nodes = [nativeFixture(2)];
    const removing = (query: string) => query.includes('removeSubIssue') || query.includes('removeBlockedBy');
    let interrupted = true;
    const process = nativeProcess((query, variables) => {
      if (query.includes('NativePeerScope')) return { node: { id: variables.id, repository: { nameWithOwner: 'org/repo' } }, rateLimit: nativeRate };
      if (!query.startsWith('mutation')) return { repository: { issue }, rateLimit: nativeRate };
      const target = removing(query) ? null : nativeFixture(query.includes('"issue-3"') ? 3 : 2);
      if (kind === 'parent') issue.parent = target;
      else issue.blockedBy.nodes = target ? [target] : [];
      if (interrupted) { interrupted = false; throw new Error('Uncertain edge removal'); }
      return { change: { clientMutationId: null } };
    });
    const plan = nativePlanFixture([
      { kind, issue: issue.id, from: 'issue-2', to: null },
      { kind, issue: issue.id, from: null, to: 'issue-3' },
    ]);
    planStore.saveNativePlan(`${temp.path}/plan`, plan, nativePlanSchema);
    expect(() => publishNativeBatch(plan)).toThrow('Uncertain edge removal');
    publishNativeBatch(plan);
    const written = process.calls.filter(call => call.query.startsWith('mutation')).length;
    publishNativeBatch(plan);
    expect(process.calls.filter(call => call.query.startsWith('mutation'))).toHaveLength(written);
    const current = () => kind === 'parent' ? issue.parent!.id : issue.blockedBy.nodes[0].id;
    expect(current()).toBe('issue-3');
    publishNativeBatch(plan, true);
    expect(current()).toBe('issue-2');
    expect(process.calls.filter(call => call.query.startsWith('mutation')).map(call => removing(call.query))).toEqual([true, false, true, false]);
  } finally { temp.remove(); }
});

it('refuses a foreign approved-plan target before observing or publishing native metadata', () => {
  const process = nativeProcess(() => { throw new Error('No foreign observation is authorized'); });
  const plan = nativePlanFixture([{ kind: 'type', issue: 'issue-1', from: null, to: 'task' }]);
  plan.targets['issue-1'].repository = 'foreign/repo';
  expect(() => publishNativeBatch(plan)).toThrow('Native mutation target outside configured repository');
  expect(process.calls).toEqual([]);
});

it('retries old-repository plans against renamed native targets and peer scope', () => {
  const issue = nativeFixture();
  issue.url = 'https://github.com/maddevsio/i247/issues/1';
  const peer = { ...nativeFixture(2), url: 'https://github.com/maddevsio/i247/issues/2' };
  const process = nativeProcess((query, variables) => {
    if (query.includes('NativePeerScope')) return { node: { id: variables.id, repository: { nameWithOwner: 'maddevsio/i247' } }, rateLimit: nativeRate };
    if (!query.startsWith('mutation')) return { repository: { issue }, rateLimit: nativeRate };
    issue.parent = peer;
    return { change: { clientMutationId: null } };
  });
  const plan = nativePlanFixture([{ kind: 'parent', issue: issue.id, from: null, to: peer.id }]);
  plan.repository = 'maddevsio/project-24-7';
  plan.targets[issue.id].repository = 'maddevsio/i247';
  publishNativeBatch(plan); publishNativeBatch(plan);
  expect(issue.parent?.id).toBe(peer.id);
  expect(process.calls.filter(call => call.query.startsWith('mutation'))).toHaveLength(1);
});
