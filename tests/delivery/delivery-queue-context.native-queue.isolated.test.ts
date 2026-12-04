import { add, queueState } from '../fixtures/delivery-queue-fixture.js';
import { expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { queueContext, type QueueContext } from '../../src/delivery/delivery-queue-context.js';
import { queueCandidates } from '../../src/delivery/delivery-queue-selection.js';
import { actors } from '../fixtures/fixture.js';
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
