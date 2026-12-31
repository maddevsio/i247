import { add, queueState } from '../fixtures/delivery-queue-fixture.js';
import { expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { queueContext, type QueueContext } from '../../src/delivery/queue-context.js';
import { queueCandidates } from '../../src/delivery/queue-selection.js';
import { resolveLabelConfiguration } from '../../src/config/cooperative-labels.js';
import { expandQueuedBatch } from '../../src/delivery/batch-admission.js';
import { actors, nativeCiEvidence } from '../fixtures/fixture.js';
import { nativeFixture } from '../fixtures/native-fixture.js';

it('requires explicit queue execution authority independently of coordinator name or placement', () => {
  const config = queueState.config;
  const before = vi.mocked(execFileSync).mock.calls.length;
  config.roles.coordinator.permissions = ['github.update'];
  expect(() => queueContext(config, 'example', actors.coordinator)).toThrow('Forbidden: delivery.execute');
  config.roles.planner = { ...config.roles.coordinator };
  config.topology.entrypoint = 'planner';
  config.topology.actors = { ...config.topology.actors, implementer: { placement: 'delegate', parent: 'planner' } };
  const actor = { role: 'planner', sessionId: 'planning-session' };
  expect(() => queueContext(config, 'example', actor)).toThrow('Forbidden: delivery.execute');
  config.roles.planner.permissions = ['delivery.execute'];
  expect(() => queueContext(config, 'example', actor)).toThrow('Forbidden: github.update');
  expect(vi.mocked(execFileSync).mock.calls).toHaveLength(before);
  config.roles.planner.permissions.push('github.update');
  const context = queueContext(config, 'example', actor);
  expect(context.actor).toEqual(actor);
  expect(context.project.delivery.batch.max).toBe(3);
});

it('orders approved queue candidates by native priority and refuses missing native inventory', () => {
  queueState.config.priorities = ['high', 'low'];
  add(1, ['priority:low']); add(2, ['priority:high']); add(3);
  const issues = [1, 2, 3].map(number => ({ ...nativeFixture(number), url: `https://github.com/maddevsio/i247/issues/${number}` }));
  for (const [index, option] of ['High', 'Low'].entries()) issues[index].issueFieldValues.nodes = [{ __typename: 'IssueFieldSingleSelectValue', field: { id: 'p', name: 'Priority' }, value: option, optionId: option }];
  const project = queueState.config;
  const context: QueueContext = { config: queueState.config, projectId: 'example', actor: actors.coordinator, project, limit: Infinity, explicitScope: false,
    settings: { ...project.githubReadiness!, installation: project, tasks: project.tasks, priorities: project.priorities, root: project.root, policy: project.policy }, root: 'repos/maddevsio/i247',
    issues: [...queueState.issues.values()], native: new Map(issues.map((issue, index) => [issue.number, { ...issue, policy: index < 2 ? { name: ['high', 'low'][index], rank: 2 - index } : undefined }])) };
  expect(queueCandidates(context).candidates.map(item => item.issue)).toEqual([1, 2, 3]);
  context.native.delete(2);
  expect(() => queueCandidates(context)).toThrow('native issue inventory incomplete');
});

it('scopes discovery and leaves queued cooperative batches unchanged', async () => {
  const config = queueState.config;
  config.policy = resolveLabelConfiguration({ ...config.policy, labelPrefix: 'alpha:' }, config.githubReadiness, config.tasks, config.priorities).policy;
  add(1, ['alpha:ready']);
  add(2, ['beta:ready']);
  add(3, ['alpha:ready']);
  Object.assign(queueState.issues.get(3)!, { pull_request: {} });
  const read = vi.mocked(execFileSync).getMockImplementation()!;
  const inspected: number[] = [];
  vi.mocked(execFileSync).mockImplementation((command, args, options) => {
    const match = /\/issues\/(\d+)\/labels\?/.exec(String(args?.[1]));
    if (!match) return read(command, args, options);
    const number = Number(match[1]);
    inspected.push(number);
    return JSON.stringify(queueState.issues.get(number)!.labels);
  });
  const context = queueContext(config, 'example', actors.coordinator);
  expect(context.issues.map(issue => issue.number)).toEqual([1]);
  expect(inspected.slice(0, 2)).toEqual([1, 2]);
  const sha = 'a'.repeat(40);
  const member = { issue: 1, pr: 1, sha, head: sha, baseRef: 'main', merge: 'c'.repeat(40), priority: 0, at: '' };
  const batch = { base: 'b'.repeat(40), merge: member.merge, ref: 'batch', members: [member] };
  const evidence = nativeCiEvidence();
  const before = vi.mocked(execFileSync).mock.calls.length;
  await expect(expandQueuedBatch(context, batch, [member], [], 3, {
    ...evidence, run: { ...evidence.run!, status: 'queued' },
  }, vi.fn())).resolves.toBeUndefined();
  expect(vi.mocked(execFileSync).mock.calls).toHaveLength(before);
});
