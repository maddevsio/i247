import { expect, it } from 'vitest';
import { labelsFixture } from '../fixtures/task-fields/labels-fixture.js';
import { labelsInventory, labelsReadIssue, labelsRelations } from '../../src/task-fields/labels-read.js';
import { readBodyState, replaceBodyState } from '../fixtures/github-update/legacy-issue-body.js';

it('reads unmanaged and empty bodies without inventing task types or relations, and excludes PRs', () => {
  const f = labelsFixture();
  const issue = f.add(1, []);
  Object.assign(issue, { body: null });
  f.add(2).pull_request = {};
  expect(labelsInventory(f.repository).map(issue => issue.number)).toEqual([1]);
  const observed = labelsReadIssue(f.repository, 1);
  expect(observed.issueType).toBeNull();
  expect(observed.blockedBy.nodes).toEqual([]);
  expect(() => labelsReadIssue(f.repository, 2)).toThrow('pull request');
  expect(labelsRelations('', issue.html_url)).toEqual({ parent: null, blockedBy: [] });
});

it.each([['type:'], ['type:Task', 'type:Bug'], ['priority:'], ['priority:low', 'priority:high']])('refuses ambiguous managed labels: %j', (...names) => {
  const f = labelsFixture(); f.add(1, names);
  expect(() => labelsReadIssue(f.repository, 1)).toThrow('Ambiguous or empty');
});

it.each(['identity', 'pull request'])('refuses a dependency whose %s changed', mode => {
  const f = labelsFixture();
  const issue = f.add(1);
  f.add(2);
  const peer = labelsReadIssue(f.repository, 2);
  const state = readBodyState(issue.body, issue.html_url)!;
  state.taskFields = { blockedBy: [peer] };
  issue.body = replaceBodyState(issue.body, state);
  if (mode === 'identity') f.issues.get(2)!.node_id = 'replaced';
  else f.issues.get(2)!.pull_request = {};
  expect(() => labelsReadIssue(f.repository, 1)).toThrow('identity changed');
});
