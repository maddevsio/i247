import { expect, it } from 'vitest';
import type { QueueContext } from '../src/delivery-queue-context.js';
import { queueCandidates } from '../src/delivery-queue-selection.js';
import { add, queueState } from './delivery-queue-fixture.js';
import { actors } from './fixture.js';
import { nativeFixture } from './native-fixture.js';

it('orders approved queue candidates by native priority and refuses missing native inventory', () => {
  queueState.config.projects.example.priorities = ['high', 'low'];
  add(1, ['priority:low']); add(2, ['priority:high']); add(3);
  const issues = [1, 2, 3].map(number => ({ ...nativeFixture(number), url: `https://github.com/maddevsio/project-24-7/issues/${number}` }));
  for (const [index, option] of ['High', 'Low'].entries()) issues[index].issueFieldValues.nodes = [{ __typename: 'IssueFieldSingleSelectValue', field: { id: 'p', name: 'Priority' }, value: option, optionId: option }];
  const project = queueState.config.projects.example;
  const context: QueueContext = { config: queueState.config, projectId: 'example', actor: actors.coordinator, project, limit: Infinity,
    settings: { ...project.githubReadiness!, root: project.root, policy: project.policy }, root: 'repos/maddevsio/project-24-7',
    issues: [...queueState.issues.values()], native: new Map(issues.map((issue, index) => [issue.number, { ...issue, policy: index < 2 ? { name: ['high', 'low'][index], rank: 2 - index } : undefined }])) };
  expect(queueCandidates(context).candidates.map(item => item.issue)).toEqual([1, 2, 3]);
  context.native.delete(2);
  expect(() => queueCandidates(context)).toThrow('native issue inventory incomplete');
});
